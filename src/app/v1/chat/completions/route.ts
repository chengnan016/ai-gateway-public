// ============================================================
// POST /v1/chat/completions — OpenAI 兼容聊天接口
// ============================================================

import { NextRequest } from "next/server";
import { MODEL_MAP, PlatformFileRef } from "@/lib/ai/types";
import { generateChatId, formatSSEChunk, formatSSEDone, formatSSEError } from "@/lib/ai/sse-writer";
import { selectCredential, getCredentialById, touchCredential, markCredentialInactive } from "@/lib/ai/credential-store";
import { createServiceClient } from "@/storage/database/supabase-client";
import { KimiAdapter } from "@/lib/ai/adapters/kimi";
import { YuanbaoAdapter } from "@/lib/ai/adapters/yuanbao";
import { checkRateLimit, getRateLimitHeaders } from "@/lib/ai/rate-limit";
import { randomUUID } from "crypto";
import { S3Storage } from "coze-coding-dev-sdk";

/** 新建对话时最大重试次数（切换凭据重试） */
const MAX_RETRY = 2;

export const maxDuration = 300;

interface ConversationRow {
  id: number;
  openai_conv_id: string;
  provider: string;
  platform_conv_id: string;
  model: string;
  credential_id: number;
  message_count: number;
}

/** 从请求中获取用户消息（仅取最后一条 role=user） */
function extractUserMessage(messages: Array<{ role: string; content: string }>): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      return messages[i].content;
    }
  }
  throw new Error("No user message found in messages array");
}

/** 获取客户端 IP */
function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  const realIp = request.headers.get("x-real-ip");
  if (realIp) return realIp;
  return "unknown";
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  let logProvider = "";
  let logModel = "";
  let logCredentialId = 0;
  let logOpenaiConvId = "";
  let logStatus = "error";
  let logErrorMessage = "";

  try {
    // ---- 1. 解析请求 ----
    const body = await request.json();
    const { model: modelId, messages, stream: streamRequested, thinking, search, file_ids: fileIds } = body as {
      model?: string;
      messages?: Array<{ role: string; content: string }>;
      stream?: boolean;
      thinking?: boolean;
      search?: boolean;
      file_ids?: string[];
    };

    // 校验 model
    if (!modelId || !MODEL_MAP[modelId]) {
      return errorResponse("model_not_found", `Model '${modelId}' not found`, 404);
    }

    // 校验 messages
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return errorResponse("invalid_request_error", "messages is required and must be a non-empty array", 400);
    }

    // 校验 stream（仅支持 stream=true）
    if (streamRequested === false) {
      return errorResponse("invalid_request_error", "Only stream=true is supported. Non-streaming mode is not available.", 400);
    }

    const modelConfig = MODEL_MAP[modelId];
    const provider = modelConfig.provider;
    logModel = modelId;
    logProvider = provider;

    // 合并 thinking/search：请求体字段优先，否则取 model 默认值
    const finalThinking = thinking ?? modelConfig.thinking;
    const finalSearch = search ?? modelConfig.search;

    const userMessage = extractUserMessage(messages);

    // ---- 1.5 限流检查 ----
    const clientIp = getClientIp(request);
    const rateLimitResult = checkRateLimit(clientIp, modelId);
    if (!rateLimitResult.allowed) {
      return new Response(
        JSON.stringify({
          error: {
            message: `Rate limit exceeded. Retry after ${Math.ceil(rateLimitResult.retryAfterMs / 1000)} seconds.`,
            type: "rate_limit_error",
            code: "rate_limit_error",
          },
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(Math.ceil(rateLimitResult.retryAfterMs / 1000)),
            ...getRateLimitHeaders(clientIp, modelId),
          },
        }
      );
    }

    // ---- 2. 检查 x-conversation-id → 分支处理 ----
    const convIdHeader = request.headers.get("x-conversation-id");
    let isContinue = false;
    let platformConvId = "";
    let credentialId = 0;
    let openaiConvId = "";
    let dbConversationId = 0;

    if (convIdHeader) {
      // 继续对话：查 conversations 表
      const client = createServiceClient();
      const { data: conv, error } = await client
        .from("conversations")
        .select("*")
        .eq("openai_conv_id", convIdHeader)
        .single();

      if (error || !conv) {
        return errorResponse("conversation_not_found", "Conversation not found", 404);
      }

      const convRow = conv as ConversationRow;

      // 校验 model 一致性
      if (convRow.model !== modelId) {
        return errorResponse(
          "invalid_request_error",
          `Model mismatch: conversation was created with '${convRow.model}', got '${modelId}'`,
          400
        );
      }

      isContinue = true;
      platformConvId = convRow.platform_conv_id;
      credentialId = convRow.credential_id;
      openaiConvId = convRow.openai_conv_id;
      dbConversationId = convRow.id;
    } else {
      // 新建对话：生成 openai_conv_id
      openaiConvId = `conv_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    }
    logOpenaiConvId = openaiConvId;

    // ---- 3. 获取凭据 ----
    let cred: Awaited<ReturnType<typeof selectCredential>>;
    const excludedCredIds: number[] = []; // 重试时排除的凭据

    if (isContinue) {
      // 继续对话：使用绑定凭据（不重试）
      const boundCred = await getCredentialById(credentialId);
      if (!boundCred) {
        return errorResponse("authentication_error", "Bound credential no longer exists", 401);
      }
      if (!boundCred.is_active) {
        return errorResponse("authentication_error", "Bound credential is disabled", 401);
      }
      cred = boundCred;
    } else {
      // 新建对话：选择凭据（支持重试）
      const preferCredId = request.headers.get("x-credential-id");
      try {
        cred = await selectCredential(provider, preferCredId ? parseInt(preferCredId, 10) : undefined, excludedCredIds);
      } catch {
        return errorResponse("authentication_error", `No active credentials for provider: ${provider}`, 401);
      }
    }

    // ---- 3.5 Token 自动刷新 + 凭据预检（新建对话时可重试） ----
    let effectiveCred = cred;
    const adapter = provider === "kimi" ? new KimiAdapter() : new YuanbaoAdapter();

    /** 判断是否为鉴权类错误（可重试） */
    function isAuthError(err: unknown): boolean {
      const msg = err instanceof Error ? err.message : String(err);
      return msg.includes("HTTP 401") || msg.includes("已过期") || msg.includes("token") || msg.includes("HTTP 403");
    }

    if (!isContinue) {
      // 新建对话：凭据预检 + 重试
      let validated = false;
      for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
        try {
          // Token 自动刷新（Kimi）
          if (provider === "kimi") {
            const kimiAdapter = new KimiAdapter();
            const refreshResult = await kimiAdapter.ensureFreshToken(effectiveCred.credentials, effectiveCred.id);
            if (refreshResult.refreshed) {
              effectiveCred.credentials = {
                ...effectiveCred.credentials,
                access_token: refreshResult.access_token,
                refresh_token: refreshResult.refresh_token,
              };
            }
          }

          // 预检凭据
          await adapter.validateCredentials(effectiveCred.credentials);
          validated = true;
          break;
        } catch (err) {
          if (isAuthError(err) && attempt < MAX_RETRY) {
            const msg = err instanceof Error ? err.message : String(err);
            console.warn(`[AI Gateway] 凭据 #${effectiveCred.id} 预检失败，切换凭据重试 (${attempt + 1}/${MAX_RETRY}): ${msg}`);
            await markCredentialInactive(effectiveCred.id, `预检失败: ${msg}`);
            excludedCredIds.push(effectiveCred.id);

            try {
              effectiveCred = await selectCredential(provider, undefined, excludedCredIds);
            } catch {
              return errorResponse("authentication_error", `All credentials failed for provider: ${provider}`, 401);
            }
          } else {
            // 非鉴权错误或已达到重试上限
            if (isAuthError(err)) {
              await markCredentialInactive(effectiveCred.id, `预检失败: ${err instanceof Error ? err.message : String(err)}`);
            }
            return errorResponse("authentication_error", `Credential validation failed: ${err instanceof Error ? err.message : String(err)}`, 401);
          }
        }
      }

      if (!validated) {
        return errorResponse("authentication_error", `All credentials failed for provider: ${provider}`, 401);
      }

      // 更新 last_used_at
      await touchCredential(effectiveCred.id);
      logCredentialId = effectiveCred.id;
    } else {
      // 继续对话：不做预检（凭据已在使用中），只刷新 token
      if (provider === "kimi") {
        const kimiAdapter = new KimiAdapter();
        const refreshResult = await kimiAdapter.ensureFreshToken(effectiveCred.credentials, effectiveCred.id);
        if (refreshResult.refreshed) {
          effectiveCred.credentials = {
            ...effectiveCred.credentials,
            access_token: refreshResult.access_token,
            refresh_token: refreshResult.refresh_token,
          };
        }
      }
    }

    // ---- 4. 文件处理（file_ids → PlatformFileRef[]） ----
    let fileReferences: PlatformFileRef[] | undefined;
    if (fileIds && fileIds.length > 0) {
      fileReferences = await resolveFileReferences(fileIds, provider, effectiveCred.id, effectiveCred.credentials, adapter);
    }

    // ---- 5. 构建 Adapter 并启动流 ----
    const chatId = generateChatId();

    // 启动 SSE 流
    const encoder = new TextEncoder();
    const responseStream = new ReadableStream({
      async start(controller) {
        let platformConvIdFromStream = "";

        try {
          // 发送 role delta
          controller.enqueue(encoder.encode(
            formatSSEChunk(chatId, modelId, { role: "assistant" })
          ));

          // 调用 Adapter
          const chatParams = {
            message: userMessage,
            thinking: finalThinking,
            search: finalSearch,
            conversationId: isContinue ? platformConvId : "",
            credentials: effectiveCred.credentials,
            fileReferences,
          };

          for await (const delta of adapter.chat(chatParams)) {
            // 捕获平台会话 ID（新建对话时从首帧获取）
            if (delta.platformConvId && !platformConvIdFromStream) {
              platformConvIdFromStream = delta.platformConvId;
            }

            // 过滤掉 platformConvId 和 finish_reason（由 route 统一发送 stop）
            const { platformConvId: _platformConvId, finish_reason: _finishReason, ...clientDelta } = delta as ChatDelta & { platformConvId?: string };

            // 跳过空 delta（如仅含 platformConvId 的帧）
            if (!clientDelta.content && !clientDelta.reasoning_content) continue;

            controller.enqueue(encoder.encode(
              formatSSEChunk(chatId, modelId, clientDelta)
            ));
          }

          // 发送 stop
          controller.enqueue(encoder.encode(
            formatSSEChunk(chatId, modelId, { finish_reason: "stop" })
          ));
          controller.enqueue(encoder.encode(formatSSEDone()));
          logStatus = "success";
        } catch (err) {
          const message = err instanceof Error ? err.message : "Unknown error during streaming";
          logStatus = "error";
          logErrorMessage = message;
          controller.enqueue(encoder.encode(
            formatSSEError(chatId, modelId, message)
          ));
          controller.enqueue(encoder.encode(
            formatSSEChunk(chatId, modelId, { finish_reason: "stop" })
          ));
          controller.enqueue(encoder.encode(formatSSEDone()));

          // 鉴权类错误 → 自动标记凭据不可用
          if (isAuthError(err)) {
            markCredentialInactive(effectiveCred.id, `对话失败: ${message}`).catch(() => {});
          }
        } finally {
          controller.close();

          // 写入请求日志
          const durationMs = Date.now() - startTime;
          insertRequestLog({
            openaiConvId: logOpenaiConvId,
            provider: logProvider,
            model: logModel,
            credentialId: logCredentialId,
            status: logStatus,
            errorMessage: logErrorMessage,
            durationMs,
            clientIp: getClientIp(request),
          }).catch((err) => {
            console.error("[AI Gateway] Failed to insert request log:", err);
          });

          // 异步写入/更新 conversations 表（不阻塞流）
          saveConversation(
            openaiConvId,
            provider,
            isContinue ? platformConvId : (platformConvIdFromStream || ""),
            modelId,
            effectiveCred.id,
            isContinue,
            dbConversationId
          ).catch((err) => {
            console.error("[AI Gateway] Failed to save conversation:", err);
          });
        }
      },
    });

    return new Response(responseStream as ReadableStream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "x-conversation-id": openaiConvId,
        ...getRateLimitHeaders(getClientIp(request), logModel),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal server error";
    // 参数校验等早期错误也记录日志
    if (logModel) {
      insertRequestLog({
        openaiConvId: logOpenaiConvId,
        provider: logProvider,
        model: logModel,
        credentialId: logCredentialId,
        status: "error",
        errorMessage: message,
        durationMs: Date.now() - startTime,
        clientIp: getClientIp(request),
      }).catch(() => {});
    }
    return errorResponse("internal_error", message, 500);
  }
}

/** OpenAI 兼容错误响应 */
function errorResponse(type: string, message: string, status: number) {
  return new Response(
    JSON.stringify({
      error: { message, type, code: type },
    }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    }
  );
}

/** 异步保存/更新 conversation */
async function saveConversation(
  openaiConvId: string,
  provider: string,
  platformConvId: string,
  model: string,
  credentialId: number,
  isContinue: boolean,
  dbId: number
): Promise<void> {
  if (!platformConvId) return; // 没拿到平台会话 ID 则不写

  const client = createServiceClient();

  if (isContinue) {
    // 更新 message_count
    await client
      .from("conversations")
      .update({
        message_count: (await client.from("conversations").select("message_count").eq("id", dbId).single()).data?.message_count + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", dbId);
  } else {
    // 新建
    await client.from("conversations").insert({
      openai_conv_id: openaiConvId,
      provider,
      platform_conv_id: platformConvId,
      model,
      credential_id: credentialId,
      message_count: 1,
    });
  }
}

/** 客户端 ChatDelta（不含内部字段） */
interface ChatDelta {
  role?: "assistant";
  content?: string;
  reasoning_content?: string;
  finish_reason?: "stop" | null;
  platformConvId?: string;
}

/** 异步写入请求日志 */
async function insertRequestLog(params: {
  openaiConvId: string;
  provider: string;
  model: string;
  credentialId: number;
  status: string;
  errorMessage: string;
  durationMs: number;
  clientIp: string;
}): Promise<void> {
  const client = createServiceClient();
  await client.from("request_logs").insert({
    openai_conv_id: params.openaiConvId || null,
    provider: params.provider,
    model: params.model,
    credential_id: params.credentialId || null,
    status: params.status,
    error_message: params.errorMessage || null,
    duration_ms: params.durationMs,
    client_ip: params.clientIp,
  });
}

/** S3 客户端（用于下载已上传的文件） */
const s3Storage = new S3Storage({
  endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
  accessKey: "",
  secretKey: "",
  bucketName: process.env.COZE_BUCKET_NAME,
  region: "cn-beijing",
});

interface UploadedFileRow {
  id: number;
  file_id: string;
  filename: string;
  content_type: string;
  size: number;
  s3_key: string;
  purpose: string;
  status: string;
  platform_file_refs: Record<string, PlatformFileRef>;
  created_at: string;
}

/**
 * 解析 file_ids → PlatformFileRef[]
 * 1. 查 DB 获取文件元数据
 * 2. 查缓存（platform_file_refs[credentialId]）
 * 3. 缓存未命中 → 从 S3 下载 → adapter.uploadFile → 写缓存
 */
async function resolveFileReferences(
  fileIds: string[],
  provider: string,
  credentialId: number,
  credentials: Record<string, string>,
  adapter: KimiAdapter | YuanbaoAdapter
): Promise<PlatformFileRef[]> {
  const client = createServiceClient();
  const refs: PlatformFileRef[] = [];
  const cacheUpdates: { fileId: string; refs: Record<string, PlatformFileRef> }[] = [];

  for (const fid of fileIds) {
    // 查 DB
    const { data, error } = await client
      .from("uploaded_files")
      .select("*")
      .eq("file_id", fid)
      .eq("status", "uploaded")
      .single();

    if (error || !data) {
      throw new Error(`File '${fid}' not found or already deleted`);
    }

    const row = data as UploadedFileRow;

    // 检查缓存
    const credKey = String(credentialId);
    const cached = row.platform_file_refs?.[credKey];
    if (cached) {
      // 校验缓存中的引用与当前 provider 匹配
      if ((provider === "kimi" && cached.kimi) || (provider === "yuanbao" && cached.yuanbao)) {
        refs.push(cached);
        continue;
      }
    }

    // 缓存未命中 → 从 S3 下载
    let fileBuffer: Buffer;
    try {
      const downloadUrl = await s3Storage.generatePresignedUrl({
        key: row.s3_key,
        expireTime: 300,
      });
      const fileResp = await fetch(downloadUrl);
      if (!fileResp.ok) {
        throw new Error(`S3 下载失败: HTTP ${fileResp.status}`);
      }
      fileBuffer = Buffer.from(await fileResp.arrayBuffer());
    } catch (err) {
      throw new Error(`下载文件 '${fid}' 失败: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 上传到平台
    const platformRef = await adapter.uploadFile({
      fileBuffer,
      filename: row.filename,
      contentType: row.content_type,
      credentials,
    });

    refs.push(platformRef);

    // 更新缓存
    const updatedRefs = { ...row.platform_file_refs, [credKey]: platformRef };
    cacheUpdates.push({ fileId: fid, refs: updatedRefs });
  }

  // 批量写缓存（异步不阻塞）
  for (const update of cacheUpdates) {
    client
      .from("uploaded_files")
      .update({ platform_file_refs: update.refs })
      .eq("file_id", update.fileId)
      .then(({ error }) => {
        if (error) console.error(`[AI Gateway] 更新文件缓存失败 (${update.fileId}):`, error.message);
      });
  }

  return refs;
}

// ============================================================
// POST /v1/chat/completions — OpenAI 兼容聊天接口
// ============================================================

import { NextRequest } from "next/server";
import { MODEL_MAP, type Provider } from "@/lib/ai/types";
import { generateChatId, formatSSEChunk, formatSSEDone, formatSSEError } from "@/lib/ai/sse-writer";
import { selectCredential, getCredentialById, touchCredential, markCredentialInactive } from "@/lib/ai/credential-store";
import { createServiceClient } from "@/storage/database/supabase-client";
import { KimiAdapter } from "@/lib/ai/adapters/kimi";
import { YuanbaoAdapter } from "@/lib/ai/adapters/yuanbao";
import { randomUUID } from "crypto";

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
    const { model: modelId, messages, stream: streamRequested, thinking, search } = body as {
      model?: string;
      messages?: Array<{ role: string; content: string }>;
      stream?: boolean;
      thinking?: boolean;
      search?: boolean;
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

    if (isContinue) {
      // 继续对话：使用绑定凭据
      const boundCred = await getCredentialById(credentialId);
      if (!boundCred) {
        return errorResponse("authentication_error", "Bound credential no longer exists", 401);
      }
      if (!boundCred.is_active) {
        return errorResponse("authentication_error", "Bound credential is disabled", 401);
      }
      cred = boundCred;
    } else {
      // 新建对话：选择凭据（轮询 or 指定）
      const preferCredId = request.headers.get("x-credential-id");
      try {
        cred = await selectCredential(provider, preferCredId ? parseInt(preferCredId, 10) : undefined);
      } catch {
        return errorResponse("authentication_error", `No active credentials for provider: ${provider}`, 401);
      }
    }

    // 更新 last_used_at
    await touchCredential(cred.id);
    logCredentialId = cred.id;

    // ---- 3.5 Token 自动刷新（Kimi） ----
    if (provider === "kimi") {
      const kimiAdapter = new KimiAdapter();
      const refreshResult = await kimiAdapter.ensureFreshToken(cred.credentials, cred.id);
      if (refreshResult.refreshed) {
        // 刷新成功，用新 token 替换凭据
        cred.credentials = {
          ...cred.credentials,
          access_token: refreshResult.access_token,
          refresh_token: refreshResult.refresh_token,
        };
      }
    }

    // ---- 4. 构建 Adapter 并启动流 ----
    const chatId = generateChatId();
    const adapter = provider === "kimi" ? new KimiAdapter() : new YuanbaoAdapter();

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
            credentials: cred.credentials,
          };

          for await (const delta of adapter.chat(chatParams)) {
            // 捕获平台会话 ID（新建对话时从首帧获取）
            if (delta.platformConvId && !platformConvIdFromStream) {
              platformConvIdFromStream = delta.platformConvId;
            }

            // 过滤掉 platformConvId 和 finish_reason（由 route 统一发送 stop）
            const { platformConvId: _p, finish_reason: _f, ...clientDelta } = delta as ChatDelta & { platformConvId?: string };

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
          if (message.includes("HTTP 401") || message.includes("已过期") || message.includes("token")) {
            markCredentialInactive(cred.id, `对话失败: ${message}`).catch(() => {});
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
            cred.id,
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

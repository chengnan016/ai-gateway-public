// ============================================================
// Kimi K2 Adapter — Connect Streaming 协议
// ============================================================

import type { ChatAdapter, ChatDelta, ChatParams, ChatMessage, PlatformUserInfo, PlatformFileRef } from "../types";

const BASE_URL = "https://www.kimi.com";
const FILE_API_BASE = "https://www.kimi.com/apiv2-files";

/** Kimi 凭据字段 */
interface KimiCreds {
  access_token: string;
  refresh_token?: string;
  traffic_id?: string;
}

/** Token 刷新结果 */
export interface TokenRefreshResult {
  access_token: string;
  refresh_token: string;
  refreshed: boolean; // 是否执行了刷新
}

/** 检查 JWT 是否即将过期（提前 1 小时），返回 true 表示需要刷新 */
function isTokenExpiring(token: string): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf-8")
    ) as { exp?: number };
    if (!payload.exp) return false;
    // 提前 1 小时判定为即将过期
    return payload.exp * 1000 < Date.now() + 3600_000;
  } catch {
    return false;
  }
}

/** 检查 JWT 是否已过期（无法使用） */
function isTokenExpired(token: string): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf-8")
    ) as { exp?: number };
    if (!payload.exp) return false;
    return payload.exp * 1000 < Date.now();
  } catch {
    return false;
  }
}

/** 刷新 Kimi Token */
export async function refreshKimiToken(
  refreshToken: string
): Promise<{ access_token: string; refresh_token: string }> {
  const resp = await fetch("https://kimi.moonshot.cn/api/auth/token/refresh", {
    headers: {
      Authorization: `Bearer ${refreshToken}`,
      "x-msh-platform": "web",
      "x-msh-version": "1.0.0",
    },
  });

  if (!resp.ok) {
    throw new Error(`Kimi Token 刷新失败: HTTP ${resp.status}`);
  }

  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
  };

  if (!data.access_token || !data.refresh_token) {
    throw new Error("Kimi Token 刷新响应缺少 token 字段");
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  };
}

/** 构建通用请求头 */
function buildHeaders(creds: KimiCreds): Record<string, string> {
  return {
    Authorization: `Bearer ${creds.access_token}`,
    "Content-Type": "application/connect+json",
    "Connect-Protocol-Version": "1",
    "x-msh-platform": "web",
    "x-msh-session-id": "",
    "x-msh-device-id": "",
    "x-msh-version": "1.0.0",
    "x-language": "zh-CN",
    "r-timezone": "Asia/Shanghai",
    "x-traffic-id": creds.traffic_id ?? "",
    "User-Agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
    Referer: "https://www.kimi.com/",
  };
}

/** 构建 Chat 请求 payload */
function buildChatPayload(
  message: string,
  thinking: boolean,
  search: boolean,
  chatId?: string,
  fileReferences?: PlatformFileRef[]
): Record<string, unknown> {
  const tools = search ? [{ type: "TOOL_TYPE_SEARCH", search: {} }] : [];

  // 构建 blocks：文本 + 文件引用
  const blocks: Record<string, unknown>[] = [{ message_id: "", text: { content: message } }];
  if (fileReferences) {
    for (const ref of fileReferences) {
      if (ref.kimi?.file_id) {
        blocks.push({ file: { id: ref.kimi.file_id } });
      }
    }
  }

  const payload: Record<string, unknown> = {
    scenario: "SCENARIO_K2D5",
    ...(chatId ? { chat_id: chatId } : {}),
    tools,
    message: {
      role: "user",
      blocks,
      scenario: "SCENARIO_K2D5",
    },
    options: { thinking },
  };
  return payload;
}

/** 拼接两个 Uint8Array */
function concatUint8Array(
  a: Uint8Array<ArrayBufferLike>,
  b: Uint8Array<ArrayBufferLike>
): Uint8Array<ArrayBufferLike> {
  const result = new Uint8Array(a.length + b.length);
  result.set(a, 0);
  result.set(b, a.length);
  return result;
}

/** Connect 帧编码：1 byte flags + 4 bytes big-endian length + JSON body */
function encodeConnectFrame(payload: Record<string, unknown>): Uint8Array {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  const len = jsonBytes.length;
  const frame = new Uint8Array(5 + len);
  frame[0] = 0x00; // flags: 无压缩
  frame[1] = (len >>> 24) & 0xff;
  frame[2] = (len >>> 16) & 0xff;
  frame[3] = (len >>> 8) & 0xff;
  frame[4] = len & 0xff;
  frame.set(jsonBytes, 5);
  return frame;
}

/** 解析后的帧 */
interface ParsedFrame {
  flags: number;
  data: Record<string, unknown>;
  isEos: boolean;
}

/** 从缓冲区解析所有完整帧，返回解析结果和剩余缓冲区 */
function parseFrames(buffer: Uint8Array<ArrayBufferLike>): {
  frames: ParsedFrame[];
  remaining: Uint8Array<ArrayBufferLike>;
} {
  const frames: ParsedFrame[] = [];
  let offset = 0;

  while (offset + 5 <= buffer.length) {
    const flags = buffer[offset];
    const bodyLen =
      ((buffer[offset + 1] & 0xff) << 24) |
      ((buffer[offset + 2] & 0xff) << 16) |
      ((buffer[offset + 3] & 0xff) << 8) |
      (buffer[offset + 4] & 0xff);

    if (offset + 5 + bodyLen > buffer.length) break; // 不完整帧

    const bodyBytes = buffer.slice(offset + 5, offset + 5 + bodyLen);
    try {
      const data = JSON.parse(new TextDecoder().decode(bodyBytes)) as Record<
        string,
        unknown
      >;
      frames.push({
        flags,
        data,
        isEos: (flags & 0x02) !== 0,
      });
    } catch {
      // JSON 解析失败，跳过此帧
    }
    offset += 5 + bodyLen;
  }

  const remaining = buffer.slice(offset);
  return { frames, remaining };
}

/** 从帧中提取 ChatDelta */
function frameToDelta(frame: ParsedFrame): ChatDelta | null {
  const d = frame.data;

  // 错误帧
  if (d.error) {
    const err = d.error as { code?: string; details?: Array<{ debug?: { reason?: string } }> };
    const reason = err.details?.[0]?.debug?.reason ?? err.code ?? "unknown";
    throw new Error(`Kimi 错误帧: ${reason}`);
  }

  // 心跳帧
  if (d.heartbeat !== undefined) return null;

  // done 帧 — 不代表流结束（可能多次），由 isEos 判断
  if (d.done !== undefined) return null;

  // chat 对象 — 提取 chat.id
  if (d.chat && typeof d.chat === "object") {
    const chat = d.chat as { id?: string };
    if (chat.id) {
      return { platformConvId: chat.id };
    }
    return null;
  }

  // message 对象 — 状态更新（可能是独立帧或附带 op/mask）
  if (d.message && typeof d.message === "object") {
    const msg = d.message as { status?: string; role?: string };
    // Kimi 返回 MESSAGE_STATUS_COMPLETED
    if (msg.status === "COMPLETED" || msg.status === "MESSAGE_STATUS_COMPLETED") {
      return { finish_reason: "stop" };
    }
    return null;
  }

  // 增量帧 — op + mask + block
  const op = d.op as string | undefined;
  const mask = d.mask as string | undefined;
  const block = d.block as Record<string, unknown> | undefined;
  if (!op || !block) return null;

  // 异常块 — 服务端过载、内容撤回等
  if (mask === "block.exception" && block.exception) {
    const exc = block.exception as {
      error?: { reason?: string; localizedMessage?: { message?: string } };
    };
    const reason = exc.error?.reason ?? "unknown";
    const localizedMsg = exc.error?.localizedMessage?.message;
    if (reason === "REASON_COMPLETION_OVERLOADED") {
      throw new Error(localizedMsg ?? "Kimi 服务繁忙，请稍后重试");
    }
    throw new Error(`Kimi 异常: ${reason}${localizedMsg ? ` - ${localizedMsg}` : ""}`);
  }

  // 正文增量
  if (op === "append" && mask === "block.text.content") {
    const text = block.text as { content?: string } | undefined;
    if (text?.content) return { content: text.content };
  }
  if (op === "set" && mask === "block.text") {
    const text = block.text as { content?: string } | undefined;
    if (text?.content) return { content: text.content };
  }

  // 思考增量
  if (op === "append" && mask === "block.think.content") {
    const think = block.think as { content?: string } | undefined;
    if (think?.content) return { reasoning_content: think.content };
  }
  if (op === "set" && mask === "block.think") {
    const think = block.think as { content?: string } | undefined;
    if (think?.content) return { reasoning_content: think.content };
  }

  // 无 mask 的 set 帧
  if (op === "set" && mask === undefined) {
    if (block.text) {
      const text = block.text as { content?: string };
      if (text.content) return { content: text.content };
    }
    if (block.think) {
      const think = block.think as { content?: string };
      if (think.content) return { reasoning_content: think.content };
    }
  }

  return null;
}

// ============================================================
// KimiAdapter
// ============================================================

export class KimiAdapter implements ChatAdapter {
  async validateCredentials(credentials: Record<string, string>): Promise<void> {
    // 调用 getUserInfo 真正验证凭据是否有效
    await this.getUserInfo(credentials);
  }

  /**
   * 确保凭据中的 access_token 有效，如果即将过期则自动刷新。
   * 返回刷新结果（refreshed=true 表示已刷新，调用方需更新 DB）。
   * 如果刷新失败，返回原始凭据（不抛错，让实际请求去验证）。
   */
  async ensureFreshToken(
    credentials: Record<string, string>,
    credentialId: number
  ): Promise<TokenRefreshResult> {
    const creds = credentials as unknown as KimiCreds;

    // Token 仍有效且不即将过期 → 无需刷新
    if (!isTokenExpiring(creds.access_token)) {
      return {
        access_token: creds.access_token,
        refresh_token: creds.refresh_token ?? "",
        refreshed: false,
      };
    }

    // 即将过期或已过期 → 尝试刷新
    if (!creds.refresh_token) {
      console.warn(`[Kimi] Credential #${credentialId} token 即将过期但无 refresh_token`);
      return {
        access_token: creds.access_token,
        refresh_token: "",
        refreshed: false,
      };
    }

    // refresh_token 也过期了 → 无法刷新
    if (isTokenExpired(creds.refresh_token)) {
      console.warn(`[Kimi] Credential #${credentialId} refresh_token 也已过期，无法刷新`);
      return {
        access_token: creds.access_token,
        refresh_token: creds.refresh_token,
        refreshed: false,
      };
    }

    try {
      console.log(`[Kimi] Credential #${credentialId} token 即将过期，自动刷新...`);
      const result = await refreshKimiToken(creds.refresh_token);

      // 更新 DB 中的凭据
      const { createServiceClient } = await import("@/storage/database/supabase-client");
      const client = createServiceClient();
      const { error } = await client
        .from("credentials")
        .update({
          credentials: {
            ...credentials,
            access_token: result.access_token,
            refresh_token: result.refresh_token,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", credentialId);

      if (error) {
        console.error(`[Kimi] 更新 DB 凭据失败:`, error.message);
      } else {
        console.log(`[Kimi] Credential #${credentialId} token 刷新成功并已更新 DB`);
      }

      return {
        access_token: result.access_token,
        refresh_token: result.refresh_token,
        refreshed: true,
      };
    } catch (err) {
      console.error(`[Kimi] Token 刷新失败:`, err instanceof Error ? err.message : err);
      return {
        access_token: creds.access_token,
        refresh_token: creds.refresh_token ?? "",
        refreshed: false,
      };
    }
  }

  async getUserInfo(credentials: Record<string, string>): Promise<PlatformUserInfo> {
    const creds = credentials as unknown as KimiCreds;
    const resp = await fetch("https://kimi.moonshot.cn/api/user", {
      headers: {
        Authorization: `Bearer ${creds.access_token}`,
        "x-msh-platform": "web",
      },
    });
    if (!resp.ok) {
      throw new Error(`获取 Kimi 用户信息失败: HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { id?: string; name?: string };
    if (!data.id) {
      throw new Error("Kimi 用户信息缺少 id 字段");
    }
    return { userId: data.id, nickname: data.name ?? data.id };
  }

  async *chat(params: ChatParams): AsyncGenerator<ChatDelta> {
    const creds = params.credentials as unknown as KimiCreds;
    const headers = buildHeaders(creds);

    // 构建 payload
    const payload = buildChatPayload(
      params.message,
      params.thinking,
      params.search,
      params.conversationId,
      params.fileReferences
    );

    // 编码 Connect 帧
    const frame = encodeConnectFrame(payload);

    // 发起请求
    const resp = await fetch(
      `${BASE_URL}/apiv2/kimi.gateway.chat.v1.ChatService/Chat`,
      {
        method: "POST",
        headers,
        body: new Uint8Array(frame),
      }
    );

    if (!resp.ok) {
      throw new Error(`Kimi Chat 请求失败: HTTP ${resp.status}`);
    }
    if (!resp.body) {
      throw new Error("Kimi Chat 响应无 body");
    }

    // 解析 Connect 帧流
    const reader = resp.body.getReader();
    let buffer: Uint8Array<ArrayBufferLike> = new Uint8Array(0);

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer = concatUint8Array(buffer, value);
        const { frames, remaining } = parseFrames(buffer);
        buffer = remaining;

        for (const f of frames) {
          try {
            const delta = frameToDelta(f);
            if (delta) yield delta;
          } catch (e) {
            // 错误帧 → 在流中输出错误后结束
            const msg = e instanceof Error ? e.message : "未知错误";
            yield { content: `\n[错误] ${msg}` } as ChatDelta;
            yield { finish_reason: "stop" };
            return;
          }

          // EOS 帧标记流结束
          if (f.isEos) {
            return;
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    // 流结束但没收到 finish_reason，补一个
    yield { finish_reason: "stop" };
  }

  /** 获取对话历史消息 */
  async getConversationMessages(
    conversationId: string,
    credentials: Record<string, string>
  ): Promise<ChatMessage[]> {
    const creds = credentials as unknown as KimiCreds;
    const res = await fetch(`${BASE_URL}/apiv2/kimi.gateway.chat.v1.ChatService/ListMessages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${creds.access_token}`,
      },
      body: JSON.stringify({ chat_id: conversationId, page_size: 100 }),
    });

    if (!res.ok) {
      throw new Error(`获取 Kimi 对话历史失败: HTTP ${res.status}`);
    }

    const data = await res.json();
    const messages: ChatMessage[] = [];

    for (const msg of data.messages || []) {
      if (msg.role !== "user" && msg.role !== "assistant") continue;
      if (msg.status === "MESSAGE_STATUS_GENERATING") continue;

      let content = "";
      let reasoning_content: string | undefined;

      for (const block of msg.blocks || []) {
        if (block.text?.content) {
          content += block.text.content;
        } else if (block.think?.content) {
          reasoning_content = (reasoning_content || "") + block.think.content;
        }
      }

      if (content || reasoning_content) {
        messages.push({
          role: msg.role as "user" | "assistant",
          content: content || "",
          reasoning_content,
          created_at: msg.create_time,
        });
      }
    }

    return messages;
  }

  /** 上传文件到 Kimi 平台 */
  async uploadFile(params: {
    fileBuffer: Buffer;
    filename: string;
    contentType: string;
    credentials: Record<string, string>;
  }): Promise<PlatformFileRef> {
    const creds = params.credentials as unknown as KimiCreds;

    // Step 1: 上传文件
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(params.fileBuffer)], { type: params.contentType });
    formData.append("file", blob, params.filename);
    formData.append("type", "file");

    const uploadResp = await fetch(`${FILE_API_BASE}/file/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.access_token}`,
        Origin: "https://www.kimi.com",
      },
      body: formData,
    });

    if (!uploadResp.ok) {
      const text = await uploadResp.text().catch(() => "");
      throw new Error(`Kimi 文件上传失败: HTTP ${uploadResp.status} ${text}`);
    }

    const uploadData = (await uploadResp.json()) as {
      file?: { id?: string };
    };
    const fileId = uploadData.file?.id;
    if (!fileId) {
      throw new Error(`Kimi 文件上传返回缺少 file.id: ${JSON.stringify(uploadData)}`);
    }

    // Step 2: 轮询等待文件解析完成
    const maxPolling = 15; // 最多 15 次，每次 2s，共 30s
    for (let i = 0; i < maxPolling; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));

      const parseResp = await fetch(
        `${FILE_API_BASE}/kimi.gateway.file.v1.FileService/GetFileParseProgress`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${creds.access_token}`,
          },
          body: JSON.stringify({ file_ids: [fileId] }),
        }
      );

      if (!parseResp.ok) {
        console.warn(`[Kimi] 解析进度查询失败: HTTP ${parseResp.status}`);
        continue;
      }

      const parseData = (await parseResp.json()) as {
        progresses?: Array<{ fileId?: string; status?: string }>;
      };

      const progress = parseData.progresses?.find((p) => p.fileId === fileId);
      if (progress?.status === "PROCESS_STATUS_SUCCESS") {
        console.log(`[Kimi] 文件 ${fileId} 解析完成`);
        return { kimi: { file_id: fileId } };
      }
      if (progress?.status === "PROCESS_STATUS_FAILED") {
        throw new Error(`Kimi 文件解析失败: file_id=${fileId}`);
      }
      // PROCESS_STATUS_PENDING / PROCESS_STATUS_PROCESSING → 继续轮询
    }

    throw new Error(`Kimi 文件解析超时 (30s): file_id=${fileId}`);
  }
}

// ============================================================
// 元宝 Hy3 Adapter — SSE 协议
// ============================================================

import type { ChatAdapter, ChatDelta, ChatParams, ChatMessage, PlatformUserInfo, PlatformFileRef } from "../types";
import { createHmac, createHash, randomBytes } from "crypto";

const BASE_URL = "https://yuanbao.tencent.com";
const AGENT_ID = "naQivTmsDa";

/** 清理元宝自定义标记 */
function cleanYuanbaoContent(text: string): string {
  return text.replace(/\[\]\(@[a-zA-Z_]+=[a-zA-Z0-9_]+\)/g, "");
}

/** 元宝凭据字段 */
interface YuanbaoCreds {
  hy_token: string;
  hy_user: string;
  hy_source?: string;
}

/** 构建元宝通用请求头 */
function buildHeaders(creds: YuanbaoCreds): Record<string, string> {
  const deviceId = crypto.randomUUID().replace(/-/g, "").slice(0, 32);
  return {
    "X-device-id": deviceId,
    "X-AgentID": AGENT_ID,
    "X-Source": "web",
    "X-Platform": "win",
    "X-Language": "zh-CN",
    "X-Requested-With": "XMLHttpRequest",
    "X-WebVersion": "2.67.0",
    "X-Timestamp": Date.now().toString(),
    "X-HY92": deviceId,
    "X-HY93": deviceId,
    Cookie: `hy_source=${creds.hy_source ?? "web"}; hy_token=${creds.hy_token}; hy_user=${creds.hy_user}`,
  };
}

/** 构建 Chat 请求体 */
function buildChatPayload(
  message: string,
  thinking: boolean,
  search: boolean,
  fileReferences?: PlatformFileRef[]
): Record<string, unknown> {
  const chatModelId = thinking ? "hunyuan_t1" : "hunyuan_gpt_175B_0404";
  const supportFunctions = search
    ? ["openAutoSearchSwitch", "openInternetSearch"]
    : ["openAutoSearchSwitch", "autoInternetSearch"];
  const internetSearch = search ? "openInternetSearch" : "autoInternetSearch";

  // 构建 multimedia 数组
  const multimedia: Record<string, unknown>[] = [];
  if (fileReferences) {
    for (const ref of fileReferences) {
      if (ref.yuanbao) {
        multimedia.push(ref.yuanbao);
      }
    }
  }

  return {
    model: "gpt_175B_0404",
    prompt: message,
    plugin: "Adaptive",
    displayPrompt: message,
    displayPromptType: 1,
    agentId: AGENT_ID,
    isTemporary: false,
    projectId: "",
    chatModelId,
    supportFunctions,
    docOpenid: "",
    options: {
      imageIntention: {
        needIntentionModel: true,
        backendUpdateFlag: 2,
        intentionStatus: true,
      },
    },
    multimedia,
    supportHint: 1,
    chatModelExtInfo: JSON.stringify({
      modelId: "hunyuan_gpt_175B_0404",
      subModelId: thinking ? "hunyuan_t1" : "",
      supportFunctions: { internetSearch: search ? "" : "" },
      internetSearch,
    }),
    applicationIdList: [],
    version: "v2",
    extReportParams: null,
    isAtomInput: false,
    offsetOfHour: 8,
    offsetOfMinute: 0,
  };
}

/** 解析 SSE 行，提取 data 内容 */
function parseSSELines(chunk: string): string[] {
  const results: string[] = [];
  for (const line of chunk.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("data: ")) {
      results.push(trimmed.slice(6));
    }
  }
  return results;
}

/** 处理单个 SSE data 事件，转换为 ChatDelta */
function processSSEData(data: string): ChatDelta | null {
  // 非标准行：status / text / search_with_text / deep_search 等
  if (
    data === "status" ||
    data === "text" ||
    data === "search_with_text" ||
    data === "deep_search"
  ) {
    return null;
  }

  // 流结束
  if (data === "[DONE]") {
    return { finish_reason: "stop" };
  }

  // 尝试解析 JSON
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }

  const type = json.type as string | undefined;
  if (!type) return null;

  // 文本输出
  if (type === "text" && typeof json.msg === "string") {
    // 过滤元宝自定义标记
    const cleaned = cleanYuanbaoContent(json.msg as string);
    if (cleaned) return { content: cleaned };
    return null;
  }

  // 深度思考
  if (type === "deepSearch") {
    const contents = json.contents as Array<{ msg?: string }> | null;
    if (contents && contents.length > 0 && typeof contents[0].msg === "string") {
      return { reasoning_content: contents[0].msg };
    }
    return null;
  }

  // 元数据 — 流结束信号
  if (type === "meta") {
    return { finish_reason: "stop" };
  }

  // 搜索步骤进度
  if (type === "step" && typeof json.msg === "string") {
    return { reasoning_content: json.msg as string };
  }

  // 搜索引用资料
  if (type === "searchGuid") {
    const title = typeof json.title === "string" ? (json.title as string) : "";
    const docs = json.docs as Array<{ title?: string; url?: string }> | null;
    if (title || docs) {
      let msg = title || "搜索参考资料";
      if (docs && docs.length > 0) {
        msg += "\n" + docs
          .slice(0, 5) // 最多展示 5 条
          .map((d, i) => `  ${i + 1}. ${d.title || "无标题"}`)
          .join("\n");
        if (docs.length > 5) {
          msg += `\n  ...及其他 ${docs.length - 5} 篇资料`;
        }
      }
      return { reasoning_content: msg };
    }
    return null;
  }

  // 其他事件忽略
  return null;
}

// ============================================================
// YuanbaoAdapter
// ============================================================

export class YuanbaoAdapter implements ChatAdapter {
  async validateCredentials(credentials: Record<string, string>): Promise<void> {
    const creds = credentials as unknown as YuanbaoCreds;
    if (!creds.hy_token || !creds.hy_user) {
      throw new Error("元宝凭据缺少 hy_token 或 hy_user");
    }
    const headers = buildHeaders(creds);
    const resp = await fetch(`${BASE_URL}/api/getuserinfo`, { headers });
    if (!resp.ok) {
      throw new Error(`元宝凭据验证失败: HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { status?: number };
    if (data.status !== 2) {
      throw new Error("元宝 Cookie 已失效");
    }
  }

  async getUserInfo(credentials: Record<string, string>): Promise<PlatformUserInfo> {
    const creds = credentials as unknown as YuanbaoCreds;
    const headers = buildHeaders(creds);
    const resp = await fetch(`${BASE_URL}/api/getuserinfo`, { headers });
    if (!resp.ok) {
      throw new Error(`获取元宝用户信息失败: HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as {
      status?: number;
      userId?: string;
      nickName?: string;
      userName?: string;
    };
    if (data.status !== 2) {
      throw new Error("元宝 Cookie 已失效");
    }
    if (!data.userId) {
      throw new Error("元宝用户信息缺少 userId 字段");
    }
    return { userId: data.userId, nickname: data.nickName ?? data.userName ?? data.userId };
  }

  async *chat(params: ChatParams): AsyncGenerator<ChatDelta> {
    const creds = params.credentials as unknown as YuanbaoCreds;
    const headers = buildHeaders(creds);

    // 1. 获取或创建会话
    let conversationId = params.conversationId;
    if (!conversationId) {
      const createResp = await fetch(
        `${BASE_URL}/api/user/agent/conversation/create`,
        {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ agentId: AGENT_ID }),
        }
      );
      if (!createResp.ok) {
        throw new Error(`元宝创建会话失败: HTTP ${createResp.status}`);
      }
      const createData = (await createResp.json()) as { id?: string };
      conversationId = createData.id;
      if (!conversationId) {
        throw new Error("元宝创建会话未返回 conversationId");
      }
      // 输出平台会话 ID 供 route 层写入 DB
      yield { platformConvId: conversationId };
    }

    // 2. 构建 Chat 请求
    const payload = buildChatPayload(params.message, params.thinking, params.search, params.fileReferences);
    const chatResp = await fetch(`${BASE_URL}/api/chat/${conversationId}`, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "text/plain;charset=UTF-8",
      },
      body: JSON.stringify(payload),
    });

    if (!chatResp.ok) {
      throw new Error(`元宝 Chat 请求失败: HTTP ${chatResp.status}`);
    }
    if (!chatResp.body) {
      throw new Error("元宝 Chat 响应无 body");
    }

    // 3. 解析 SSE 流
    const reader = chatResp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const dataItems = parseSSELines(buffer);
        buffer = ""; // SSE 行已处理，清空缓冲

        for (const data of dataItems) {
          const delta = processSSEData(data);
          if (delta) {
            // meta 事件后继续读，直到 [DONE]
            if (delta.finish_reason === "stop") {
              // 等待 [DONE] 才真正结束，这里不 yield finish_reason
              // 先检查是否已经到 [DONE]
              if (data === "[DONE]") {
                yield { finish_reason: "stop" };
                return;
              }
              // meta 事件，可能有 [DONE] 跟随
              continue;
            }
            yield delta;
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
    const creds = credentials as unknown as YuanbaoCreds;
    const res = await fetch(
      `${BASE_URL}/api/user/agent/conversation/v1/detail`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `hy_user=${creds.hy_user}; hy_token=${creds.hy_token}; hy_source=${creds.hy_source || "web"}`,
        },
        body: JSON.stringify({ conversationId }),
      }
    );

    if (!res.ok) {
      throw new Error(`获取元宝对话历史失败: HTTP ${res.status}`);
    }

    const data = await res.json();
    const messages: ChatMessage[] = [];

    // 元宝对话历史格式：convs 数组，每条含 speechesV2
    const convs = data?.convs || data?.data?.messages || [];
    for (const conv of convs) {
      const isUser = conv.speaker === "user";
      const isAI = conv.speaker === "ai";
      if (!isUser && !isAI) continue;

      const role = isUser ? "user" : "assistant";
      let content = "";
      let reasoning_content: string | undefined;

      // speechesV2 格式
      const speeches = conv.speechesV2 || [];
      for (const speech of speeches) {
        if (!speech.content || !Array.isArray(speech.content)) continue;
        for (const part of speech.content) {
          if (part.type === "text" && part.msg) {
            content += cleanYuanbaoContent(part.msg);
          } else if (part.type === "deepSearch" && part.contents && Array.isArray(part.contents)) {
            for (const c of part.contents) {
              if (c.type === "text" && c.msg) {
                reasoning_content = (reasoning_content || "") + cleanYuanbaoContent(c.msg) + "\n";
              }
            }
          }
        }
      }

      // 兼容旧格式：content 字符串/数组
      if (!content && typeof conv.content === "string") {
        content = cleanYuanbaoContent(conv.content);
      } else if (!content && Array.isArray(conv.content)) {
        for (const part of conv.content) {
          if (part.type === "text" && part.text) {
            content += cleanYuanbaoContent(part.text);
          } else if (part.type === "thinking" && part.text) {
            reasoning_content = (reasoning_content || "") + part.text;
          }
        }
      }

      if (content || reasoning_content) {
        messages.push({
          role: role as "user" | "assistant",
          content: content || "",
          reasoning_content,
          created_at: conv.createdAt || conv.createTime,
        });
      }
    }

    return messages;
  }

  /** 上传文件到元宝平台 */
  async uploadFile(params: {
    fileBuffer: Buffer;
    filename: string;
    contentType: string;
    credentials: Record<string, string>;
  }): Promise<PlatformFileRef> {
    const creds = params.credentials as unknown as YuanbaoCreds;
    const headers = buildHeaders(creds);
    headers["Content-Type"] = "application/json";

    // Step 1: 获取上传凭证
    const genResp = await fetch(`${BASE_URL}/api/resource/genUploadInfo`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        fileName: params.filename,
        docFrom: "localDoc",
        docOpenId: "",
      }),
    });

    if (!genResp.ok) {
      const text = await genResp.text().catch(() => "");
      throw new Error(`元宝获取上传凭证失败: HTTP ${genResp.status} ${text}`);
    }

    const genData = (await genResp.json()) as {
      bucketName?: string;
      location?: string;
      encryptTmpSecretId?: string;
      encryptTmpSecretKey?: string;
      encryptToken?: string;
      startTime?: number;
      expiredTime?: number;
      resourceUrl?: string;
      resourceID?: string;
      supportAccelerate?: boolean;
      accelerateDomain?: string;
    };

    if (!genData.bucketName || !genData.location || !genData.encryptTmpSecretId || !genData.encryptTmpSecretKey || !genData.startTime || !genData.expiredTime || !genData.resourceUrl || !genData.resourceID) {
      throw new Error(`元宝上传凭证返回缺少必要字段: ${JSON.stringify(genData)}`);
    }

    // Step 2: COS HMAC-SHA1 签名 + 上传
    const cosHost = `${genData.bucketName}.cos.accelerate.myqcloud.com`;
    const signature = computeCOSSignature({
      secretId: genData.encryptTmpSecretId,
      secretKey: genData.encryptTmpSecretKey,
      startTime: genData.startTime,
      expiredTime: genData.expiredTime,
      method: "put",
      location: genData.location,
      host: cosHost,
    });

    const cosResp = await fetch(`https://${cosHost}${genData.location}`, {
      method: "PUT",
      headers: {
        Authorization: signature,
        "x-cos-security-token": genData.encryptToken ?? "",
        "Content-Type": params.contentType,
      },
      body: new Uint8Array(params.fileBuffer),
    });

    if (!cosResp.ok) {
      const text = await cosResp.text().catch(() => "");
      throw new Error(`元宝 COS 上传失败: HTTP ${cosResp.status} ${text}`);
    }

    // Step 3: 注册文件（asyncFileParse）
    const isImage = params.contentType.startsWith("image/");
    const parseResp = await fetch(`${BASE_URL}/api/resource/asyncFileParse`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        resourceList: [
          {
            resourceUrl: genData.resourceUrl,
            type: isImage ? "image" : "code",
            size: params.fileBuffer.length,
            purpose: "doc_reparse",
          },
        ],
      }),
    });

    if (!parseResp.ok) {
      const text = await parseResp.text().catch(() => "");
      throw new Error(`元宝注册文件失败: HTTP ${parseResp.status} ${text}`);
    }

    // 等待 1-2 秒让服务端解析
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // 构建 multimedia 对象
    const fileId = randomBytes(8).toString("hex"); // 随机 16 位 hex
    const signUrl = `https://${cosHost}${genData.location}`;

    return {
      yuanbao: {
        type: isImage ? "image" : "code",
        docType: isImage ? "image" : "code",
        url: genData.resourceUrl!,
        signUrl,
        fileName: params.filename,
        size: params.fileBuffer.length,
        width: 0,
        height: 0,
        fileId,
      },
    };
  }
}

/** 计算 COS HMAC-SHA1 签名 */
function computeCOSSignature(params: {
  secretId: string;
  secretKey: string;
  startTime: number;
  expiredTime: number;
  method: string;
  location: string;
  host: string;
}): string {
  const { secretId, secretKey, startTime, expiredTime, method, location, host } = params;

  const keyTime = `${startTime};${expiredTime}`;
  const signKey = createHmac("sha1", secretKey).update(keyTime).digest("hex");

  const httpString = `${method}\n${location}\n\nhost=${host}\n`;
  const stringToSign = `sha1\n${keyTime}\n${createHash("sha1").update(httpString).digest("hex")}\n`;
  const signature = createHmac("sha1", signKey).update(stringToSign).digest("hex");

  return [
    `q-sign-algorithm=sha1`,
    `q-ak=${secretId}`,
    `q-sign-time=${keyTime}`,
    `q-key-time=${keyTime}`,
    `q-header-list=host`,
    `q-url-param-list=`,
    `q-signature=${signature}`,
  ].join("&");
}

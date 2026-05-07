// ============================================================
// 元宝 Hy3 Adapter — SSE 协议
// ============================================================

import type { ChatAdapter, ChatDelta, ChatParams, PlatformUserInfo } from "../types";

const BASE_URL = "https://yuanbao.tencent.com";
const AGENT_ID = "naQivTmsDa";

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
  search: boolean
): Record<string, unknown> {
  const chatModelId = thinking ? "hunyuan_t1" : "hunyuan_gpt_175B_0404";
  const supportFunctions = search
    ? ["openAutoSearchSwitch", "openInternetSearch"]
    : ["openAutoSearchSwitch", "autoInternetSearch"];
  const internetSearch = search ? "openInternetSearch" : "autoInternetSearch";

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
    multimedia: [],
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
    // 过滤元宝自定义标记，如 [](@mark_underline=1)
    const cleaned = (json.msg as string).replace(/\[\]\(@[a-zA-Z_]+=\d+\)/g, "");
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
    const payload = buildChatPayload(params.message, params.thinking, params.search);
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
}

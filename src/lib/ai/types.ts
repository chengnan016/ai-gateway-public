// ============================================================
// AI Gateway — 统一类型定义 + Model 映射表
// ============================================================

/** 平台标识 */
export type Provider = "kimi" | "yuanbao";

/** ChatAdapter 输出的增量数据 */
export interface ChatDelta {
  role?: "assistant";
  content?: string;
  reasoning_content?: string;
  finish_reason?: "stop" | null;
  /** 平台侧会话 ID（Kimi 从首帧提取，元宝从 create 响应提取） */
  platformConvId?: string;
}

/** 平台文件引用（上传后返回的平台侧标识） */
export interface PlatformFileRef {
  kimi?: { file_id: string };
  yuanbao?: {
    type: string;
    docType: string;
    url: string;
    signUrl: string;
    fileName: string;
    size: number;
    width: number;
    height: number;
    fileId: string;
  };
}

/** ChatAdapter 输入参数 */
export interface ChatParams {
  message: string;
  thinking: boolean;
  search: boolean;
  /** 平台侧会话 ID，空=新建对话 */
  conversationId?: string;
  /** 平台凭据（已解密） */
  credentials: Record<string, string>;
  /** 文件引用列表（平台上传后的引用，直接传入 chat payload） */
  fileReferences?: PlatformFileRef[];
}

/** 平台用户信息 */
export interface PlatformUserInfo {
  /** 平台用户唯一 ID */
  userId: string;
  /** 用户昵称 */
  nickname: string;
}

/** 对话历史消息 */
export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  /** 思考内容（如有） */
  reasoning_content?: string;
  /** 消息时间 */
  created_at?: string;
}

/** ChatAdapter 接口 */
export interface ChatAdapter {
  /** 预检凭据是否可用，不可用则抛错 */
  validateCredentials(credentials: Record<string, string>): Promise<void>;
  /** 获取平台用户信息（用于凭据绑定和去重） */
  getUserInfo(credentials: Record<string, string>): Promise<PlatformUserInfo>;
  /** 执行对话，yield 增量 delta */
  chat(params: ChatParams): AsyncGenerator<ChatDelta>;
  /** 获取对话历史消息 */
  getConversationMessages(
    conversationId: string,
    credentials: Record<string, string>
  ): Promise<ChatMessage[]>;
  /** 上传文件到平台，返回平台侧文件引用 */
  uploadFile(params: {
    fileBuffer: Buffer;
    filename: string;
    contentType: string;
    credentials: Record<string, string>;
  }): Promise<PlatformFileRef>;
}

/** 模型配置 */
export interface ModelConfig {
  id: string;
  provider: Provider;
  ownedBy: string;
  thinking: boolean;
  search: boolean;
  created: number;
}

// ---- Model 映射表 ----

export const MODEL_MAP: Record<string, ModelConfig> = {
  "kimi-k2": {
    id: "kimi-k2",
    provider: "kimi",
    ownedBy: "kimi",
    thinking: false,
    search: false,
    created: 1746576000,
  },
  "kimi-k2-thinking": {
    id: "kimi-k2-thinking",
    provider: "kimi",
    ownedBy: "kimi",
    thinking: true,
    search: false,
    created: 1746576000,
  },
  "kimi-k2-search": {
    id: "kimi-k2-search",
    provider: "kimi",
    ownedBy: "kimi",
    thinking: false,
    search: true,
    created: 1746576000,
  },
  "kimi-k2-thinking-search": {
    id: "kimi-k2-thinking-search",
    provider: "kimi",
    ownedBy: "kimi",
    thinking: true,
    search: true,
    created: 1746576000,
  },
  "yuanbao-hy3": {
    id: "yuanbao-hy3",
    provider: "yuanbao",
    ownedBy: "yuanbao",
    thinking: false,
    search: false,
    created: 1746576000,
  },
  "yuanbao-t1": {
    id: "yuanbao-t1",
    provider: "yuanbao",
    ownedBy: "yuanbao",
    thinking: true,
    search: false,
    created: 1746576000,
  },
  "yuanbao-t1-search": {
    id: "yuanbao-t1-search",
    provider: "yuanbao",
    ownedBy: "yuanbao",
    thinking: true,
    search: true,
    created: 1746576000,
  },
};

/** 合并 model 名称默认值与请求体字段，请求体优先 */
export function resolveModelOptions(
  model: string,
  reqThinking?: boolean,
  reqSearch?: boolean
): { thinking: boolean; search: boolean } {
  const config = MODEL_MAP[model];
  if (!config) return { thinking: false, search: false };
  return {
    thinking: reqThinking ?? config.thinking,
    search: reqSearch ?? config.search,
  };
}

/** OpenAI 兼容错误格式 */
export interface OpenAIError {
  error: {
    message: string;
    type: string;
    code: string;
  };
}

export function makeError(
  message: string,
  type: string,
  code: string
): OpenAIError {
  return { error: { message, type, code } };
}

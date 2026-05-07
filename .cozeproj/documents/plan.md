# AI Gateway — 架构与技术文档

## 概述

统一的 AI 代理网关，对外暴露 OpenAI 兼容 API（`/v1/models` + `/v1/chat/completions`），对内通过 Adapter 模式适配多个 AI 逆向平台。MVP 支持 Kimi K2 和腾讯元宝 Hy3，Stateful 模式管理多轮对话，DB 多账号凭据管理。集成 Supabase 数据库和 S3 对象存储。

## 技术方案

| 维度 | 选择 | 理由 |
|------|------|------|
| 框架 | Next.js 16 (App Router) | 项目已有基础，API Routes 天然支持 |
| 语言 | TypeScript 5 (strict) | 类型安全 |
| 数据库 | Supabase (PostgreSQL) | 已集成，RLS 支持 |
| 对象存储 | S3 兼容 (coze-coding-dev-sdk) | 已集成 |
| 流式协议 | SSE (text/event-stream) | OpenAI 标准 |
| 对外格式 | OpenAI Chat Completions 兼容 | 可直接用 OpenAI SDK |
| 上下文模式 | Stateful（x-conversation-id） | 逆向平台有状态，原生多轮质量最高 |
| 凭据存储 | 仅 DB（credentials 表） | 多账号支持，运行时增删改 |
| Adapter 模式 | 每个 provider 一个 ChatAdapter 类 | 解耦，新增 provider 零改动已有代码 |

## 目录结构

```
src/
├── app/
│   ├── api/                        # 已有业务 API
│   │   ├── tests/                  # test 表 CRUD
│   │   ├── upload/                 # 文件上传/下载
│   │   └── env/                    # 环境变量读取
│   ├── v1/                         # OpenAI 兼容 API
│   │   ├── models/route.ts         # GET /v1/models
│   │   └── chat/completions/
│   │       └── route.ts            # POST /v1/chat/completions
│   └── page.tsx                    # 首页（兜底页）
│
├── lib/
│   ├── ai/                         # AI Gateway 核心
│   │   ├── types.ts                # 统一类型 + Model 映射表
│   │   ├── sse-writer.ts           # OpenAI SSE 格式化输出
│   │   ├── credential-store.ts     # 凭据管理（DB 读取 + 轮询选择）
│   │   └── adapters/
│   │       ├── base.ts             # ChatAdapter 接口
│   │       ├── kimi.ts             # Kimi K2（Connect 帧协议）
│   │       └── yuanbao.ts          # 元宝 Hy3（SSE）
│   └── storage/database/
│       ├── supabase-client.ts      # Supabase 客户端
│       └── shared/schema.ts        # Drizzle Schema
```

## 数据库设计

### credentials 表（凭据存储，多账号）

```sql
CREATE TABLE credentials (
  id           SERIAL PRIMARY KEY,
  provider     VARCHAR(50) NOT NULL,    -- 'kimi' | 'yuanbao'
  label        VARCHAR(100),            -- "主账号" / "备用账号"
  credentials  JSONB NOT NULL,          -- 凭据数据
  is_active    BOOLEAN DEFAULT true,
  last_used_at TIMESTAMPTZ,             -- 轮询调度用
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW()
);
```

**credentials JSONB 结构**：

| provider | 字段 |
|----------|------|
| kimi | `{ "access_token": "...", "refresh_token": "...", "traffic_id": "..." }` |
| yuanbao | `{ "hy_token": "...", "hy_user": "...", "hy_source": "web" }` |

### conversations 表（会话映射，Stateful 模式核心）

```sql
CREATE TABLE conversations (
  id               SERIAL PRIMARY KEY,
  openai_conv_id   VARCHAR(64) NOT NULL UNIQUE,   -- 对外暴露的会话 ID
  provider         VARCHAR(50) NOT NULL,
  platform_conv_id VARCHAR(255) NOT NULL,          -- 平台侧会话 ID
  model            VARCHAR(100) NOT NULL,
  message_count    INTEGER DEFAULT 0,
  credential_id    INTEGER REFERENCES credentials(id),
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  updated_at       TIMESTAMPTZ DEFAULT NOW()
);
```

### 已有表

- `tests` — 测试表 (id, name, description, file_key, created_at, updated_at)
- `health_check` — 系统健康检查表

## API 设计

### GET /v1/models

返回可用模型列表，数据来源于 `types.ts` 中的 MODEL_MAP。

**响应**：
```json
{
  "object": "list",
  "data": [
    { "id": "kimi-k2", "object": "model", "created": 1746576000, "owned_by": "kimi" },
    { "id": "kimi-k2-thinking", "object": "model", "created": 1746576000, "owned_by": "kimi" },
    { "id": "kimi-k2-search", "object": "model", "created": 1746576000, "owned_by": "kimi" },
    { "id": "kimi-k2-thinking-search", "object": "model", "created": 1746576000, "owned_by": "kimi" },
    { "id": "yuanbao-hy3", "object": "model", "created": 1746576000, "owned_by": "yuanbao" },
    { "id": "yuanbao-t1", "object": "model", "created": 1746576000, "owned_by": "yuanbao" },
    { "id": "yuanbao-t1-search", "object": "model", "created": 1746576000, "owned_by": "yuanbao" }
  ]
}
```

### POST /v1/chat/completions

OpenAI 兼容入口，按 model 路由到对应 Adapter。

**请求**：
```
POST /v1/chat/completions
Content-Type: application/json
x-conversation-id: <可选，继续对话时传>
x-credential-id: <可选，指定使用的凭据 ID，仅新建对话时生效>
```
```json
{
  "model": "kimi-k2",
  "messages": [{ "role": "user", "content": "你好" }],
  "stream": true,
  "thinking": false,
  "search": false
}
```

**请求字段**：

| 字段 | 必填 | 说明 |
|------|------|------|
| `model` | 是 | 路由到对应 Adapter |
| `messages` | 是 | 仅取最后一条 role=user 的消息 |
| `stream` | 否 | 默认 true；传 false 返回 400 错误 `stream_not_supported` |
| `thinking` | 否 | 启用深度思考，默认 false（优先级高于 model 名称） |
| `search` | 否 | 启用联网搜索，默认 false（优先级高于 model 名称） |
| `temperature` / `max_tokens` / 其他 | 否 | 静默忽略 |

**流式响应**（x-conversation-id 在响应头返回）：
```
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","model":"kimi-k2","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","model":"kimi-k2","choices":[{"index":0,"delta":{"reasoning_content":"让我想想"},"finish_reason":null}]}
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","model":"kimi-k2","choices":[{"index":0,"delta":{"content":"你好"},"finish_reason":null}]}
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","model":"kimi-k2","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}
data: [DONE]
```

**错误格式**（对齐 OpenAI）：
```json
{ "error": { "message": "...", "type": "invalid_request_error", "code": "..." } }
```

| code | HTTP | 场景 |
|------|------|------|
| `stream_not_supported` | 400 | stream=false，当前仅支持流式 |
| `model_not_found` | 400 | model 不在映射表中 |
| `conversation_not_found` | 404 | x-conversation-id 对应的会话不存在 |
| `no_credentials` | 401 | 该 provider 无可用凭据 |
| `credential_inactive` | 401 | 继续对话时绑定的账号已停用 |
| `credential_deleted` | 401 | 继续对话时绑定的账号已删除 |
| `token_expired` | 401 | 平台 Token 过期且刷新失败 |
| `provider_error` | 502 | 平台返回错误 |

### 凭据管理 API

```
GET    /api/credentials           → 列出所有凭据（credentials 字段脱敏，只返回 id/provider/label/is_active/last_used_at）
POST   /api/credentials           → 添加凭据 { provider, label, credentials }
PUT    /api/credentials/[id]      → 更新凭据 { label?, credentials?, is_active? }
DELETE /api/credentials/[id]      → 软删除（is_active=false）
GET    /api/credentials/[id]/test → 测试凭据是否可用（调用 validateCredentials）
```

**鉴权**：凭据 API 需传 `Authorization: Bearer {ADMIN_TOKEN}` 头，ADMIN_TOKEN 通过环境变量配置。无此头或 token 不匹配返回 401。

## 核心架构

### Model 映射

| model 值 | provider | 平台配置 | thinking | search |
|-----------|----------|----------|----------|--------|
| `kimi-k2` | kimi | SCENARIO_K2D5 | false | false |
| `kimi-k2-thinking` | kimi | SCENARIO_K2D5 | true | false |
| `kimi-k2-search` | kimi | SCENARIO_K2D5 | false | true |
| `kimi-k2-thinking-search` | kimi | SCENARIO_K2D5 | true | true |
| `yuanbao-hy3` | yuanbao | hunyuan_gpt_175B_0404 | false | false |
| `yuanbao-t1` | yuanbao | hunyuan_t1 | true | false |
| `yuanbao-t1-search` | yuanbao | hunyuan_t1 | true | true |

### ChatAdapter 接口

```typescript
interface ChatDelta {
  role?: "assistant";
  content?: string;            // 正文增量
  reasoning_content?: string;  // 思考过程增量
  finish_reason?: "stop" | null;
  platformConvId?: string;     // 平台侧会话 ID（仅首帧携带，用于写入 conversations 表）
}

interface ChatParams {
  message: string;
  thinking: boolean;
  search: boolean;
  conversationId?: string;     // 平台侧会话 ID，空=新建
  credentials: Record<string, string>;
}

interface ChatAdapter {
  validateCredentials(credentials: Record<string, string>): Promise<boolean>;
  chat(params: ChatParams): AsyncGenerator<ChatDelta>;
}
```

### 请求处理流程

```
1. 解析请求 → 提取 model / messages 最后一条 / thinking / search
2. 校验 model → 查 MODEL_MAP，不存在返回 model_not_found
3. 检查 x-conversation-id
   ├─ 有 → 查 conversations 表
   │   ├─ 找到 → 继续对话模式
   │   │   ├─ 校验 model 与 conversation.model 一致，不一致返回 model_mismatch (400)
   │   │   ├─ 读取绑定的 credential_id → 查 credentials 表 → 拿到凭据
   │   │   └─ 凭据 is_active=false → 401 "该会话绑定的账号已停用"
   │   └─ 未找到 → 404 conversation_not_found
   └─ 无 → 新建对话模式
       ├─ 生成 openai_conv_id（UUID），写入 x-conversation-id 响应头
       ├─ 凭据选择（见下方"凭据选择策略"）
       └─ 新建平台会话（Kimi 不传 chat_id / 元宝 POST create）
4. 凭据预检 → Adapter.validateCredentials()
   ├─ 失败 → 返回 401（token_expired / no_credentials）
   └─ 成功 → 继续
5. 调用 Adapter.chat() → AsyncGenerator<ChatDelta>
6. 流式转换为 OpenAI SSE 输出（含流级错误处理）
7. 流结束后异步写入/更新 DB
   ├─ 新建对话：platformConvId 从 ChatDelta 中提取，写 conversations 表（绑定 credential_id）
   └─ 继续对话：更新 message_count 和 updated_at
8. 更新 credentials.last_used_at
```

### 凭据选择策略

| 场景 | 选择方式 |
|------|---------|
| 新建对话 + 无 `x-credential-id` | **轮询**：同 provider + is_active=true，选 last_used_at 最早的 |
| 新建对话 + 有 `x-credential-id` | 使用指定凭据（不存在则 401） |
| 继续对话 | 查 conversations.credential_id → 使用该凭据 |

**凭据失效处理**：

| 场景 | 响应 |
|------|------|
| 继续对话时绑定凭据 is_active=false | 401 `credential_inactive` "该会话绑定的账号已停用，请新建会话" |
| 继续对话时绑定凭据已删除 | 401 `credential_deleted` "该会话绑定的账号已删除，请新建会话" |
| 新建对话时指定凭据不存在 | 401 `no_credentials` "指定的凭据不存在" |
| 新建对话时 provider 无可用凭据 | 401 `no_credentials` "No active credentials for provider: xxx" |

## Adapter 实现细节

### 元宝 Adapter

| 步骤 | 操作 |
|------|------|
| 1 | 构建请求头：Cookie（hy_token + hy_user + hy_source）+ X-device-id + X-AgentID 等 |
| 2 | 新建时：POST `/api/user/agent/conversation/create` → conversationId |
| 3 | 构建 Chat 请求体：model→chatModelId 映射，thinking→t1，search→supportFunctions |
| 4 | POST `/api/chat/{conversationId}`（Content-Type: text/plain;charset=UTF-8） |
| 5 | 解析 SSE：text→delta.content，deepSearch→delta.reasoning_content，[DONE]→结束 |

**SSE 事件映射**：

| 元宝事件 | → ChatDelta |
|---------|-------------|
| `{"type":"text","msg":"xxx"}` | `{ content: "xxx" }` |
| `{"type":"deepSearch","contents":[{"msg":"xxx"}]}` | `{ reasoning_content: "xxx" }` |
| `{"type":"meta","stopReason":"stop"}` | `{ finish_reason: "stop" }` |
| `[DONE]` | 流结束 |

**凭据预检**：GET `/api/getuserinfo`，检查 `status === 2`。

### Kimi Adapter

| 步骤 | 操作 |
|------|------|
| 1 | 构建请求头：Bearer access_token + x-traffic-id + x-msh-* 等 |
| 2 | 构建 Connect 帧请求体：scenario + tools + message + options |
| 3 | POST `/apiv2/kimi.gateway.chat.v1.ChatService/Chat`（Content-Type: application/connect+json） |
| 4 | 解析 Connect 二进制帧流：5字节头 + JSON body |
| 5 | 提取 chat.id → 通过 ChatDelta.platformConvId 传出 |
| 6 | yield ChatDelta 直到 EOS 帧（flags & 0x02） |

**Connect 帧格式**：
```
+--------+-------------------+-----------+
| 1 byte |     4 bytes       |  N bytes  |
| flags  | body length (BE)  | JSON body |
+--------+-------------------+-----------+
flags: 0x00=普通帧, 0x02=流结束帧(EOS)
```

**帧解析映射**：

| 帧内容 | → ChatDelta |
|--------|-------------|
| `op=append, mask=block.text.content` | `{ content: block.text.content }` |
| `op=set, mask=block.text` | `{ content: block.text.content }` |
| `op=append, mask=block.think.content` | `{ reasoning_content: block.think.content }` |
| `op=set, mask=block.think` | `{ reasoning_content: block.think.content }` |
| `message.status=COMPLETED` | `{ finish_reason: "stop" }` |
| `done` + EOS | 流结束 |
| `heartbeat` | 忽略 |
| `error` | 流级错误处理（见下方） |

**凭据预检**：解析 JWT payload，检查 `exp` 是否过期。

## 非功能性设计

### 凭据可用性预检

在 `Adapter.chat()` 之前调用 `validateCredentials()`，避免创建平台会话后才发现凭据失效。预检失败直接返回 HTTP 401，不创建会话。

### 流级错误处理

平台在流式传输中途返回错误时，在 OpenAI SSE 流内传递给客户端：

```
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","model":"kimi-k2","choices":[{"index":0,"delta":{"content":"\n\n[Error] PERMISSION_DENIED: Token expired"},"finish_reason":"stop"}]}
data: [DONE]
```

| 场景 | 处理方式 |
|------|---------|
| Kimi 帧含 `error` 字段 | 将 error.code + details 拼入 delta.content，finish_reason=stop |
| 元宝 SSE 中途异常断开 | 用 "连接中断" 拼入 delta.content，finish_reason=stop |
| 平台 HTTP 非 200（请求阶段） | 直接返回 HTTP 错误（非流式） |
| 流中途网络超时/断开 | catch 异常，写入错误 delta，正常结束流 |

**Adapter 约定**：chat() 的 AsyncGenerator 内部 catch 所有异常，yield 错误 delta 后 return，不向上抛出。

### 会话写入策略

等平台返回会话 ID 后再写入 conversations 表：

```
1. 调用 Adapter.chat() → 获取 AsyncGenerator
2. 从首帧 ChatDelta.platformConvId 提取平台会话 ID
3. 生成 openai_conv_id（UUID）
4. 写入 conversations 表（绑定 credential_id）
5. 通过 x-conversation-id 响应头返回
```

DB 写入失败不影响流式响应。日志记录错误，后续请求该 conversation-id 会 404，客户端需新建会话。

### 超时配置

| 配置项 | 值 | 说明 |
|--------|-----|------|
| Next.js API Route `maxDuration` | `300`（5 分钟） | 在 route.ts 中 export，覆盖默认 60s |
| 平台请求 fetch timeout | `180000`（3 分钟） | Adapter 内部 fetch 的 AbortSignal.timeout |
| 逐帧读取 timeout | `30000`（30 秒） | 单次 reader.read() 的超时 |

## 是否有原型设计

否（纯后端 API 项目，无 UI 页面）

## 实施步骤

1. **框架层搭建**：创建 types.ts（类型定义 + MODEL_MAP）、sse-writer.ts（OpenAI SSE 格式化）、credential-store.ts（DB 凭据读取 + 轮询选择）、base.ts（ChatAdapter 接口） → `src/lib/ai/`
2. **数据库迁移**：schema.ts 添加 credentials + conversations 表，执行 db upgrade，配置 RLS → `src/storage/database/shared/schema.ts`
3. **凭据管理 API**：CRUD + 测试接口，凭据脱敏返回 → `src/app/api/credentials/route.ts`、`src/app/api/credentials/[id]/route.ts`
4. **元宝 Adapter 实现**：创建会话 + Cookie 鉴权 + SSE 请求构建 + SSE 解析 → ChatDelta → `src/lib/ai/adapters/yuanbao.ts`
5. **Kimi Adapter 实现**：Connect 帧编码/解码 + Bearer 鉴权 + 帧流解析 → ChatDelta → `src/lib/ai/adapters/kimi.ts`
6. **API 路由实现**：GET /v1/models + POST /v1/chat/completions（路由 + 多账号凭据选择 + Stateful 会话管理 + 流式输出） → `src/app/v1/models/route.ts`、`src/app/v1/chat/completions/route.ts`
7. **接口测试**：静态检查 + 凭据管理 API 测试 + 通过凭据 API 注入测试账号 + curl 冒烟测试两个 provider 的完整链路
8. **AGENTS.md 更新**：更新项目文档反映新增的 AI Gateway 模块 → `AGENTS.md`

## 风险评估

| # | 风险 | 严重度 | 缓解措施 |
|---|------|--------|---------|
| 1 | 逆向 API 不稳定，平台随时改接口/加验证 | 高 | Adapter 隔离使修复范围可控，只需改单个 Adapter 文件 |
| 2 | Kimi 帧解析边界情况（1000+ 帧、跨 chunk、EOS 误判） | 高 | 充分的帧解析缓冲区逻辑 + 测试用例覆盖 |
| 3 | Token/Cookie 过期 | 中 | 有预检，过期返回明确 401。Phase 2 加自动刷新 |
| 4 | 并发凭据冲突（多请求共用同一账号） | 中 | MVP 单凭据无此问题。Phase 2 多凭据轮询 + 限流 |
| 5 | 流中途断开无恢复 | 中 | 流级错误处理，客户端可感知并重试 |
| 6 | 长耗时请求超时（Kimi 深度思考 120s+） | 低 | maxDuration=300s + fetch timeout=180s |
| 7 | conversations 表无清理机制 | 低 | 短期无影响，Phase 2 加 TTL 清理 |

## 扩展路线图

| 阶段 | 内容 | 对现有代码的改动 |
|------|------|-----------------|
| Phase 2 | Kimi Token 自动刷新 + 凭据健康检查 + 会话清理 + 同 provider 凭据降级切换 | credential-store.ts 增强，Adapter 无感 |
| Phase 3 | 官方 API（openai-compat Adapter） | 新增 1 个文件 + MODEL_MAP 加配置项 |
| Phase 4 | 图片生成（ImageAdapter + /v1/images/generations） | 新增 Adapter 家族 + 新接口路径 |
| Phase 5 | 视频生成（VideoAdapter + /v1/videos/generations） | 新增 Adapter 家族 + 新接口路径 + 异步任务 |

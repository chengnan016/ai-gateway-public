# AI Gateway API 接口文档

> 统一 AI 代理网关，对外暴露 OpenAI 兼容 API，对内适配 Kimi K2 + 元宝 Hy3

Base URL: `http://<host>:5000`

---

## 目录

- [OpenAI 兼容接口](#openai-兼容接口)
  - [模型列表](#模型列表)
  - [聊天补全](#聊天补全)
  - [文件上传](#文件上传)
  - [文件列表](#文件列表)
  - [获取文件信息](#获取文件信息)
  - [删除文件](#删除文件)
  - [支持的模型](#支持的模型)
  - [多轮对话](#多轮对话)
  - [带文件对话](#带文件对话)
  - [SSE 流式格式](#sse-流式格式)
  - [错误码](#错误码)
- [凭据管理接口](#凭据管理接口)
  - [列出凭据](#列出凭据)
  - [添加凭据](#添加凭据)
  - [更新凭据](#更新凭据)
  - [删除凭据](#删除凭据)
  - [测试凭据](#测试凭据)
- [鉴权说明](#鉴权说明)

---

## OpenAI 兼容接口

### 模型列表

```
GET /v1/models
```

返回所有可用模型列表。

**响应示例**

```json
{
  "object": "list",
  "data": [
    {
      "id": "kimi-k2",
      "object": "model",
      "created": 1746576000,
      "owned_by": "kimi"
    },
    {
      "id": "yuanbao-hy3",
      "object": "model",
      "created": 1746576000,
      "owned_by": "yuanbao"
    }
  ]
}
```

---

### 聊天补全

```
POST /v1/chat/completions
```

**与 OpenAI 的差异**

| 特性 | OpenAI | 本网关 |
|------|--------|--------|
| 非流式模式 | 支持 | **不支持**，仅 `stream=true` |
| 多轮对话 | 通过 messages 数组传递完整上下文 | 通过 `x-conversation-id` 头维护平台会话 |
| thinking 模式 | 不支持 | 通过 model 名称或 `thinking` 字段启用 |
| 联网搜索 | 不支持 | 通过 model 名称或 `search` 字段启用 |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| model | string | 是 | 模型 ID，见[支持的模型](#支持的模型) |
| messages | array | 是 | 消息数组，仅取最后一条 `role=user` 的消息 |
| stream | boolean | 否 | 默认 `true`，仅支持 `true` |
| thinking | boolean | 否 | 启用思考模式，不传则按 model 默认值 |
| search | boolean | 否 | 启用联网搜索，不传则按 model 默认值 |
| file_ids | string[] | 否 | 文件 ID 列表，通过 `/v1/files` 上传获取 |

**请求头**

| Header | 说明 |
|--------|------|
| `x-conversation-id` | 继续对话时传入，值为上次响应返回的 `x-conversation-id` |
| `x-credential-id` | 指定使用的凭据 ID（可选，不传则自动轮询选择） |

**请求示例 — 新建对话**

```bash
curl -X POST http://localhost:5000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "kimi-k2",
    "messages": [{"role": "user", "content": "你好"}],
    "stream": true
  }'
```

**请求示例 — 继续对话**

```bash
curl -X POST http://localhost:5000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-conversation-id: conv_a1b2c3d4e5f67890" \
  -d '{
    "model": "kimi-k2",
    "messages": [{"role": "user", "content": "我叫什么名字？"}],
    "stream": true
  }'
```

**请求示例 — 思考模式**

```bash
# 方式一：使用 thinking 模型
curl -X POST http://localhost:5000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "kimi-k2-thinking",
    "messages": [{"role": "user", "content": "解释相对论"}],
    "stream": true
  }'

# 方式二：显式指定 thinking 参数
curl -X POST http://localhost:5000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "kimi-k2",
    "messages": [{"role": "user", "content": "解释相对论"}],
    "thinking": true,
    "stream": true
  }'
```

**响应头**

| Header | 说明 |
|--------|------|
| `x-conversation-id` | 会话 ID，用于后续继续对话 |
| `Content-Type` | `text/event-stream` |

---

### 文件上传

```
POST /v1/files
```

上传文件用于后续对话引用。文件暂存 S3，对话时自动上传到目标平台。

**请求格式**：`multipart/form-data`

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| file | File | 是 | 文件，最大 20MB |
| purpose | string | 否 | 用途，默认 `assistants` |

**请求示例**

```bash
curl -X POST http://localhost:5000/v1/files \
  -F "file=@/path/to/document.pdf" \
  -F "purpose=assistants"
```

**响应示例**

```json
{
  "id": "file-61557f73a1ba4aeb9dde7335",
  "object": "file",
  "bytes": 1024,
  "created_at": 1778163554,
  "filename": "document.pdf",
  "purpose": "assistants",
  "status": "uploaded"
}
```

---

### 文件列表

```
GET /v1/files
```

列出所有已上传文件。

**响应示例**

```json
{
  "object": "list",
  "data": [
    {
      "id": "file-61557f73a1ba4aeb9dde7335",
      "object": "file",
      "bytes": 1024,
      "created_at": 1778163554,
      "filename": "document.pdf",
      "purpose": "assistants",
      "status": "uploaded"
    }
  ]
}
```

---

### 获取文件信息

```
GET /v1/files/:file_id
```

获取单个文件信息。

**响应示例**

```json
{
  "id": "file-61557f73a1ba4aeb9dde7335",
  "object": "file",
  "bytes": 1024,
  "created_at": 1778163554,
  "filename": "document.pdf",
  "purpose": "assistants",
  "status": "uploaded"
}
```

---

### 删除文件

```
DELETE /v1/files/:file_id
```

删除文件（S3 + 数据库记录）。

**响应示例**

```json
{
  "id": "file-61557f73a1ba4aeb9dde7335",
  "object": "file",
  "deleted": true
}
```

---

### 支持的模型

| 模型 ID | 平台 | 思考模式 | 联网搜索 | 说明 |
|---------|------|---------|---------|------|
| `kimi-k2` | Kimi | - | - | 基础对话 |
| `kimi-k2-thinking` | Kimi | ✅ | - | 深度思考 |
| `kimi-k2-search` | Kimi | - | ✅ | 联网搜索 |
| `kimi-k2-thinking-search` | Kimi | ✅ | ✅ | 深度思考 + 联网搜索 |
| `yuanbao-hy3` | 元宝 | - | - | 基础对话 |
| `yuanbao-t1` | 元宝 | ✅ | - | 深度思考 |
| `yuanbao-t1-search` | 元宝 | ✅ | ✅ | 深度思考 + 联网搜索 |

> `thinking` 和 `search` 也可以通过请求体字段显式启用/禁用，优先级高于 model 默认值。

---

### 多轮对话

本网关采用 **Stateful 模式**，通过 `x-conversation-id` 维护平台会话：

```
1. 新建对话 → 不传 x-conversation-id → 响应头返回 x-conversation-id
2. 继续对话 → 传入 x-conversation-id → 使用绑定凭据继续同一平台会话
```

**注意事项**

- 继续对话时 `model` 必须与创建时一致，否则返回 400
- 继续对话时使用创建对话时绑定的凭据，不支持切换凭据
- 如果绑定凭据被禁用或删除，继续对话将返回 401
- `messages` 数组仅取最后一条 `role=user` 的消息，完整上下文由平台维护

---

### 带文件对话

通过 `file_ids` 参数引用已上传文件，AI 可读取文件内容并回答相关问题。

**工作原理**

```
1. 用户上传文件 → POST /v1/files → 获得 file_id
2. 对话时传入 file_ids → Gateway 从 S3 取文件 → 上传到目标平台 → 带文件引用发对话
3. 同一文件 + 同一凭据自动缓存平台引用，不重复上传
```

**请求示例**

```bash
# 1. 上传文件
FILE_ID=$(curl -s -X POST http://localhost:5000/v1/files \
  -F "file=@report.txt" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# 2. 带文件对话
curl -N -X POST http://localhost:5000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d "{
    \"model\": \"kimi-k2\",
    \"messages\": [{\"role\": \"user\", \"content\": \"请总结这个文件的内容\"}],
    \"stream\": true,
    \"file_ids\": [\"$FILE_ID\"]
  }"
```

**注意事项**

- 文件上传到平台发生在对话时，与对话使用同一凭据（确保凭据一致性）
- 首次带文件的对话会额外消耗 2-10 秒（上传文件 + 等待平台解析），后续缓存命中后无此延迟
- 继续对话时无需再传 `file_ids`，平台已关联文件
- 文件大小限制 20MB
- 支持常见文件格式：txt、pdf、doc/docx、csv、代码文件等（具体支持取决于目标平台）

---

### SSE 流式格式

响应为标准 SSE（Server-Sent Events），兼容 OpenAI 格式：

**普通对话**

```
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2","choices":[{"index":0,"delta":{"content":"你"},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2","choices":[{"index":0,"delta":{"content":"好"},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2","choices":[{"index":0,"delta":{"finish_reason":"stop"}}]}

data: [DONE]
```

**思考模式**

思考内容通过 `reasoning_content` 字段输出（在 `content` 之前）：

```
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2-thinking","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2-thinking","choices":[{"index":0,"delta":{"reasoning_content":"让我思考一下..."},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2-thinking","choices":[{"index":0,"delta":{"content":"1+1=2"},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2-thinking","choices":[{"index":0,"delta":{"finish_reason":"stop"}}]}

data: [DONE]
```

**流中错误**

如果对话过程中发生错误，会通过 SSE 错误事件发送：

```
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2","choices":[{"index":0,"delta":{"content":"服务暂时过载，请稍后重试"},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1746576000,"model":"kimi-k2","choices":[{"index":0,"delta":{"finish_reason":"stop"}}]}

data: [DONE]
```

---

### 错误码

| HTTP 状态码 | code | 说明 |
|-------------|------|------|
| 400 | `invalid_request_error` | 请求参数错误（stream=false、空 messages、model 不匹配等） |
| 400 | `invalid_request_error` | 文件不存在、文件格式不支持、文件过大 |
| 401 | `authentication_error` | 无可用凭据、凭据被禁用、凭据不存在 |
| 404 | `model_not_found` | 模型不存在 |
| 404 | `conversation_not_found` | 会话 ID 对应的会话不存在 |
| 429 | `rate_limit_error` | 请求频率超限（默认 60s/30次 per IP+model） |
| 500 | `internal_error` | 服务内部错误 |

**错误响应格式**

```json
{
  "error": {
    "message": "Model 'invalid' not found",
    "type": "model_not_found",
    "code": "model_not_found"
  }
}
```

---

## 凭据管理接口

### 列出凭据

```
GET /api/credentials
```

返回所有凭据列表（credentials 值已脱敏）。

**响应示例**

```json
{
  "data": [
    {
      "id": 3,
      "provider": "kimi",
      "platform_user_id": "cogd...ar9g",
      "label": "乓乒乓兵乒乓乓乒乓乒乒乓",
      "credentials": {
        "access_token": "eyJh...ZdOA",
        "refresh_token": "eyJh...rGSw",
        "traffic_id": "cogd...ar9g"
      },
      "is_active": true,
      "last_used_at": "2026-05-07T18:13:40.058Z",
      "created_at": "2026-05-07T17:47:15.745Z",
      "updated_at": "2026-05-07T17:47:15.745Z"
    }
  ]
}
```

---

### 添加凭据

```
POST /api/credentials
```

添加平台凭据。**会自动调用平台接口验证凭据有效性**，无效则拒绝。同一平台用户 ID 的凭据会自动更新（upsert）。

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| provider | string | 是 | 平台标识：`kimi` 或 `yuanbao` |
| credentials | object | 是 | 平台凭据，见下方各平台字段 |
| label | string | 否 | 标签，不传则使用平台昵称 |

**Kimi 凭据字段**

| 字段 | 必填 | 说明 |
|------|------|------|
| access_token | 是 | Kimi Access Token（JWT） |
| refresh_token | 是 | Kimi Refresh Token（JWT） |
| traffic_id | 否 | 用户 ID，不传则自动从平台接口获取 |

**元宝凭据字段**

| 字段 | 必填 | 说明 |
|------|------|------|
| hy_token | 是 | 元宝加密 Token |
| hy_user | 是 | 元宝用户 ID |
| hy_source | 否 | 来源标识，默认 `web` |

**请求示例**

```bash
# 添加 Kimi 凭据
curl -X POST http://localhost:5000/api/credentials \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "kimi",
    "credentials": {
      "access_token": "eyJhbGci...",
      "refresh_token": "eyJhbGci..."
    }
  }'

# 添加元宝凭据
curl -X POST http://localhost:5000/api/credentials \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "yuanbao",
    "credentials": {
      "hy_token": "8tE8bq6I...",
      "hy_user": "d8361907dc4a490e854219a163159242"
    }
  }'
```

**响应示例 — 新建**

```json
{
  "data": {
    "id": 5,
    "provider": "kimi",
    "platform_user_id": "cogdan1kqq4ttrjnar9g",
    "label": "乓乒乓兵乒乓乓乒乓乒乒乓",
    "credentials": { "access_token": "eyJh...ZdOA", "..." : "..." },
    "is_active": true
  },
  "action": "created"
}
```

**响应示例 — 更新（同平台用户已存在）**

```json
{
  "data": {
    "id": 3,
    "provider": "kimi",
    "platform_user_id": "cogdan1kqq4ttrjnar9g",
    "label": "乓乒乓兵乒乓乓乒乓乒乒乓",
    "credentials": { "access_token": "eyJh...ZdOA", "..." : "..." },
    "is_active": true
  },
  "action": "updated"
}
```

**错误响应**

| HTTP 状态码 | 说明 |
|-------------|------|
| 400 | 缺少必填字段、provider 无效 |
| 401 | 凭据验证失败（过期/无效） |

---

### 更新凭据

```
PUT /api/credentials/:id
```

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| label | string | 否 | 标签 |
| credentials | object | 否 | 完整凭据对象（整体替换） |
| is_active | boolean | 否 | 是否启用 |

**请求示例**

```bash
curl -X PUT http://localhost:5000/api/credentials/3 \
  -H "Content-Type: application/json" \
  -d '{"is_active": true, "label": "新标签"}'
```

---

### 删除凭据

```
DELETE /api/credentials/:id
```

软删除，将 `is_active` 设为 `false`。已绑定此凭据的对话将无法继续。

**响应示例**

```json
{ "ok": true }
```

---

### 测试凭据

```
GET /api/credentials/:id/test
```

调用平台接口验证凭据是否仍然有效，并返回用户信息。

**响应示例 — 有效**

```json
{
  "valid": true,
  "platform_user_id": "cogdan1kqq4ttrjnar9g",
  "nickname": "乓乒乓兵乒乓乓乒乓乒乒乓"
}
```

**响应示例 — 无效**

```json
{
  "valid": false,
  "reason": "获取 Kimi 用户信息失败: HTTP 401"
}
```

**响应示例 — 已禁用**

```json
{
  "valid": false,
  "reason": "Credential is inactive"
}
```

---

## 鉴权说明

### 聊天接口

`/v1/chat/completions` 和 `/v1/models` **无需鉴权**，可直接调用。

### 凭据管理接口

凭据管理接口（`/api/credentials/*`）需要通过 `ADMIN_TOKEN` 鉴权：

```bash
curl -H "Authorization: Bearer YOUR_ADMIN_TOKEN" http://localhost:5000/api/credentials
```

**开发环境**：如果未配置 `ADMIN_TOKEN` 环境变量，所有请求直接放行。

**生产环境**：必须配置 `ADMIN_TOKEN` 环境变量，未携带正确 Token 的请求返回 401。

---

## 快速上手

```bash
# 1. 添加凭据
curl -X POST http://localhost:5000/api/credentials \
  -H "Content-Type: application/json" \
  -d '{"provider":"kimi","credentials":{"access_token":"xxx","refresh_token":"xxx"}}'

# 2. 查看可用模型
curl http://localhost:5000/v1/models

# 3. 开始对话
curl -N http://localhost:5000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"kimi-k2","messages":[{"role":"user","content":"你好"}],"stream":true}'

# 4. 继续对话（使用响应头中的 x-conversation-id）
curl -N http://localhost:5000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-conversation-id: conv_xxxx" \
  -d '{"model":"kimi-k2","messages":[{"role":"user","content":"继续"}],"stream":true}'

# 5. 带文件对话
curl -X POST http://localhost:5000/v1/files -F "file=@report.txt"
# 获得 file_id 后：
curl -N http://localhost:5000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"kimi-k2","messages":[{"role":"user","content":"总结文件内容"}],"stream":true,"file_ids":["file-xxx"]}'
```

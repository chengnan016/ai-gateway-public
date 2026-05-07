# Kimi Web 逆向接口文档（实测版）

> 本文档基于 2026-05 实际接口测试整理，覆盖 Kimi K2 模型（`SCENARIO_K2D5`）。
> 用途：供 AI 调试与逆向开发参考。

---

## 1. 基础信息

- **Base URL**: `https://www.kimi.com`
- **文件 API Base**: `https://www.kimi.com/apiv2-files`
- **鉴权方式**: Bearer Token（`Authorization: Bearer {access_token}`）
- **传输协议**: Connect Streaming（`application/connect+json`）— 自定义二进制帧格式
- **Token 来源**: 浏览器登录后从 Cookie / LocalStorage 中提取 `access_token` + `refresh_token`
- **Token 有效期**: access_token 约 30 天，refresh_token 约 90 天

### 1.1 必需请求头

```
Authorization: Bearer {access_token}
Content-Type: application/connect+json         # Chat/流式接口
Content-Type: application/json                  # 查询类接口（ListChats/ListMessages）
Content-Type: multipart/form-data               # 文件上传（由浏览器自动设置 boundary）
Connect-Protocol-Version: 1                     # Connect 协议版本
x-msh-platform: web
x-msh-session-id: {session_id}                  # 可空
x-msh-device-id: {device_id}                    # 可空
x-msh-version: 1.0.0
x-language: zh-CN
r-timezone: Asia/Shanghai
x-traffic-id: {JWT sub 字段}                    # 从 access_token 的 JWT payload 中提取
User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36
Referer: https://www.kimi.com/
```

### 1.2 JWT Token 结构

access_token 为标准 JWT，payload 关键字段：

| 字段 | 说明 | 示例 |
|------|------|------|
| `sub` | 用户唯一 ID（即 `kimi_user_id`） | `cogdan1kqq4ttrjnar9g` |
| `exp` | 过期时间戳（秒） | `1780508812` |
| `space_id` | 空间 ID | `cogdan1kqq4ttrjnar70` |
| `abstract_user_id` | 抽象用户 ID | `cogdan1kqq4ttrjnar6g` |
| `app_id` | 固定 `kimi` | - |
| `membership.level` | 会员等级 | `10` |

---

## 2. Token 管理

### 2.1 刷新 Token

```
GET /api/auth/token/refresh
Authorization: Bearer {refresh_token}
x-msh-platform: web
x-msh-version: 1.0.0

Response:
{
  "access_token": "eyJhbGciOiJIUzUxMiIs...",
  "refresh_token": "eyJhbGciOiJIUzUxMiIs..."
}
```

**关键说明：**
| 项目 | 说明 |
|------|------|
| 认证 | 用 **refresh_token** 作为 Bearer，而非 access_token |
| 响应位置 | 在**顶层**，不在 `data` 字段里 |
| 刷新周期 | access_token 有效期约 30 天，建议提前 1 小时自动刷新 |
| refresh_token | 响应中会返回新的 refresh_token，需替换旧值 |

### 2.2 获取用户信息

```
GET https://kimi.moonshot.cn/api/user
Authorization: Bearer {access_token}
x-msh-platform: web

Response:
{
  "id": "cogdan1kqq4ttrjnar9g",
  "name": "用户昵称",
  ...
}
```

**注意**：此接口域名是 `kimi.moonshot.cn`，不是 `www.kimi.com`。

---

## 3. Connect 协议

Kimi 的 Chat 接口使用 **Connect Streaming 协议**（非标准 SSE），采用自定义二进制帧格式。

### 3.1 帧格式

```
+--------+-------------------+-----------+
| 1 byte |     4 bytes       |  N bytes  |
| flags  | body length (BE)  | JSON body |
+--------+-------------------+-----------+
```

| 字段 | 大小 | 说明 |
|------|------|------|
| `flags` | 1 字节 | `0x00` = 普通帧，`0x02` = 流结束帧（EOS） |
| `body length` | 4 字节 | JSON body 的字节长度，**大端序** |
| `body` | N 字节 | UTF-8 编码的 JSON |

**构建帧示例**（等价 Python `struct.pack('>BI', 0, len(json_bytes))`）：
```javascript
const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
const header = new Uint8Array(5);
header[0] = 0x00;  // flags: 无压缩
header[1] = (len >>> 24) & 0xff;
header[2] = (len >>> 16) & 0xff;
header[3] = (len >>> 8) & 0xff;
header[4] = len & 0xff;
const frame = new Uint8Array(5 + jsonBytes.length);
frame.set(header, 0);
frame.set(jsonBytes, 5);
```

### 3.2 帧解析规则

响应可能包含**多个帧**，需循环解析直到缓冲区不足 5 字节：

```
offset = 0
while offset + 5 <= data.length:
    flags = data[offset]
    bodyLen = bigEndianRead(data[offset+1 : offset+5])
    if offset + 5 + bodyLen > data.length: break  // 不完整帧，等待更多数据
    body = data[offset+5 : offset+5+bodyLen]
    parsed = JSON.parse(body)
    parsed._eos = (flags & 0x02) !== 0  // end-of-stream
    offset += 5 + bodyLen
```

---

## 4. 聊天核心接口

### 4.1 发送对话（Connect 帧）

```
POST /apiv2/kimi.gateway.chat.v1.ChatService/Chat
Content-Type: application/connect+json
Body: Connect 帧（见 3.1）
```

**新建对话 payload：**
```json
{
  "scenario": "SCENARIO_K2D5",
  "tools": [{"type": "TOOL_TYPE_SEARCH", "search": {}}],
  "message": {
    "role": "user",
    "blocks": [{"message_id": "", "text": {"content": "你好"}}],
    "scenario": "SCENARIO_K2D5"
  },
  "options": {"thinking": true}
}
```

**继续对话 payload：**
```json
{
  "scenario": "SCENARIO_K2D5",
  "chat_id": "19df4a85-d232-8baf-8000-09b012f05a39",
  "tools": [{"type": "TOOL_TYPE_SEARCH", "search": {}}],
  "message": {
    "role": "user",
    "blocks": [{"message_id": "", "text": {"content": "继续"}}],
    "scenario": "SCENARIO_K2D5"
  },
  "options": {"thinking": true}
}
```

**关键字段说明：**
| 字段 | 类型 | 说明 |
|------|------|------|
| `scenario` | string | 固定 `"SCENARIO_K2D5"`，K2 模型标识 |
| `chat_id` | string | 空 = 新建对话，有值 = 继续对话 |
| `tools` | array | `[{"type":"TOOL_TYPE_SEARCH","search":{}}]` 启用联网搜索，空数组 `[]` 禁用 |
| `message.blocks` | array | 消息块数组，可含 text 和 file 类型 |
| `options.thinking` | boolean | `true` = 启用深度思考，`false` = 普通对话 |
| `message.parent_id` | string | （可选）上一条 assistant 消息 ID |

**带文件引用的 blocks：**
```json
"blocks": [
  {"message_id": "", "text": {"content": "文件里写了什么？"}},
  {"message_id": "", "file": {"id": "file_id_xxx"}}
]
```

### 4.2 帧内容提取规则

| op | mask | 提取位置 | 说明 |
|----|------|----------|------|
| `set` | `block.text` | `block.text.content` | 首次设置完整文本块 |
| `append` | `block.text.content` | `block.text.content` | 追加文本内容（逐字/词） |
| `set` | `block.think` | `block.think.content` | 首次设置思考块 |
| `append` | `block.think.content` | `block.think.content` | 追加思考内容 |
| `set` | `undefined` + `block.text` | `block.text.content` | 备用：无 mask 时有 text |
| `set` | `undefined` + `block.think` | `block.think.content` | 备用：无 mask 时有 think |
| — | — | `chat.id` | 帧中包含 `chat` 对象时提取 |
| — | — | `message.id` / `role` / `status` | 帧中包含 `message` 对象时提取 |

**帧分类速查表：**

| 类型 | 判定条件 | content 取值 |
|------|----------|-------------|
| `heartbeat` | 帧含 `heartbeat` 字段 | — |
| `done` | 帧含 `done` 字段 | — |
| `text` | `op=append` + `mask=block.text.content` 或 `op=set` + `mask=block.text` | `block.text.content` |
| `thinking` | `op=append` + `mask=block.think.content` 或 `op=set` + `mask=block.think` | `block.think.content` |
| `status` | 帧含 `message` 或 `chat` 对象 | 整个 `message` / `chat` 对象 |

### 4.3 流式响应帧顺序（完整对话）

```
1. {chat: {id: "19df..."}}                              ← 新建对话，分配 chat_id
2. {message: {id: "msg1", role: "user", status: "..."}}  ← 用户消息元信息
3. {message: {id: "msg2", role: "assistant", status: "GENERATING"}} ← AI 开始生成
4. {op: "set", mask: "block.think", block: {think: {content: "让我想想..."}}}  ← 思考开始（thinking=true）
5. {op: "append", mask: "block.think.content", block: {think: {content: "..."}}}  ← 思考追加
6. {op: "set", mask: "block.text", block: {text: {content: "你好"}}}  ← 正文开始
7. {op: "append", mask: "block.text.content", ...}      ← 正文逐字追加
8. {heartbeat: {}}                                       ← 心跳帧
9. {message: {id: "msg2", role: "assistant", status: "COMPLETED"}}  ← 生成完成
10. {done: {}}                                           ← 流结束标记（flags 含 0x02）
```

**实测帧数范围：**

| 场景 | 帧数 | 说明 |
|------|------|------|
| 普通对话 | ~10-15 帧 | set + 少量 append + heartbeat + done |
| 继续对话 | ~100-120 帧 | 历史上下文导致 append 帧增多 |
| 深度思考 + 联网搜索 | **1000+ 帧** | 思考过程 + 搜索结果 + 正文逐字输出 |

**关键实测发现：**
- `chat.id` 会在**多个帧中重复返回**（Frame 1/2/7 等均可能携带），不应假设只出现一次
- `done` 帧可能多次出现，且部分 `done` 帧的 `flags` 不含 `0x02`（`EOS=false`），真正的流结束以最后一个含 `0x02` 的帧为准
- 心跳帧 `{heartbeat: {}}` 穿插在流中，可忽略

### 4.4 Connect 协议错误帧

即使 HTTP 返回 200，body 中可能包含错误帧：

```json
{
  "error": {
    "code": "PERMISSION_DENIED",
    "details": [{"debug": {"reason": "Token expired"}}]
  }
}
```

需在解析帧后检查 `error` 字段。

---

## 5. 功能模式配置

### Mode 1: 普通对话
```json
{
  "scenario": "SCENARIO_K2D5",
  "tools": [],
  "message": { "role": "user", "blocks": [{"message_id": "", "text": {"content": "你好"}}], "scenario": "SCENARIO_K2D5" },
  "options": { "thinking": false }
}
```

### Mode 2: 深度思考
```json
{
  "scenario": "SCENARIO_K2D5",
  "tools": [],
  "message": { "role": "user", "blocks": [{"message_id": "", "text": {"content": "分析一下"}}], "scenario": "SCENARIO_K2D5" },
  "options": { "thinking": true }
}
```

流式中会先返回 `block.think` 帧序列（思考过程），再返回 `block.text` 帧序列（正式回复）。

**实测数据（深度思考 + 联网搜索）：**
- 总耗时约 **120 秒**（随问题复杂度波动）
- 总帧数 **1000+**（思考过程约几十帧，正文逐字输出占绝大多数）
- `block.think` 帧结束后，中间可能穿插搜索相关的 `message.status` 帧，然后才进入 `block.text` 帧序列

### Mode 3: 联网搜索 + 深度思考
```json
{
  "scenario": "SCENARIO_K2D5",
  "tools": [{"type": "TOOL_TYPE_SEARCH", "search": {}}],
  "message": { "role": "user", "blocks": [{"message_id": "", "text": {"content": "最新新闻"}}], "scenario": "SCENARIO_K2D5" },
  "options": { "thinking": true }
}
```

### Mode 4: 带文件对话
```json
{
  "scenario": "SCENARIO_K2D5",
  "tools": [],
  "message": {
    "role": "user",
    "blocks": [
      {"message_id": "", "text": {"content": "文件里写了什么？"}},
      {"message_id": "", "file": {"id": "file_id_xxx"}}
    ],
    "scenario": "SCENARIO_K2D5"
  },
  "options": { "thinking": true }
}
```

---

## 6. 查询接口（Connect JSON）

### 6.1 对话列表

```
POST /apiv2/kimi.chat.v1.ChatService/ListChats
Content-Type: application/json

Request:
{
  "project_id": "",
  "page_size": 20,
  "query": ""
}

Response:
{
  "chats": [
    {
      "id": "19df4a85-d232-8baf-8000-09b012f05a39",
      "name": "对话标题",
      "create_time": "2026-05-05T06:55:00Z"
    }
  ]
}
```

**注意：**
- 使用 `application/json` 而非 `application/connect+json`
- 不需要 `Connect-Protocol-Version` 头
- `query` 非空时搜索对话标题

### 6.2 消息列表

```
POST /apiv2/kimi.gateway.chat.v1.ChatService/ListMessages
Content-Type: application/json

Request:
{
  "chat_id": "19df4a85-d232-8baf-8000-09b012f05a39",
  "page_size": 100
}

Response:
{
  "messages": [
    {
      "id": "msg_xxx",
      "role": "user",
      "status": "MESSAGE_STATUS_COMPLETED",
      "blocks": [
        {"text": {"content": "用户消息内容"}},
        {"file": {"name": "doc.pdf", "id": "file_id_xxx"}}
      ]
    },
    {
      "id": "msg_yyy",
      "role": "assistant",
      "status": "MESSAGE_STATUS_COMPLETED",
      "blocks": [
        {"think": {"content": "思考过程..."}},
        {"text": {"content": "AI回复内容"}}
      ]
    }
  ]
}
```

**关键字段说明：**
| 字段 | 说明 |
|------|------|
| `role` | `"user"` = 用户消息，`"assistant"` = AI 回复 |
| `status` | `MESSAGE_STATUS_GENERATING` = 生成中，`MESSAGE_STATUS_COMPLETED` = 已完成 |
| `blocks[].text` | 文本内容块 |
| `blocks[].think` | 思考内容块 |
| `blocks[].file` | 文件引用块，含 `name`（文件名）、`id`（文件 ID）、`url`（下载地址） |

---

## 7. 文件上传

### 7.1 上传文件

```
POST /apiv2-files/file/upload
Content-Type: multipart/form-data  （由浏览器自动设置 boundary）
Authorization: Bearer {access_token}
Origin: https://www.kimi.com

FormData:
  file: <二进制文件数据>    # 字段名 "file"，含 filename 和 content-type
  type: "file"               # 固定值
```

**注意：**
- 必须删除 `content-type` 请求头，让浏览器自动设置 `multipart/form-data; boundary=...`
- 必须添加 `Origin: https://www.kimi.com`
- 其他 `x-msh-*` 头照常携带

**Response：**
```json
{
  "file": {
    "id": "19dfd2db-11c2-8c56-8000-0000518b0965",
    "meta": {
      "name": "document.pdf",
      "contentType": "application/pdf",
      "sizeBytes": "12345",
      "checksum": "sha256...",
      "ext": "pdf",
      "createTime": "2026-05-06T12:05:23.303654052Z",
      "type": "FILE_TYPE_DOCUMENT"
    },
    "blob": {
      "signUrl": "https://www.kimi.com/apiv2-files/sign-obj/...",
      "previewUrl": ""
    }
  }
}
```

图片上传还会额外返回 `parseResult`：
```json
{
  "parseResult": {
    "thumbnail": {
      "thumbnailUrl": "https://www.kimi.com/apiv2-files/sign-obj/...",
      "previewUrl": "https://www.kimi.com/apiv2-files/sign-obj/...",
      "mobileThumbnailUrl": "https://www.kimi.com/apiv2-files/sign-obj/..."
    }
  }
}
```

| 字段 | 说明 |
|------|------|
| `file.id` | 文件 ID，用于对话 blocks 中的 `file.id` 引用 |
| `meta.name` | 原始文件名 |
| `meta.contentType` | MIME 类型 |
| `meta.sizeBytes` | 文件大小（字符串格式） |
| `meta.checksum` | SHA256 校验和 |
| `meta.ext` | 文件扩展名 |
| `meta.createTime` | 创建时间（ISO 8601） |
| `meta.type` | `FILE_TYPE_DOCUMENT` / `FILE_TYPE_IMAGE` 等 |
| `blob.signUrl` | 签名下载地址 |
| `blob.previewUrl` | 预览地址（图片类可能为空） |
| `parseResult.thumbnail` | 图片缩略图信息（仅图片类型返回） |

### 7.2 等待文件解析

```
POST /apiv2-files/kimi.gateway.file.v1.FileService/GetFileParseProgress
Content-Type: application/json
Authorization: Bearer {access_token}

Request:
{ "file_ids": ["file_abc123"] }

Response:
{
  "progresses": [
    {
      "fileId": "file_abc123",
      "status": "PROCESS_STATUS_SUCCESS"
    }
  ]
}
```

**轮询逻辑：**
- 请求参数用 **`file_ids`**（数组），不是 `file_id`
- 响应字段是 **`progresses`**（数组），每个元素含 `fileId` 和 `status`
- `status` 可能值：`PROCESS_STATUS_PENDING` / `PROCESS_STATUS_PROCESSING` / `PROCESS_STATUS_SUCCESS` / `PROCESS_STATUS_FAILED`
- 间隔 1~2 秒轮询，通常 1~3 次即可返回 `PROCESS_STATUS_SUCCESS`
- **必须等待 `PROCESS_STATUS_SUCCESS` 后再发起带文件的对话**，否则 Kimi 无法读取文件内容

### 7.3 完整上传流程

```
Step 1: 上传文件
  POST /apiv2-files/file/upload → { file: { id: "file_xxx", meta: {...}, blob: {...} } }

Step 2: 等待文件解析
  轮询 POST /apiv2-files/.../GetFileParseProgress
  Body: { file_ids: ["file_xxx"] }
  Response: { progresses: [{ fileId: "file_xxx", status: "PROCESS_STATUS_SUCCESS" }] }

Step 3: 发起带文件的对话
  POST /apiv2/kimi.gateway.chat.v1.ChatService/Chat
  blocks: [{ text: {...} }, { file: { id: "file_xxx" } }]
```

**⚠️ 重要：上传和对话必须使用同一账号的 access_token！**
文件绑定到上传账号，其他账号无法引用该文件。

---

## 8. 实测踩坑与注意点

### 鉴权相关
1. **Bearer Token 认证**：所有接口统一使用 `Authorization: Bearer {access_token}`，无需 Cookie
2. **Token 刷新用 refresh_token**：`GET /api/auth/token/refresh` 的 Authorization 头传的是 **refresh_token** 而非 access_token
3. **x-traffic-id 必须传**：值从 JWT 的 `sub` 字段提取，服务端可能校验此值与 token 一致性
4. **session_id / device_id 可空**：实测不传也能正常使用，但建议生成随机值保持会话一致性

### Connect 协议相关
5. **flags 必须是单字节整数**：构建帧时 `0x00` 必须是 1 字节无符号整数，不能用布尔值 `false`
6. **流式响应需逐帧解析**：一个 HTTP chunk 可能包含多个帧，也可能一帧跨多个 chunk，需维护缓冲区
7. **EOS 标记**：最后一个帧的 flags 含 `0x02`（end-of-stream），表示流结束。注意：`done` 帧可能多次出现，且部分 `done` 帧不含 `0x02`，以最后一个含 `0x02` 的帧为真正的流结束
8. **200 也可能报错**：Connect 协议错误在帧 body 的 `error` 字段中返回，HTTP 状态码仍为 200
9. **chat.id 重复返回**：新建对话时 `chat.id` 会在多个帧中重复出现（如 Frame 1/2/7），不应假设只出现一次
10. **帧数随场景差异大**：普通对话约 10-15 帧，继续对话约 100-120 帧，深度思考+联网搜索可达 **1000+ 帧**，需做好接收大体积响应的准备

### 文件相关
11. **上传文件必须先等待解析**：不等待 `PROCESS_STATUS_SUCCESS` 就发起对话，Kimi 会返回空内容
12. **文件与账号绑定**：用账号 A 上传的文件，账号 B 无法在对话中引用
13. **multipart 的 type 字段**：FormData 中需额外添加 `type: "file"` 字段（非文件扩展名，是固定值）
14. **Origin 头必须传**：上传接口校验 `Origin: https://www.kimi.com`，缺失可能返回 403
15. **`file_ids` 参数是数组**：`GetFileParseProgress` 请求用 `{ file_ids: ["xxx"] }`，不是 `file_id`
16. **解析状态在 `progresses` 数组中**：响应是 `{ progresses: [{ fileId, status }] }`，不是 `progress.status`
17. **解析完成状态是 `PROCESS_STATUS_SUCCESS`**：不是 `PARSE_STATUS_DONE`

### 查询接口相关
18. **查询用 JSON 而非帧格式**：ListChats / ListMessages 使用 `application/json`，不需要 Connect 帧编码
19. **查询接口不需要 Connect-Protocol-Version**：需删除此头，否则可能返回错误
20. **messages 按**倒序**排列**：page_size 需调大（如 100）才能获取完整历史

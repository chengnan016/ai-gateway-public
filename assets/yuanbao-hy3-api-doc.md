# 腾讯元宝 (Yuanbao) Hy3 系列逆向接口文档（实测版）

> 本文档基于 2026-05-06 实际接口测试整理，覆盖 Hy3 系列模型（`hunyuan_gpt_175B_0404` / `hunyuan_t1`）。
> 用途：供 AI 调试与逆向开发参考。

---

## 1. 基础信息

- **Base URL**: `https://yuanbao.tencent.com`
- **鉴权方式**: Cookie（`hy_token` + `hy_user` + `hy_source`）
  - **实测发现**：`X-Uskey` 非必需，仅传 Cookie 即可成功鉴权
- **响应格式**: JSON（普通接口）/ SSE（聊天流）
- **登录方式**: QQ OAuth → `/api/joint/login`

### 1.1 必需请求头

```
X-device-id: <设备指纹，如未提供可随机生成>
X-AgentID: naQivTmsDa
X-Source: web
X-Platform: win
X-Language: zh-CN
X-Requested-With: XMLHttpRequest
X-WebVersion: 2.67.0
X-Timestamp: <当前时间戳毫秒>
X-HY92: <同 X-device-id>
X-HY93: <同 X-device-id>
Cookie: hy_source=web; hy_token=...; hy_user=...
Content-Type: application/json（普通接口）/ text/plain;charset=UTF-8（聊天）
```

---

## 2. 用户信息

### 2.1 获取用户信息（验证登录态）

```
GET /api/getuserinfo

Response:
{
  "status": 2,
  "userId": "d8361907dc4a490e854219a163159242",
  "userName": "城南",
  "nickName": "城南",
  "gender": "male",
  "imageUrl": "https://avatar.yuanbao.tencent.com/...",
  "userType": "external",
  "registedDays": 2,
  "createTime": "2026-05-05T16:21:52+08:00",
  "qqName": "城南",
  "permissions": ["Aigc_HunYuanT1", "hunyuan-t1", "Text2Image", "Writing", ...],
  "userConfig": {
    "ttsConfig": { "toneId": "607240005", "toneName": "七七" },
    "autoSearchSwitch": { "close": false }
  },
  "tabExp": { ... }
}
```

**关键字段说明：**

| 字段 | 说明 |
|---|---|
| `status` | `2` = 登录态正常 |
| `permissions` | 用户可用功能权限数组，包含模型权限（如 `Aigc_HunYuanT1`）和功能权限（如 `Text2Image`、`Writing`） |
| `userConfig` | 用户个性化配置（TTS、自动搜索等） |
| `tabExp` | A/B 实验分组配置 |

---

## 3. 会话管理

### 3.1 创建会话

```
POST /api/user/agent/conversation/create
Content-Type: application/json

Request: { "agentId": "naQivTmsDa" }
Response: { "id": "8bef0020-d28a-4c91-b46f-6b02d760cf37" }
```

### 3.2 获取会话列表

```
POST /api/user/agent/conversation/list
Content-Type: application/json

Request:
{
  "agentId": "naQivTmsDa",
  "offset": 0,
  "limit": 40,
  "filterGoodQuestion": true
}

Response:
{
  "conversations": [
    {
      "id": "183addf2-f060-40d2-8c38-0e5a5ab971f4",
      "title": "初次问候与自我介绍",
      "modelId": "gpt_175B_0404",
      "pluginId": "Adaptive",
      "agentId": "naQivTmsDa",
      "chatModelId": "deep_seek_v3"
    }
  ]
}
```

### 3.3 获取会话详情（含消息列表）

```
POST /api/user/agent/conversation/v1/detail
Content-Type: application/json

Request:
{
  "conversationId": "183addf2-f060-40d2-8c38-0e5a5ab971f4",
  "offset": 0,
  "limit": 100,
  "agentId": "naQivTmsDa"
}

Response:
{
  "id": "183addf2-f060-40d2-8c38-0e5a5ab971f4",
  "userId": "...",
  "convs": [
    {
      "conversationId": "...",
      "id": "183addf2-f060-40d2-8c38-0e5a5ab971f4_2",
      "speaker": "ai",
      "speechMode": 0,
      "speechesV2": [...],
      "index": 2,
      "createTime": 1778047985
    }
  ]
}
```

**注意：**
- `convs` 按**倒序排列**（index 大的在前）
- `speaker: "human"` = 用户消息，`speaker: "ai"` = AI 回复
- 每条消息包含 `speechesV2` 数组，内含 `speechType`、`content`、`extra` 等字段
- `limit` 需调大（如 100）才能获取完整对话历史，默认值只返回少量消息

---

## 4. 聊天核心接口

### 4.1 发送消息

```
POST /api/chat/{conversationId}
Content-Type: text/plain;charset=UTF-8

Request:
{
  "model": "gpt_175B_0404",
  "prompt": "用户输入内容",
  "plugin": "Adaptive",
  "displayPrompt": "用户输入内容",
  "displayPromptType": 1,
  "agentId": "naQivTmsDa",
  "isTemporary": false,
  "projectId": "",
  "chatModelId": "hunyuan_gpt_175B_0404",
  "supportFunctions": ["openAutoSearchSwitch", "autoInternetSearch"],
  "docOpenid": "",
  "options": {
    "imageIntention": {
      "needIntentionModel": true,
      "backendUpdateFlag": 2,
      "intentionStatus": true
    }
  },
  "multimedia": [],
  "supportHint": 1,
  "chatModelExtInfo": "{\"modelId\":\"hunyuan_gpt_175B_0404\",\"subModelId\":\"\",\"supportFunctions\":{\"internetSearch\":\"\"},\"internetSearch\":\"autoInternetSearch\"}",
  "applicationIdList": [],
  "version": "v2",
  "extReportParams": null,
  "isAtomInput": false,
  "offsetOfHour": 8,
  "offsetOfMinute": 0
}

Response: SSE Stream
```

**关键字段说明:**

| 字段 | 类型 | 说明 |
|---|---|---|
| `model` | string | 固定 `"gpt_175B_0404"` |
| `prompt` | string | 用户输入文本 |
| `plugin` | string | `"Adaptive"` 或 `""` |
| `agentId` | string | 固定 `"naQivTmsDa"` |
| `chatModelId` | string | `hunyuan_gpt_175B_0404` 或 `hunyuan_t1` |
| `supportFunctions` | string[] | `["openAutoSearchSwitch", "autoInternetSearch"]` 或 `["openAutoSearchSwitch", "openInternetSearch"]` |
| `multimedia` | array | 附件数组，详见第7章 |
| `chatModelExtInfo` | string | JSON 字符串，模型扩展配置，详见 4.2 |
| `applicationIdList` | string[] | 应用ID列表，默认 `[]` |
| `supportHint` | number | 固定 `1`，启用推荐提示 |

### 4.2 chatModelExtInfo 字段解析

```json
{
  "modelId": "hunyuan_gpt_175B_0404",
  "subModelId": "hunyuan_t1",
  "supportFunctions": {
    "internetSearch": ""
  },
  "internetSearch": "autoInternetSearch"
}
```

- `internetSearch`: `"autoInternetSearch"` = 自动判断联网 / `"openInternetSearch"` = 强制联网

---

## 5. 功能模式配置（Hy3 系列）

### Mode 1: 普通对话

```json
{
  "chatModelId": "hunyuan_gpt_175B_0404",
  "supportFunctions": ["openAutoSearchSwitch", "autoInternetSearch"],
  "applicationIdList": [],
  "chatModelExtInfo": "{\"modelId\":\"hunyuan_gpt_175B_0404\",\"subModelId\":\"\",\"supportFunctions\":{\"internetSearch\":\"\"},\"internetSearch\":\"autoInternetSearch\"}"
}
```

### Mode 2: 深度思考

```json
{
  "chatModelId": "hunyuan_t1",
  "supportFunctions": ["openAutoSearchSwitch", "autoInternetSearch"],
  "applicationIdList": [],
  "chatModelExtInfo": "{\"modelId\":\"hunyuan_gpt_175B_0404\",\"subModelId\":\"hunyuan_t1\",\"supportFunctions\":{\"internetSearch\":\"\"},\"internetSearch\":\"autoInternetSearch\"}"
}
```

SSE 中会额外返回思考过程：
```
event: speech_type
data: deep_search
data: {"type":"deepSearch","title":"思考中...","iconType":9,"contents":[{"type":"text","componentId":"0","msg":"思考内容"}]}
...
data: {"type":"deepSearch","title":"已深度思考(用时6秒)","iconType":7,"contents":null}
```

**实测发现：**
- `chainID` 从普通模式的 `"Adaptive"` 变为 `"DeepSearch"`
- 思考过程约 **4~8 秒**（实测值，随问题复杂度波动），`performance.TpThinkingEnd - TpThinkingStart` 可精确计算
- 首字返回延迟约 8~21 秒（含思考时间 + 联网搜索时间）

### Mode 3: 深度思考 + 强制联网搜索

```json
{
  "chatModelId": "hunyuan_t1",
  "supportFunctions": ["openAutoSearchSwitch", "openInternetSearch"],
  "applicationIdList": [],
  "chatModelExtInfo": "{\"modelId\":\"hunyuan_gpt_175B_0404\",\"subModelId\":\"hunyuan_t1\",\"supportFunctions\":{\"internetSearch\":\"openInternetSearch\"}}"
}
```

差异: `supportFunctions` 中 `autoInternetSearch` → `openInternetSearch`

**实测发现：**
- 与 Mode 2 相比，`chainID` 同样为 `"DeepSearch"`，**无法通过 `chainID` 区分**是否强制联网
- 强制联网模式下，`searchGuid` 事件（引用资料）出现概率和数量显著增加（实测引用 11 篇资料）
- 思考时间可能更短（实测 4 秒，因问题触发搜索后推理路径被搜索结果补充）
- 总事件数约 700-800 个（深度思考 + 联网搜索 + 正文输出）

---

## 6. SSE 响应格式详解（实测版）

### 6.1 标准 SSE 结构

```
data: {"type":"text"}              ← 流开始标记
event: speech_type
data: status
event: speech_type
data: text
data: {"type":"text","msg":"你好"}  ← 文本块
data: {"type":"text","msg":"！"}
...
data: {"type":"meta",...}         ← 元数据
data: [DONE]                        ← 流结束
```

### 6.2 事件类型速查表

| 事件类型 | 结构 | 说明 |
|---|---|---|
| `text` | `{"type":"text","msg":"内容"}` | 正常文本输出 |
| `deepSearch` | `{"type":"deepSearch","title":"思考中...","iconType":9,"contents":[{"type":"text","componentId":"0","msg":"思考内容"}]}` | 深度思考过程 |
| `searchGuid` | `{"type":"searchGuid","title":"引用 N 篇资料作为参考",...,"docs":[...]}` | 联网搜索引用列表 |
| `step` | `{"type":"step","msg":"正在搜索资料","scene":"ai_search_light",...}` | 搜索/生成阶段进度 |
| `tips` | `{"type":"tips","status":0,"internetFlag":0,"targetFunctionId":"autoInternetSearch"}` | 联网搜索提示 |
| `hint_v2_tip` | `{"type":"hint_v2_tip","queryStrategy":"",...}` | 推荐提示触发 |
| `progress` | `{"type":"progress","value":0.04,"taskId":"1"}` | 生成进度百分比 |
| `continue_step` | `{"type":"continue_step","msg":"正在阅读","iconType":1}` | 文档阅读中 |
| `replace` | `{"type":"replace","replace":{"id":"...","display":"...","multimedias":[...]}}` | 多媒体结果替换，`display` 可为 `loadingImage`（图片占位）、`loadingVideo`（视频占位）、`appCard`（应用卡片） |
| `multimediaParseResult` | `{"type":"multimediaParseResult","multiMediaParseResultList":[...]}` | 附件解析结果 |
| `meta` | `{"type":"meta","messageId":"...","tokenUsageInfo":{...},"performance":{...}}` | 元数据事件，包含 token 消耗和性能指标 |

### 6.3 SSE 事件流完整顺序（普通对话 + 联网搜索）

```
1. data: {"type":"text"}
2. event: speech_type / data: status
3. data: {"type":"step", "msg":"正在搜索资料", "scene":"ai_search_light"}
4. event: speech_type / data: search_with_text
5. data: {"type":"searchGuid", "title":"引用 N 篇资料作为参考", "docs":[...]}
6. event: speech_type / data: text
7. 大量 data: {"type":"text","msg":"..."}   ← 正式回答逐字输出
8. data: {"type":"tips", ...}
9. data: {"type":"hint_v2_tip", ...}
10. data: [plugin: ]
11. data: [MSGINDEX:2]
12. data: {"type":"meta", "messageId":"...", "tokenUsageInfo":{...}, "performance":{...}}
13. data: [TRACEID:...]
14. data: [DONE]
```

### 6.4 deepSearch 事件详细说明

```
event: speech_type
data: deep_search
data: {"type":"deepSearch","title":"思考中...","iconType":9,"contents":[{"type":"text","componentId":"0","msg":"思考内容"}]}
...
data: {"type":"deepSearch","title":"已深度思考(用时6秒)","iconType":7,"contents":null}
event: speech_type
data: text
```

**关键发现：**
- 每个 `deepSearch` 事件的 `msg` 只包含少量新增内容（单字或单词），前端需**拼接显示**
- 思考结束时 `title` 变为 `"已深度思考(用时X秒)"`，`iconType` 变为 `7`，`contents` 为 `null`
- 思考结束后通过 `event: speech_type / data: text` 切换到正式回答

### 6.5 meta 事件字段解析

```json
{
  "type": "meta",
  "messageId": "{conversationId}_2",
  "replyId": "{conversationId}_1",
  "traceId": "87c72b1d84d76879391948292200ce43",
  "pluginID": "OneAgent",
  "chainID": "Adaptive",
  "stopReason": "stop",
  "tokenUsageInfo": {
    "promptTokens": 11124,
    "completionTokens": 131,
    "totalTokens": 11255
  },
  "performance": {
    "dataIndex": {
      "SearchStart": 2,
      "SearchEnd": 5,
      "ThinkingStart": -1,
      "ThinkingEnd": -1,
      "FirstWord": 7
    },
    "timePoint": {
      "TpSearchStart": 1276,
      "TpSearchEnd": 4170,
      "TpThinkingStart": 4170,
      "TpThinkingEnd": 4170,
      "TpFirstWord": 4190
    }
  }
}
```

| 字段 | 说明 |
|---|---|
| `chainID` | `"Adaptive"`（普通）/ `"DeepSearch"`（深度思考） |
| `stopReason` | `"stop"` = 正常结束 |
| `tokenUsageInfo` | prompt/completion/total token 消耗 |
| `performance.dataIndex` | 各阶段在 SSE 事件流中的索引位置 |
| `performance.timePoint` | 各阶段耗时（毫秒），`TpFirstWord` 为关键的首字延迟指标 |

---

## 7. 多媒体上传（实测修正版）

### 7.1 获取上传凭证

```
POST /api/resource/genUploadInfo
Content-Type: application/json

Request:
{
  "fileName": "avatar.jpg",
  "docFrom": "localDoc",
  "docOpenId": ""
}

Response:
{
  "error": {},
  "isUploaded": false,
  "bucketName": "hunyuan-prod-1258344703",
  "region": "ap-guangzhou",
  "location": "/multimedia/.../timestamp_hash.jpg",
  "encryptTmpSecretId": "AKID...",
  "encryptTmpSecretKey": "...",
  "encryptToken": "esfWBBSH522z...",
  "startTime": 1778047290,
  "expiredTime": 1778068890,
  "resourceUrl": "https://hunyuan.tencent.com/api/resource/download?resourceId=43185e9d...",
  "resourceID": "43185e9d...",
  "cosURL": "",
  "supportAccelerate": true,
  "accelerateDomain": "cos.accelerate.myqcloud.com",
  "eoSupportAccelerate": false,
  "eoAccelerateDomain": "",
  "tempUploadUrl": ""
}
```

**⚠️ 实测字段修正（与早期文档不一致）：**

| 旧字段名 | 实际字段名 | 说明 |
|---|---|---|
| `token` | `encryptToken` | COS 临时安全令牌（session token） |
| `expireTime` | `expiredTime` | 凭证过期时间戳（秒） |
| - | `startTime` | **新增** 凭证生效时间戳（秒） |
| - | `resourceID` | **新增** 资源 ID，用于构造 `resourceUrl` 和 `multimedia.url` |
| - | `resourceUrl` | **新增** 完整的资源下载 URL，可直接用于 `asyncFileParse` |
| - | `supportAccelerate` | **新增** 是否支持 COS 加速域名 |
| - | `accelerateDomain` | **新增** COS 加速域名 |

### 7.2 上传到 COS

```
PUT https://{bucket}.cos.accelerate.myqcloud.com{location}
Authorization: q-sign-algorithm=sha1&q-ak={encryptTmpSecretId}&q-sign-time={startTime};{expiredTime}&q-key-time={startTime};{expiredTime}&q-header-list=host&q-url-param-list=&q-signature={signature}
x-cos-security-token: {encryptToken}
Content-Type: <根据文件类型>
Body: <二进制>
```

**COS 签名算法（HMAC-SHA1）：**

```
1. KeyTime = "{startTime};{expiredTime}"
2. SignKey = HMAC-SHA1(SecretKey, KeyTime)
3. HttpString = "put\n{location}\n\nhost={bucket}.cos.accelerate.myqcloud.com\n"
4. StringToSign = "sha1\n{KeyTime}\n{SHA1(HttpString)}\n"
5. Signature = HMAC-SHA1(SignKey, StringToSign)
```

**注意事项：**
- `x-cos-security-token` 头**必须传 `encryptToken`**，否则 COS 返回 403
- `Content-Type` 根据文件类型设置：图片 `image/jpeg`/`image/png`，文本 `text/plain` 等
- 上传成功返回 HTTP 200，无 body

### 7.3 注册文件

```
POST /api/resource/asyncFileParse
Content-Type: application/json

Request:
{
  "resourceList": [
    {
      "resourceUrl": "https://hunyuan.tencent.com/api/resource/download?resourceId=43185e9d...",
      "type": "image",
      "size": 611089,
      "purpose": "doc_reparse"
    }
  ]
}

Response: { "status": 1 }
```

**注意：**
- `resourceUrl` 直接使用 genUploadInfo 返回的 `resourceUrl` 字段
- `type` 根据文件类型设置：`"image"`（图片）、`"code"`（文档/文本）
- 注册后需等待片刻让服务端解析文件，再发送带附件的消息

### 7.4 完整上传流程示例（实测通过）

```
Step 1: 创建会话
  POST /api/user/agent/conversation/create → { "id": "conversationId" }

Step 2: 获取上传凭证
  POST /api/resource/genUploadInfo → { bucketName, location, encryptTmpSecretId, encryptTmpSecretKey, encryptToken, resourceID, resourceUrl, ... }

Step 3: 上传文件到 COS
  PUT {bucket}.cos.accelerate.myqcloud.com{location} → HTTP 200

Step 4: 注册文件
  POST /api/resource/asyncFileParse → { "status": 1 }

Step 5: 发送带附件的聊天消息
  POST /api/chat/{conversationId} (multimedia 字段填入附件信息)
```

### 7.5 聊天时的 multimedia 字段

```json
[
  {
    "type": "image",
    "docType": "image",
    "url": "https://hunyuan.tencent.com/api/resource/download?resourceId=xxx",
    "signUrl": "https://...cos.../multimedia/...?q-sign-algorithm=sha1&...",
    "fileName": "avatar.jpg",
    "size": 611089,
    "width": 2048,
    "height": 2048,
    "fileId": "224ec7c769616"
  }
]
```

| 字段 | 说明 |
|---|---|
| `type` / `docType` | `"image"` 或 `"code"` |
| `url` | 元宝代理下载链接 |
| `signUrl` | COS 带签名的直链 |
| `width` / `height` | 图片尺寸，文档为 `0` |
| `fileId` | 前端生成的 hex ID |

**文档示例**:
```json
{
  "type": "code",
  "docType": "code",
  "url": "https://hunyuan.tencent.com/api/resource/download?resourceId=...",
  "signUrl": "https://...",
  "fileName": "story.md",
  "size": 6119,
  "width": 0,
  "height": 0,
  "fileId": "3f899ad226df08"
}
```

---

## 8. 实测踩坑与注意点

### 鉴权相关

1. **无请求签名**：请求是纯 JSON，无需加密签名
2. **`X-Uskey` 非必需**：实测仅用 Cookie（`hy_token` + `hy_user` + `hy_source`）即可成功鉴权
3. **Chat 请求 Content-Type 特殊**：使用 `text/plain;charset=UTF-8`，但 body 仍是 JSON 格式
4. **用户权限影响可用功能**：通过 `/api/getuserinfo` 返回的 `permissions` 数组判断当前用户可用的模型和功能

### SSE 相关

5. **deepSearch 逐字/词输出**：每个 `deepSearch` 事件的 `contents[0].msg` 只包含少量新增内容，前端需拼接显示
6. **深度思考 `chainID` 变化**：普通模式为 `"Adaptive"`，深度思考模式变为 `"DeepSearch"`
### 上传相关

8. **COS 上传需要临时凭证**：文件不能直接上传到元宝服务器，需先获取 genUploadInfo 凭证
9. **genUploadInfo 字段命名**：session token 为 `encryptToken`（非 `token`），过期时间为 `expiredTime`（非 `expireTime`）
10. **COS 上传必须传 `x-cos-security-token`**：使用 `encryptToken` 值，否则返回 403
11. **多媒体上传完整流程已验证**：genUploadInfo → COS PUT → asyncFileParse → 带 multimedia 的 chat，端到端通过
12. **`chainID` 无法区分深度思考与强制联网**：两者均为 `"DeepSearch"`，需通过 `supportFunctions` 配置或 `searchGuid` 事件数量间接判断

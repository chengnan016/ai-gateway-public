# 文件上传功能实现计划

## 概述

为 AI Gateway 添加文件上传能力，支持用户上传文件（图片/PDF/文档等），在对话中引用已上传文件。对外暴露 OpenAI 兼容的 `/v1/files` API，对内通过 Adapter 的 `uploadFile` 方法适配 Kimi（upload + parse polling）和元宝（genUploadInfo + COS + asyncFileParse）两套上传流程。文件暂存使用已有 S3 存储，对话时再上传到目标平台。同一文件在同一凭据下缓存平台引用，避免重复上传。

## 技术方案

| 维度 | 选择 | 理由 |
|------|------|------|
| 上传 API | OpenAI 兼容 `POST /v1/files` | 与现有 `/v1/chat/completions` 风格一致 |
| 文件暂存 | S3（已有集成） | 文件需在 upload 和 chat 之间持久化 |
| 上传时机 | chat 时上传到平台 | 同一文件可用于不同 provider，避免凭据绑定问题 |
| 凭据一致性 | chat 时用对话凭据上传 | Kimi 要求"上传和对话必须同一账号" |
| 平台引用缓存 | DB `platform_file_refs` 字段 | 同一文件 + 同一凭据避免重复上传 |
| 文件引用 | `file_ids` 参数（completions 请求体） | 简洁直观，与 OpenAI Assistants API 一致 |
| Kimi 解析等待 | 轮询 GetFileParseProgress | 必须等 PROCESS_STATUS_SUCCESS 才能发对话 |
| 元宝 COS 签名 | HMAC-SHA1（Node.js crypto） | 文档已给出算法，无额外依赖 |

## 功能模块

### 1. `/v1/files` API（OpenAI 兼容）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | /v1/files | 上传文件（multipart/form-data，字段 `file` + `purpose`） |
| GET | /v1/files | 列出已上传文件 |
| GET | /v1/files/{id} | 获取文件信息 |
| DELETE | /v1/files/{id} | 删除文件（S3 + DB） |

POST 响应示例：
```json
{
  "id": "file-abc123",
  "object": "file",
  "bytes": 12345,
  "created_at": 1746576000,
  "filename": "document.pdf",
  "purpose": "assistants",
  "status": "uploaded"
}
```

### 2. ChatAdapter.uploadFile 扩展

接口签名：
```typescript
interface PlatformFileRef {
  kimi?: { file_id: string };
  yuanbao?: {
    type: string; docType: string;
    url: string; signUrl: string;
    fileName: string; size: number;
    width: number; height: number;
    fileId: string;
  };
}

interface ChatAdapter {
  // ...已有方法
  uploadFile(params: {
    fileBuffer: Buffer;
    filename: string;
    contentType: string;
    credentials: Record<string, string>;
  }): Promise<PlatformFileRef>;
}
```

### 3. Kimi 上传流程（uploadFile 实现）

```
1. POST /apiv2-files/file/upload（multipart: file + type="file"）
2. 轮询 POST .../GetFileParseProgress（file_ids 数组，1-2s 间隔，最多 30s）
3. 返回 { kimi: { file_id } }
```

关键约束：
- 必须带 `Origin: https://www.kimi.com` 和 `Authorization: Bearer {token}`
- 上传和对话**必须同一账号**，由 completions route 保证传入对话凭据
- FormData 额外字段 `type: "file"`（固定值）

### 4. 元宝上传流程（uploadFile 实现）

```
1. POST /api/resource/genUploadInfo → 获取 COS 凭证 + resourceID + resourceUrl
2. PUT {bucket}.cos.accelerate.myqcloud.com{location}（COS HMAC-SHA1 签名上传）
3. POST /api/resource/asyncFileParse（注册文件，等 1-2s）
4. 返回 { yuanbao: { type, url, signUrl, fileName, size, width, height, fileId } }
```

关键约束：
- COS 签名需 `x-cos-security-token: {encryptToken}`
- 图片需获取 width/height（默认 0，图片类型用 image-size 库探测）
- fileId 前端生成即可（随机 hex）

### 5. completions route 扩展

请求体新增 `file_ids?: string[]`：
1. 查 DB 获取文件元数据（s3_key / filename / content_type）
2. 检查缓存：查 `platform_file_refs` 是否已有该 (file_id, credential_id) 的平台引用
3. 缓存命中 → 直接使用 PlatformFileRef
4. 缓存未命中 → 从 S3 下载文件 → 调用 `adapter.uploadFile()` → 写入缓存
5. 将 `PlatformFileRef` 传入 `chatParams.fileReferences`
6. adapter.chat() 内部在 payload 中加入文件引用

ChatParams 扩展：
```typescript
interface ChatParams {
  // ...已有字段
  fileReferences?: PlatformFileRef[];
}
```

Kimi chat payload 变更：`blocks` 中追加 `{ file: { id: file_id } }`
元宝 chat payload 变更：`multimedia` 填入附件数组

### 6. 数据模型

```sql
uploaded_files:
  id                serial PK
  file_id           varchar(64) UNIQUE    -- "file-abc123"
  filename          varchar(255)
  content_type      varchar(100)
  size              integer               -- bytes
  s3_key            varchar(500)          -- S3 存储路径
  purpose           varchar(50)           -- "assistants"
  status            varchar(20)           -- "uploaded" | "deleted"
  platform_file_refs jsonb DEFAULT '{}'   -- { "3": { kimi: { file_id: "..." } }, "4": { yuanbao: {...} } }
  created_at        timestamptz
```

`platform_file_refs` 结构：key 是 credential_id，value 是 PlatformFileRef。同一文件被不同凭据上传后，各自缓存互不干扰。

## 是否有原型设计

否 — 纯后端 API 功能扩展，无页面/UI 变更。

## 实施步骤

1. **创建 uploaded_files 表 + `/v1/files` API** — 新增 DB schema（含 platform_file_refs 缓存字段）、实现 POST/GET/DELETE 四个接口，文件暂存 S3（`schema.ts`、`src/app/v1/files/`）

2. **扩展 ChatAdapter 接口 + Kimi uploadFile** — 新增 `uploadFile` / `PlatformFileRef` 类型，实现 Kimi 文件上传 + 解析轮询（`types.ts`、`adapters/kimi.ts`）

3. **实现元宝 uploadFile** — genUploadInfo → COS HMAC-SHA1 签名上传 → asyncFileParse，返回 multimedia 结构（`adapters/yuanbao.ts`）

4. **completions route 支持文件引用 + 缓存逻辑** — 解析 `file_ids`，查缓存/从 S3 下载 → 调用 uploadFile → 写缓存，Kimi/元宝 adapter 的 chat 方法构建含文件的 payload（`route.ts`、`adapters/kimi.ts`、`adapters/yuanbao.ts`）

5. **代码检查与验证** — 静态检查 + API 冒烟测试（上传文件 → 带文件对话 → 验证输出含文件内容 → 重复对话验证缓存命中）

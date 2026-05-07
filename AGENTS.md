# 项目上下文

### 版本技术栈

- **Framework**: Next.js 16 (App Router)
- **Core**: React 19
- **Language**: TypeScript 5
- **UI 组件**: shadcn/ui (基于 Radix UI)
- **Styling**: Tailwind CSS 4
- **Database**: Supabase (PostgreSQL + Drizzle ORM)
- **Storage**: S3 兼容对象存储 (coze-coding-dev-sdk)

## 项目定位

统一 AI 代理网关，对外暴露 OpenAI 兼容 API，对内适配多个 AI 平台（逆向 + 官方）。

当前 MVP：Kimi K2 + 元宝 Hy3，文本对话，Stateful 模式。

## 目录结构

```
├── public/                 # 静态资源
├── scripts/                # 构建与启动脚本
├── src/
│   ├── app/                # 页面路由与 API
│   │   ├── api/            # 业务 API
│   │   │   ├── credentials/      # 凭据 CRUD + 测试
│   │   │   ├── tests/            # test 表 CRUD
│   │   │   ├── upload/           # 文件上传/下载 (S3)
│   │   │   └── env/              # 环境变量读取
│   │   └── v1/             # OpenAI 兼容 API
│   │       ├── models/route.ts           # GET /v1/models
│   │       ├── files/route.ts            # POST/GET /v1/files
│   │       ├── files/[fileId]/route.ts   # GET/DELETE /v1/files/:id
│   │       └── chat/completions/route.ts # POST /v1/chat/completions
│   ├── components/ui/      # shadcn/ui 组件库
│   ├── lib/
│   │   ├── ai/             # AI Gateway 核心
│   │   │   ├── types.ts            # 类型定义 + MODEL_MAP
│   │   │   ├── sse-writer.ts       # OpenAI SSE 格式化
│   │   │   ├── credential-store.ts # 凭据管理（DB 读取 + 轮询）
│   │   │   └── adapters/
│   │   │       ├── base.ts         # ChatAdapter 接口 + getAdapter
│   │   │       ├── kimi.ts         # Kimi K2 (Connect 帧)
│   │   │       └── yuanbao.ts      # 元宝 Hy3 (SSE)
│   │   ├── storage/database/
│   │   │   ├── supabase-client.ts  # Supabase 客户端
│   │   │   └── shared/schema.ts    # Drizzle Schema
│   │   └── utils.ts        # 通用工具函数 (cn)
│   └── server.ts           # 自定义服务端入口
├── .cozeproj/documents/plan.md  # 架构与技术文档
├── next.config.ts
├── package.json
└── tsconfig.json
```

## 包管理规范

**仅允许使用 pnpm** 作为包管理器，**严禁使用 npm 或 yarn**。

## 数据库表

| 表 | 用途 | 关键字段 |
|---|------|---------|
| uploaded_files | 上传文件元数据 | id, file_id, filename, content_type, size, s3_key, purpose, status, platform_file_refs(JSONB) |
| tests | 测试 CRUD | id, name, description, file_key |
| credentials | 平台凭据（多账号） | id, provider, label, credentials(JSONB), is_active, last_used_at, platform_user_id |
| conversations | 会话映射 | id, openai_conv_id, provider, platform_conv_id, model, credential_id |
| request_logs | 请求日志 | id, openai_conv_id, provider, model, credential_id, status, error_message, duration_ms, client_ip, created_at |
| health_check | 系统健康检查 | id, status |

## API 接口

### OpenAI 兼容

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /v1/models | 模型列表 |
| POST | /v1/files | 上传文件（multipart，≤20MB） |
| GET | /v1/files | 列出文件 |
| GET | /v1/files/{id} | 获取文件信息 |
| DELETE | /v1/files/{id} | 删除文件 |
| POST | /v1/chat/completions | 聊天（仅 stream=true，Stateful 模式，支持 file_ids） |

支持的 model：kimi-k2, kimi-k2-thinking, kimi-k2-search, kimi-k2-thinking-search, yuanbao-hy3, yuanbao-t1, yuanbao-t1-search

### 凭据管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/credentials | 列出凭据（脱敏） |
| POST | /api/credentials | 添加凭据 |
| PUT | /api/credentials/[id] | 更新凭据 |
| DELETE | /api/credentials/[id] | 软删除凭据 |
| GET | /api/credentials/[id]/test | 测试凭据可用性 |

凭据 API 需要 `Authorization: Bearer {ADMIN_TOKEN}`（开发环境未配置 ADMIN_TOKEN 时放行）。

### 其他

| 方法 | 路径 | 说明 |
|------|------|------|
| GET/POST/PUT/DELETE | /api/tests | tests 表 CRUD |
| POST/GET/DELETE | /api/upload | 文件上传/下载 (S3) |
| GET | /api/env?key=xxx | 环境变量读取 |
| GET | /api/logs | 请求日志查询（支持 provider/model/status 过滤） |
| GET | /api/logs/stats | 请求日志统计 |
| GET | /api/conversations | 会话列表查询 |
| GET | /api/conversations/[id]/messages | 会话消息历史 |
| POST | /api/credentials/health-check | 凭据健康检查 |

## 核心架构

### 请求流程

```
1. 解析请求 (model, messages 最后一条, thinking, search, file_ids)
2. 校验 model → MODEL_MAP
3. 检查 x-conversation-id
   ├─ 有 → 查 conversations 表 → 用绑定凭据继续对话
   └─ 无 → 新建对话，轮询选凭据
4. 凭据预检 validateCredentials()
5. 解析 file_ids → 查缓存/下载 S3 → 调用 uploadFile → 写缓存 → 传入 chatParams
6. Token 自动刷新 ensureFreshToken()（Kimi）
7. 调用 Adapter.chat() → AsyncGenerator<ChatDelta>
8. 流式输出 OpenAI SSE 格式
9. 新会话写 conversations 表
10. 写入请求日志
```

### ChatAdapter 接口

- `chat(params: ChatParams): AsyncGenerator<ChatDelta>` — 流式对话
- `validateCredentials(credentials): Promise<boolean>` — 凭据预检
- `getUserInfo(credentials): Promise<PlatformUserInfo>` — 获取平台用户信息
- `getConversationMessages(credentials, platformConvId): Promise<ConversationMessage[]>` — 获取对话历史
- `uploadFile(credentials, fileBuffer, filename, contentType): Promise<PlatformFileRef>` — 上传文件到平台

### Kimi Adapter 要点

- 协议：Connect Streaming（二进制帧：1byte flags + 4bytes body length BE + JSON body）
- 新建对话不传 chat_id，从帧中提取 chat.id
- 思考内容：block.think.content → delta.reasoning_content
- 正文内容：block.text.content → delta.content
- 文件上传：POST /apiv2-files/file/upload（multipart）→ POST /apiv2-files/file/parse（轮询解析）→ chat payload 传 file_ids
- Token 自动刷新：JWT exp 检查 + /api/auth/token/refresh

### 元宝 Adapter 要点

- 协议：标准 SSE
- 先创建会话 POST /api/user/agent/conversation/create
- 再聊天 POST /api/chat/{conversationId}
- thinking 事件：deepSearch → delta.reasoning_content
- 正文事件：text → delta.content
- 文件上传：genUploadInfo → COS HMAC-SHA1 签名上传 → asyncFileParse → chat payload 传 multimedia 字段
- 内容过滤：cleanYuanbaoContent 清除 `[](@mark_underline=N)`、`[](@replace=xxx)` 等标记

## 开发规范

### 编码规范

- TypeScript strict，禁止隐式 any
- 优先复用当前作用域已声明的变量、函数、类型和导入

### next.config 配置规范

- 路径使用 path.resolve(__dirname, ...) 动态拼接

### Hydration 问题防范

- 严禁 JSX 中直接使用 typeof window、Date.now()、Math.random()
- 禁止使用 head 标签，优先使用 metadata

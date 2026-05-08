# AI Gateway

统一 AI 代理网关，对外暴露 OpenAI 兼容 API，对内适配多个 AI 平台。

## 支持模型

| Model ID | 平台 | 说明 |
|----------|------|------|
| kimi-k2 | Kimi | 对话 |
| kimi-k2-thinking | Kimi | 深度思考 |
| kimi-k2-search | Kimi | 联网搜索 |
| kimi-k2-thinking-search | Kimi | 深度思考 + 联网搜索 |
| yuanbao-hy3 | 元宝 | 对话 |
| yuanbao-t1 | 元宝 | 深度思考 |
| yuanbao-t1-search | 元宝 | 深度思考 + 联网搜索 |

## 快速开始

### 1. 启动服务

```bash
pnpm install
coze dev
```

### 2. 添加凭据

**Kimi** — 需要 Token（access_token 必填，refresh_token 推荐）

```bash
curl -X POST http://localhost:5000/api/credentials \
  -H 'Content-Type: application/json' \
  -d '{
    "provider": "kimi",
    "label": "my-kimi",
    "credentials": {
      "access_token": "eyJhbG...",
      "refresh_token": "eyJhbG..."
    }
  }'
```

**元宝** — 需要 Cookie（hy_token + hy_user 必填，hy_source 可选）

```bash
curl -X POST http://localhost:5000/api/credentials \
  -H 'Content-Type: application/json' \
  -d '{
    "provider": "yuanbao",
    "label": "my-yuanbao",
    "credentials": {
      "hy_token": "...",
      "hy_user": "...",
      "hy_source": "web"
    }
  }'
```

### 3. 开始对话

```bash
curl -N http://localhost:5000/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "kimi-k2",
    "messages": [{"role": "user", "content": "你好"}],
    "stream": true
  }'
```

### 4. 带文件对话

```bash
# 上传文件
curl -X POST http://localhost:5000/v1/files \
  -F 'file=@doc.pdf' -F 'purpose=assistants'
# 返回 {"id":"file-xxx",...}

# 带文件对话
curl -N http://localhost:5000/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "kimi-k2",
    "messages": [{"role": "user", "content": "总结这个文件"}],
    "stream": true,
    "file_ids": ["file-xxx"]
  }'
```

## 核心特性

- **OpenAI 兼容** — 标准 /v1/chat/completions + /v1/models + /v1/files
- **流式输出** — SSE 打字机式渲染，支持 reasoning_content 思考过程
- **多账号轮询** — 凭据自动 Round-Robin，失败自动切换重试
- **Token 自动刷新** — Kimi JWT 到期前自动续期
- **文件上传** — 支持上传文件到对话，跨平台缓存避免重复上传
- **凭据健康监控** — 鉴权失败自动标记不可用，主动健康检查
- **请求限流** — 滑动窗口限流，防滥用
- **管理后台** — 凭据管理 + 会话查看 + 请求日志

## API 接口

详见 [API.md](./API.md)

## 技术栈

- Next.js 16 (App Router) + React 19 + TypeScript 5
- shadcn/ui + Tailwind CSS 4
- Supabase (PostgreSQL) + Drizzle ORM
- S3 兼容对象存储

## 开发

```bash
pnpm install    # 安装依赖
pnpm ts-check   # 类型检查
pnpm lint       # 代码规范
coze dev        # 启动开发
```

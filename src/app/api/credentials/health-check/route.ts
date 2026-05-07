// ============================================================
// 凭据管理 API — 健康检查
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { healthCheckCredentials } from "@/lib/ai/credential-store";
import type { Provider } from "@/lib/ai/types";

/** 验证 ADMIN_TOKEN（开发环境未配置时放行） */
function verifyAdmin(request: NextRequest): NextResponse | null {
  const adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken) return null;
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${adminToken}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

/** POST /api/credentials/health-check — 检查所有凭据可用性 */
export async function POST(request: NextRequest) {
  const authErr = verifyAdmin(request);
  if (authErr) return authErr;

  const body = await request.json().catch(() => ({})) as { provider?: string };
  const providers: Provider[] = body.provider
    ? [body.provider as Provider]
    : ["kimi", "yuanbao"];

  const results: Record<string, Array<{ id: number; label: string | null; reason: string }>> = {};

  for (const provider of providers) {
    try {
      const failed = await healthCheckCredentials(provider);
      results[provider] = failed;
    } catch (err) {
      results[provider] = [{
        id: -1,
        label: null,
        reason: `健康检查异常: ${err instanceof Error ? err.message : "Unknown"}`,
      }];
    }
  }

  const totalFailed = Object.values(results).flat().filter(r => r.id !== -1).length;

  return NextResponse.json({
    ok: totalFailed === 0,
    message: totalFailed === 0
      ? "所有凭据可用"
      : `${totalFailed} 个凭据不可用，已自动标记为 inactive`,
    results,
  });
}

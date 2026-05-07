// ============================================================
// 凭据管理 API — 测试凭据可用性
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/storage/database/supabase-client";
import { getAdapter } from "@/lib/ai/adapters/base";

/** 验证 ADMIN_TOKEN（开发环境未配置时放行） */
function verifyAdmin(request: NextRequest): NextResponse | null {
  const adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken) {
    // 开发环境未配置 ADMIN_TOKEN，放行
    return null;
  }
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${adminToken}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

/** GET /api/credentials/[id]/test — 测试凭据是否可用 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authErr = verifyAdmin(request);
  if (authErr) return authErr;

  const { id } = await params;
  const client = createServiceClient();

  const { data, error } = await client
    .from("credentials")
    .select("*")
    .eq("id", Number(id))
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: "Credential not found" },
      { status: 404 }
    );
  }

  const record = data as {
    id: number;
    provider: "kimi" | "yuanbao";
    credentials: Record<string, string>;
    is_active: boolean;
  };

  if (!record.is_active) {
    return NextResponse.json({
      valid: false,
      reason: "Credential is inactive",
    });
  }

  try {
    const adapter = getAdapter(record.provider);
    const userInfo = await adapter.getUserInfo(record.credentials);
    return NextResponse.json({
      valid: true,
      platform_user_id: userInfo.userId,
      nickname: userInfo.nickname,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ valid: false, reason: message });
  }
}

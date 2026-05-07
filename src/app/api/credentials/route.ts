// ============================================================
// 凭据管理 API — 列表 + 新增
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

/** 脱敏凭据字段：只显示 key 的前 4 位和后 4 位 */
function maskCredentials(
  creds: Record<string, string>
): Record<string, string> {
  const masked: Record<string, string> = {};
  for (const [key, value] of Object.entries(creds)) {
    if (value.length <= 8) {
      masked[key] = "****";
    } else {
      masked[key] = `${value.slice(0, 4)}...${value.slice(-4)}`;
    }
  }
  return masked;
}

/** GET /api/credentials — 列出所有凭据（脱敏） */
export async function GET(request: NextRequest) {
  const authErr = verifyAdmin(request);
  if (authErr) return authErr;

  const client = createServiceClient();
  const { data, error } = await client
    .from("credentials")
    .select("*")
    .order("id", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const masked = (data ?? []).map((row: Record<string, unknown>) => ({
    ...row,
    credentials: maskCredentials(row.credentials as Record<string, string>),
  }));

  return NextResponse.json({ data: masked });
}

/** POST /api/credentials — 添加凭据（同 provider+platform_user_id 自动更新） */
export async function POST(request: NextRequest) {
  const authErr = verifyAdmin(request);
  if (authErr) return authErr;

  const body = await request.json();
  const { provider, label, credentials } = body as {
    provider: string;
    label?: string;
    credentials: Record<string, string>;
  };

  if (!provider || !credentials) {
    return NextResponse.json(
      { error: "provider and credentials are required" },
      { status: 400 }
    );
  }

  if (!["kimi", "yuanbao"].includes(provider)) {
    return NextResponse.json(
      { error: `Invalid provider: ${provider}. Must be 'kimi' or 'yuanbao'` },
      { status: 400 }
    );
  }

  // 校验凭据字段
  if (provider === "kimi") {
    const required = ["access_token", "refresh_token"];
    const missing = required.filter((k) => !credentials[k]);
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: `Kimi credentials missing required fields: ${missing.join(", ")}`,
        },
        { status: 400 }
      );
    }
  } else if (provider === "yuanbao") {
    const required = ["hy_token", "hy_user"];
    const missing = required.filter((k) => !credentials[k]);
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: `Yuanbao credentials missing required fields: ${missing.join(", ")}`,
        },
        { status: 400 }
      );
    }
  }

  // 调用平台接口获取真实用户信息（失败则拒绝新增）
  const adapter = getAdapter(provider as "kimi" | "yuanbao");
  let platformUserId: string;
  let platformNickname: string;

  try {
    const userInfo = await adapter.getUserInfo(credentials);
    platformUserId = userInfo.userId;
    platformNickname = userInfo.nickname;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "获取用户信息失败";
    return NextResponse.json(
      { error: `凭据验证失败: ${msg}` },
      { status: 401 }
    );
  }

  // 自动填充平台必要字段（从 getUserInfo 返回值补充，无需用户手动传入）
  if (provider === "kimi" && !credentials.traffic_id) {
    credentials.traffic_id = platformUserId;
  }

  const client = createServiceClient();

  // Upsert 逻辑：同 provider + platform_user_id 存在则更新
  const { data: existing } = await client
    .from("credentials")
    .select("id")
    .eq("provider", provider)
    .eq("platform_user_id", platformUserId)
    .maybeSingle();

  if (existing) {
    // 更新已有凭据
    const updates: Record<string, unknown> = {
      credentials,
      is_active: true,
      updated_at: new Date().toISOString(),
    };
    // label: 传了就用传入的，没传则用平台昵称
    updates.label = label ?? platformNickname;

    const { data, error } = await client
      .from("credentials")
      .update(updates)
      .eq("id", existing.id)
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      data: {
        ...data,
        credentials: maskCredentials(data.credentials as Record<string, string>),
      },
      action: "updated",
    });
  }

  // 新建凭据
  const { data, error } = await client
    .from("credentials")
    .insert({
      provider,
      platform_user_id: platformUserId,
      label: label ?? platformNickname,
      credentials,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(
    {
      data: {
        ...data,
        credentials: maskCredentials(
          data.credentials as Record<string, string>
        ),
      },
      action: "created",
    },
    { status: 201 }
  );
}

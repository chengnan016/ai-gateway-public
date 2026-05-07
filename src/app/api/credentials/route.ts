// ============================================================
// 凭据管理 API — 列表 + 新增
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/storage/database/supabase-client";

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

/** POST /api/credentials — 添加凭据 */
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
    const required = ["access_token", "refresh_token", "traffic_id"];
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

  const client = createServiceClient();
  const { data, error } = await client
    .from("credentials")
    .insert({ provider, label: label ?? null, credentials })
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
    },
    { status: 201 }
  );
}

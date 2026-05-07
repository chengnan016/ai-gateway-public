// ============================================================
// AI Gateway — 凭据管理（从 Supabase DB 读取）
// ============================================================

import { createServiceClient } from "@/storage/database/supabase-client";
import type { Provider } from "./types";

/** DB 中的凭据记录 */
export interface CredentialRecord {
  id: number;
  provider: Provider;
  label: string | null;
  credentials: Record<string, string>;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

/** 获取指定 provider 的活跃凭据列表 */
export async function getActiveCredentials(
  provider: Provider
): Promise<CredentialRecord[]> {
  const client = createServiceClient();
  const { data, error } = await client
    .from("credentials")
    .select("*")
    .eq("provider", provider)
    .eq("is_active", true)
    .order("last_used_at", { ascending: true, nullsFirst: true });

  if (error) {
    throw new Error(`Failed to fetch credentials: ${error.message}`);
  }

  return (data as CredentialRecord[]) ?? [];
}

/** 轮询选择凭据：选 last_used_at 最早的（或从未使用的），排除指定 ID */
export async function selectCredential(
  provider: Provider,
  preferId?: number,
  excludeIds: number[] = []
): Promise<CredentialRecord> {
  // 指定凭据 ID
  if (preferId !== undefined) {
    const client = createServiceClient();
    const { data, error } = await client
      .from("credentials")
      .select("*")
      .eq("id", preferId)
      .eq("provider", provider)
      .eq("is_active", true)
      .single();

    if (error || !data) {
      throw new Error(
        `Credential id=${preferId} not found or inactive for provider: ${provider}`
      );
    }
    return data as CredentialRecord;
  }

  // 轮询选择（排除已失败的凭据）
  const all = await getActiveCredentials(provider);
  const available = all.filter((c) => !excludeIds.includes(c.id));
  if (available.length === 0) {
    throw new Error(`No active credentials for provider: ${provider}`);
  }
  return available[0]; // last_used_at 最早的
}

/** 更新凭据的 last_used_at */
export async function touchCredential(id: number): Promise<void> {
  const client = createServiceClient();
  await client
    .from("credentials")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", id);
}

/** 获取指定 ID 的凭据（用于继续对话） */
export async function getCredentialById(
  id: number
): Promise<CredentialRecord | null> {
  const client = createServiceClient();
  const { data, error } = await client
    .from("credentials")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) return null;
  return data as CredentialRecord;
}

/** 标记凭据为不可用 */
export async function markCredentialInactive(
  id: number,
  reason: string
): Promise<void> {
  const client = createServiceClient();
  const { error } = await client
    .from("credentials")
    .update({
      is_active: false,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) {
    console.error(`[CredentialStore] 标记凭据 #${id} 不可用失败:`, error.message);
  } else {
    console.warn(`[CredentialStore] 凭据 #${id} 已标记为不可用: ${reason}`);
  }
}

/** 批量检查指定 provider 的所有活跃凭据，返回不可用的 ID 列表 */
export async function healthCheckCredentials(
  provider: Provider
): Promise<{ id: number; label: string | null; reason: string }[]> {
  const all = await getActiveCredentials(provider);
  const failed: { id: number; label: string | null; reason: string }[] = [];

  for (const cred of all) {
    try {
      const { getAdapter } = await import("./adapters/base");
      const adapter = getAdapter(provider);
      await adapter.getUserInfo(cred.credentials);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Unknown error";
      failed.push({ id: cred.id, label: cred.label, reason });
      // 自动标记为不可用
      await markCredentialInactive(cred.id, reason);
    }
  }

  return failed;
}

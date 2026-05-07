// ============================================================
// GET /api/conversations/[id]/messages — 获取对话历史消息
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseClient } from "@/storage/database/supabase-client";
import { getAdapter } from "@/lib/ai/adapters/base";
import { getCredentialById } from "@/lib/ai/credential-store";
import type { ChatMessage } from "@/lib/ai/types";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const supabase = getSupabaseClient();

  // 查询会话映射（支持 openai_conv_id 或数据库 id）
  const isNumericId = /^\d+$/.test(id);
  const query = supabase
    .from("conversations")
    .select("id, openai_conv_id, provider, platform_conv_id, model, credential_id");

  const { data: conv, error: convError } = await (isNumericId
    ? query.eq("id", Number(id)).single()
    : query.eq("openai_conv_id", id).single()
  );

  if (convError || !conv) {
    return NextResponse.json(
      { error: "会话不存在" },
      { status: 404 }
    );
  }

  // 获取绑定凭据
  const credential = await getCredentialById(conv.credential_id);
  if (!credential) {
    return NextResponse.json(
      { error: "会话绑定的凭据不可用" },
      { status: 401 }
    );
  }

  try {
    const adapter = getAdapter(conv.provider as "kimi" | "yuanbao");
    const messages: ChatMessage[] = await adapter.getConversationMessages(
      conv.platform_conv_id,
      credential.credentials as Record<string, string>
    );

    return NextResponse.json({
      conversation_id: conv.id,
      openai_conv_id: conv.openai_conv_id,
      provider: conv.provider,
      model: conv.model,
      messages,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "未知错误";
    return NextResponse.json(
      { error: `获取对话历史失败: ${message}` },
      { status: 500 }
    );
  }
}

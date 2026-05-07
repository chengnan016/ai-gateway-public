// ============================================================
// GET /v1/models — OpenAI 兼容模型列表
// ============================================================

import { NextResponse } from "next/server";
import { MODEL_MAP } from "@/lib/ai/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const models = Object.values(MODEL_MAP).map((config) => ({
    id: config.id,
    object: "model" as const,
    created: config.created,
    owned_by: config.ownedBy,
  }));

  return NextResponse.json({
    object: "list",
    data: models,
  });
}

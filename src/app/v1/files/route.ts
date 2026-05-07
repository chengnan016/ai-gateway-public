// ============================================================
// POST /v1/files — OpenAI 兼容文件上传接口
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { S3Storage } from "coze-coding-dev-sdk";
import { createServiceClient } from "@/storage/database/supabase-client";
import { randomUUID } from "crypto";

const storage = new S3Storage({
  endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
  accessKey: "",
  secretKey: "",
  bucketName: process.env.COZE_BUCKET_NAME,
  region: "cn-beijing",
});

/** 最大文件大小 20MB */
const MAX_FILE_SIZE = 20 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const purpose = (formData.get("purpose") as string) || "assistants";

    if (!file) {
      return NextResponse.json(
        { error: { message: "file field is required", type: "invalid_request_error" } },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: { message: `File size exceeds 20MB limit (${(file.size / 1024 / 1024).toFixed(1)}MB)`, type: "invalid_request_error" } },
        { status: 400 }
      );
    }

    // 上传到 S3
    const fileBuffer = Buffer.from(await file.arrayBuffer());
    const s3Key = await storage.uploadFile({
      fileContent: fileBuffer,
      fileName: `uploads/${randomUUID()}/${file.name}`,
      contentType: file.type || "application/octet-stream",
    });

    // 生成 file_id
    const fileId = `file-${randomUUID().replace(/-/g, "").slice(0, 24)}`;

    // 写入 DB
    const client = createServiceClient();
    const { error } = await client.from("uploaded_files").insert({
      file_id: fileId,
      filename: file.name,
      content_type: file.type || "application/octet-stream",
      size: file.size,
      s3_key: s3Key,
      purpose,
      status: "uploaded",
      platform_file_refs: {},
    });

    if (error) {
      console.error("[AI Gateway] Failed to insert uploaded_files:", error);
      return NextResponse.json(
        { error: { message: "Failed to save file metadata", type: "server_error" } },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        id: fileId,
        object: "file",
        bytes: file.size,
        created_at: Math.floor(Date.now() / 1000),
        filename: file.name,
        purpose,
        status: "uploaded",
      },
      { status: 201 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json(
      { error: { message, type: "server_error" } },
      { status: 500 }
    );
  }
}

/** GET /v1/files — 列出已上传文件 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = Math.min(parseInt(searchParams.get("limit") || "20", 10), 100);
    const purpose = searchParams.get("purpose") || undefined;

    const client = createServiceClient();
    let query = client
      .from("uploaded_files")
      .select("file_id, filename, size, purpose, status, created_at")
      .eq("status", "uploaded")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (purpose) {
      query = query.eq("purpose", purpose);
    }

    const { data, error } = await query;

    if (error) {
      return NextResponse.json(
        { error: { message: "Failed to list files", type: "server_error" } },
        { status: 500 }
      );
    }

    const files = (data || []).map((row: Record<string, unknown>) => ({
      id: row.file_id,
      object: "file" as const,
      bytes: row.size as number,
      created_at: Math.floor(new Date(row.created_at as string).getTime() / 1000),
      filename: row.filename,
      purpose: row.purpose,
      status: row.status,
    }));

    return NextResponse.json({
      object: "list",
      data: files,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to list files";
    return NextResponse.json(
      { error: { message, type: "server_error" } },
      { status: 500 }
    );
  }
}

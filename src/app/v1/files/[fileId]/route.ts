// ============================================================
// GET/DELETE /v1/files/{fileId} — 单文件操作
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { S3Storage } from "coze-coding-dev-sdk";
import { createServiceClient } from "@/storage/database/supabase-client";

const storage = new S3Storage({
  endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
  accessKey: "",
  secretKey: "",
  bucketName: process.env.COZE_BUCKET_NAME,
  region: "cn-beijing",
});

interface FileRow {
  id: number;
  file_id: string;
  filename: string;
  content_type: string;
  size: number;
  s3_key: string;
  purpose: string;
  status: string;
  platform_file_refs: Record<string, unknown>;
  created_at: string;
}

/** GET /v1/files/{fileId} — 获取文件信息 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ fileId: string }> }
) {
  try {
    const { fileId } = await params;
    const client = createServiceClient();
    const { data, error } = await client
      .from("uploaded_files")
      .select("*")
      .eq("file_id", fileId)
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: { message: `File '${fileId}' not found`, type: "not_found" } },
        { status: 404 }
      );
    }

    const row = data as FileRow;

    return NextResponse.json({
      id: row.file_id,
      object: "file",
      bytes: row.size,
      created_at: Math.floor(new Date(row.created_at).getTime() / 1000),
      filename: row.filename,
      purpose: row.purpose,
      status: row.status,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to get file";
    return NextResponse.json(
      { error: { message, type: "server_error" } },
      { status: 500 }
    );
  }
}

/** DELETE /v1/files/{fileId} — 删除文件（S3 + DB） */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ fileId: string }> }
) {
  try {
    const { fileId } = await params;
    const client = createServiceClient();

    // 查文件记录
    const { data, error } = await client
      .from("uploaded_files")
      .select("*")
      .eq("file_id", fileId)
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: { message: `File '${fileId}' not found`, type: "not_found" } },
        { status: 404 }
      );
    }

    const row = data as FileRow;

    // 删 S3
    try {
      await storage.deleteFile({ fileKey: row.s3_key });
    } catch (s3Err) {
      console.warn("[AI Gateway] Failed to delete S3 file:", s3Err);
      // S3 删除失败不阻塞，继续删 DB
    }

    // 标记 DB 为 deleted
    await client
      .from("uploaded_files")
      .update({ status: "deleted" })
      .eq("file_id", fileId);

    return NextResponse.json({
      id: row.file_id,
      object: "file",
      deleted: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete file";
    return NextResponse.json(
      { error: { message, type: "server_error" } },
      { status: 500 }
    );
  }
}

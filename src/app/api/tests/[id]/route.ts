import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { S3Storage } from 'coze-coding-dev-sdk';

const SELECT_FIELDS = 'id, name, description, file_key, created_at, updated_at';

const storage = new S3Storage({
  endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
  accessKey: '',
  secretKey: '',
  bucketName: process.env.COZE_BUCKET_NAME,
  region: 'cn-beijing',
});

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const client = getSupabaseClient();
  const { id } = await params;

  const { data, error } = await client
    .from('tests')
    .select(SELECT_FIELDS)
    .eq('id', id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: `查询失败: ${error.message}` }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: '记录不存在' }, { status: 404 });
  }

  // 如果有关联文件，动态生成下载链接
  let downloadUrl: string | null = null;
  if (data.file_key) {
    try {
      downloadUrl = await storage.generatePresignedUrl({
        key: data.file_key,
        expireTime: 86400,
      });
    } catch {
      downloadUrl = null;
    }
  }

  return NextResponse.json({ data: { ...data, downloadUrl } });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const client = getSupabaseClient();
  const { id } = await params;

  const body = await request.json();
  const { name, description, file_key } = body;

  const updateFields: Record<string, string> = { updated_at: new Date().toISOString() };
  if (name !== undefined) updateFields.name = name;
  if (description !== undefined) updateFields.description = description;
  if (file_key !== undefined) updateFields.file_key = file_key;

  const { data, error } = await client
    .from('tests')
    .update(updateFields)
    .eq('id', id)
    .select(SELECT_FIELDS);

  if (error) {
    return NextResponse.json({ error: `更新失败: ${error.message}` }, { status: 500 });
  }

  if (!data || data.length === 0) {
    return NextResponse.json({ error: '记录不存在' }, { status: 404 });
  }

  return NextResponse.json({ data: data[0] });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const client = getSupabaseClient();
  const { id } = await params;

  // 先查出关联的 file_key，删除记录同时清理对象存储
  const { data: record, error: queryError } = await client
    .from('tests')
    .select('file_key')
    .eq('id', id)
    .maybeSingle();

  if (queryError) {
    return NextResponse.json({ error: `查询失败: ${queryError.message}` }, { status: 500 });
  }

  if (!record) {
    return NextResponse.json({ error: '记录不存在' }, { status: 404 });
  }

  // 删除数据库记录
  const { error: deleteError } = await client
    .from('tests')
    .delete()
    .eq('id', id);

  if (deleteError) {
    return NextResponse.json({ error: `删除失败: ${deleteError.message}` }, { status: 500 });
  }

  // 如果有关联文件，同步删除对象存储中的文件
  if (record.file_key) {
    try {
      await storage.deleteFile({ fileKey: record.file_key });
    } catch {
      // 文件删除失败不影响记录删除，仅记录日志
    }
  }

  return NextResponse.json({ data: null, message: '删除成功' });
}

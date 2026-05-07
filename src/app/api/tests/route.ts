import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseClient } from '@/storage/database/supabase-client';

const SELECT_FIELDS = 'id, name, description, file_key, created_at, updated_at';

export async function GET(request: NextRequest) {
  const client = getSupabaseClient();

  const { searchParams } = new URL(request.url);
  const limit = parseInt(searchParams.get('limit') || '10', 10);
  const offset = parseInt(searchParams.get('offset') || '0', 10);

  const { data, error } = await client
    .from('tests')
    .select(SELECT_FIELDS)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    return NextResponse.json({ error: `查询失败: ${error.message}` }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function POST(request: NextRequest) {
  const client = getSupabaseClient();

  const body = await request.json();
  const { name, description, file_key } = body;

  if (!name) {
    return NextResponse.json({ error: 'name 字段必填' }, { status: 400 });
  }

  const insertData: Record<string, string | undefined> = { name, description };
  if (file_key !== undefined) insertData.file_key = file_key;

  const { data, error } = await client
    .from('tests')
    .insert(insertData)
    .select(SELECT_FIELDS);

  if (error) {
    return NextResponse.json({ error: `创建失败: ${error.message}` }, { status: 500 });
  }

  return NextResponse.json({ data: data[0] }, { status: 201 });
}

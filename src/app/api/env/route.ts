import { NextRequest, NextResponse } from 'next/server';
import { loadAllEnv } from '@/lib/env';

export async function GET(request: NextRequest) {
  loadAllEnv();

  const { searchParams } = new URL(request.url);
  const key = searchParams.get('key');

  if (!key) {
    return NextResponse.json({ error: 'key 参数必填，例如 /api/env?key=test' }, { status: 400 });
  }

  const value = process.env[key];

  if (value === undefined) {
    return NextResponse.json({ error: `环境变量 ${key} 不存在` }, { status: 404 });
  }

  return NextResponse.json({ key, value });
}

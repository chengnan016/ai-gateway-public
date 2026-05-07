import { NextRequest, NextResponse } from 'next/server';
import { S3Storage } from 'coze-coding-dev-sdk';

const storage = new S3Storage({
  endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
  accessKey: '',
  secretKey: '',
  bucketName: process.env.COZE_BUCKET_NAME,
  region: 'cn-beijing',
});

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ key: string }> }
) {
  try {
    const { key: fileKey } = await params;
    // key 在 URL 中可能是路径格式，需要 decode
    const decodedKey = decodeURIComponent(fileKey);

    const exists = await storage.fileExists({ fileKey: decodedKey });
    if (!exists) {
      return NextResponse.json({ error: '文件不存在' }, { status: 404 });
    }

    const downloadUrl = await storage.generatePresignedUrl({
      key: decodedKey,
      expireTime: 86400,
    });

    return NextResponse.json({ data: { key: decodedKey, downloadUrl } });
  } catch (err) {
    const message = err instanceof Error ? err.message : '获取下载链接失败';
    return NextResponse.json({ error: `获取下载链接失败: ${message}` }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ key: string }> }
) {
  try {
    const { key: fileKey } = await params;
    const decodedKey = decodeURIComponent(fileKey);

    const exists = await storage.fileExists({ fileKey: decodedKey });
    if (!exists) {
      return NextResponse.json({ error: '文件不存在' }, { status: 404 });
    }

    const ok = await storage.deleteFile({ fileKey: decodedKey });
    if (!ok) {
      return NextResponse.json({ error: '删除失败' }, { status: 500 });
    }

    return NextResponse.json({ data: null, message: '删除成功' });
  } catch (err) {
    const message = err instanceof Error ? err.message : '删除失败';
    return NextResponse.json({ error: `删除失败: ${message}` }, { status: 500 });
  }
}

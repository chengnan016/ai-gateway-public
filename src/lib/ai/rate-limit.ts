// ============================================================
// AI Gateway — 限流器（基于 IP + 模型的滑动窗口）
// ============================================================

/** 限流记录 */
interface RateLimitEntry {
  timestamps: number[];
}

/** 限流配置 */
interface RateLimitConfig {
  /** 窗口大小（秒） */
  windowSeconds: number;
  /** 窗口内最大请求数 */
  maxRequests: number;
}

/** 默认限流配置：每 IP 每模型，60 秒内最多 30 次请求 */
const DEFAULT_CONFIG: RateLimitConfig = {
  windowSeconds: 60,
  maxRequests: 30,
};

/** 全局限流存储（内存，进程重启清零） */
const store = new Map<string, RateLimitEntry>();

/** 定期清理过期记录（每 5 分钟） */
const CLEANUP_INTERVAL = 5 * 60 * 1000;
let lastCleanup = Date.now();

function cleanup() {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL) return;
  lastCleanup = now;

  const cutoff = now - DEFAULT_CONFIG.windowSeconds * 1000;
  for (const [key, entry] of store) {
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
    if (entry.timestamps.length === 0) {
      store.delete(key);
    }
  }
}

/**
 * 检查是否允许请求
 * @returns { allowed: boolean; remaining: number; retryAfterMs: number }
 */
export function checkRateLimit(
  clientIp: string,
  model: string,
  config: RateLimitConfig = DEFAULT_CONFIG
): { allowed: boolean; remaining: number; retryAfterMs: number } {
  cleanup();

  const key = `${clientIp}:${model}`;
  const now = Date.now();
  const windowStart = now - config.windowSeconds * 1000;

  let entry = store.get(key);
  if (!entry) {
    entry = { timestamps: [] };
    store.set(key, entry);
  }

  // 清理窗口外的记录
  entry.timestamps = entry.timestamps.filter((t) => t > windowStart);

  if (entry.timestamps.length >= config.maxRequests) {
    // 被限流，计算最早请求过期时间
    const oldestInWindow = entry.timestamps[0];
    const retryAfterMs = oldestInWindow + config.windowSeconds * 1000 - now;
    return { allowed: false, remaining: 0, retryAfterMs: Math.max(retryAfterMs, 1000) };
  }

  // 允许请求
  entry.timestamps.push(now);
  return {
    allowed: true,
    remaining: config.maxRequests - entry.timestamps.length,
    retryAfterMs: 0,
  };
}

/** 获取当前限流状态（用于响应头） */
export function getRateLimitHeaders(
  clientIp: string,
  model: string,
  config: RateLimitConfig = DEFAULT_CONFIG
): Record<string, string> {
  const key = `${clientIp}:${model}`;
  const entry = store.get(key);
  const remaining = entry
    ? Math.max(0, config.maxRequests - entry.timestamps.length)
    : config.maxRequests;

  return {
    "X-RateLimit-Limit": String(config.maxRequests),
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Reset": String(config.windowSeconds),
  };
}

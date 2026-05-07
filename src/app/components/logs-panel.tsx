'use client';

import { useCallback, useEffect, useState } from 'react';

interface RequestLog {
  id: number;
  openai_conv_id: string | null;
  provider: string;
  model: string;
  credential_id: number | null;
  status: string;
  error_message: string | null;
  duration_ms: number | null;
  client_ip: string | null;
  created_at: string;
}

interface LogStats {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  successRate: number;
  avgDurationMs: number | null;
  activeConversations: number;
  byProvider: Record<string, number>;
  byModel: Record<string, number>;
}

export function LogsPanel() {
  const [logs, setLogs] = useState<RequestLog[]>([]);
  const [stats, setStats] = useState<LogStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterProvider, setFilterProvider] = useState('');
  const [filterModel, setFilterModel] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);

  const fetchLogs = useCallback(
    async (p: number, append = false) => {
      try {
        const params = new URLSearchParams({ limit: '20', offset: String((p - 1) * 20) });
        if (filterProvider) params.set('provider', filterProvider);
        if (filterModel) params.set('model', filterModel);
        if (filterStatus) params.set('status', filterStatus);

        const res = await fetch(`/api/logs?${params}`);
        const data = await res.json();
        setLogs((prev) => (append ? [...prev, ...(data.data || [])] : data.data || []));
        setHasMore((data.data || []).length >= 20);
      } catch {
        // silent
      } finally {
        setLoading(false);
      }
    },
    [filterProvider, filterModel, filterStatus],
  );

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch('/api/logs/stats');
      const data = await res.json();
      setStats(data);
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    setPage(1);
    fetchLogs(1);
    fetchStats();
  }, [fetchLogs, fetchStats]);

  const loadMore = () => {
    const nextPage = page + 1;
    setPage(nextPage);
    fetchLogs(nextPage, true);
  };

  const statusColor = (status: string) => {
    if (status === 'success') return 'bg-green-900/30 text-green-400';
    if (status === 'error') return 'bg-red-900/30 text-red-400';
    return 'bg-yellow-900/30 text-yellow-400';
  };

  const formatDuration = (ms: number | null | undefined) => {
    if (ms === null || ms === undefined) return '-';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  };

  if (loading) return <div className="text-center py-8 text-zinc-400">加载中...</div>;

  return (
    <div className="space-y-4">
      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-3">
            <div className="text-xs text-zinc-400">总请求</div>
            <div className="text-xl font-semibold text-zinc-100">{stats.totalRequests}</div>
          </div>
          <div className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-3">
            <div className="text-xs text-zinc-400">成功率</div>
            <div className="text-xl font-semibold text-zinc-100">
              {(stats.successRate ?? 0).toFixed(1)}%
            </div>
          </div>
          <div className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-3">
            <div className="text-xs text-zinc-400">平均耗时</div>
            <div className="text-xl font-semibold text-zinc-100">
              {formatDuration(stats.avgDurationMs)}
            </div>
          </div>
          <div className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-3">
            <div className="text-xs text-zinc-400">错误数</div>
            <div className="text-xl font-semibold text-red-400">{stats.errorCount}</div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex gap-3 flex-wrap">
        <select
          value={filterProvider}
          onChange={(e) => setFilterProvider(e.target.value)}
          className="bg-zinc-700 border border-zinc-600 rounded-lg px-3 py-1.5 text-sm text-zinc-100"
        >
          <option value="">全部平台</option>
          <option value="kimi">Kimi</option>
          <option value="yuanbao">元宝</option>
        </select>
        <select
          value={filterModel}
          onChange={(e) => setFilterModel(e.target.value)}
          className="bg-zinc-700 border border-zinc-600 rounded-lg px-3 py-1.5 text-sm text-zinc-100"
        >
          <option value="">全部模型</option>
          <option value="kimi-k2">kimi-k2</option>
          <option value="kimi-k2-thinking">kimi-k2-thinking</option>
          <option value="kimi-k2-search">kimi-k2-search</option>
          <option value="yuanbao-hy3">yuanbao-hy3</option>
          <option value="yuanbao-t1">yuanbao-t1</option>
          <option value="yuanbao-t1-search">yuanbao-t1-search</option>
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="bg-zinc-700 border border-zinc-600 rounded-lg px-3 py-1.5 text-sm text-zinc-100"
        >
          <option value="">全部状态</option>
          <option value="success">成功</option>
          <option value="error">错误</option>
        </select>
        <button
          onClick={() => {
            setLoading(true);
            setPage(1);
            fetchLogs(1);
          }}
          className="px-3 py-1.5 text-sm bg-zinc-700 hover:bg-zinc-600 text-zinc-200 rounded-lg transition-colors"
        >
          刷新
        </button>
      </div>

      {/* Logs Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-700">
              <th className="text-left py-2 px-3 text-zinc-400 font-medium">时间</th>
              <th className="text-left py-2 px-3 text-zinc-400 font-medium">平台</th>
              <th className="text-left py-2 px-3 text-zinc-400 font-medium">模型</th>
              <th className="text-left py-2 px-3 text-zinc-400 font-medium">状态</th>
              <th className="text-left py-2 px-3 text-zinc-400 font-medium">耗时</th>
              <th className="text-left py-2 px-3 text-zinc-400 font-medium">会话ID</th>
              <th className="text-left py-2 px-3 text-zinc-400 font-medium">错误</th>
            </tr>
          </thead>
          <tbody>
            {logs.length === 0 && (
              <tr>
                <td colSpan={7} className="text-center py-8 text-zinc-500">
                  暂无日志
                </td>
              </tr>
            )}
            {logs.map((log) => (
              <tr key={`log-${log.id}`} className="border-b border-zinc-800 hover:bg-zinc-800/30">
                <td className="py-2 px-3 text-zinc-400 whitespace-nowrap">
                  {new Date(log.created_at).toLocaleString('zh-CN')}
                </td>
                <td className="py-2 px-3">
                  <span
                    className={`inline-flex px-1.5 py-0.5 text-xs rounded-full ${
                      log.provider === 'kimi'
                        ? 'bg-purple-900/50 text-purple-300'
                        : 'bg-green-900/50 text-green-300'
                    }`}
                  >
                    {log.provider}
                  </span>
                </td>
                <td className="py-2 px-3 text-zinc-200 font-mono text-xs">{log.model}</td>
                <td className="py-2 px-3">
                  <span className={`inline-flex px-1.5 py-0.5 text-xs rounded-full ${statusColor(log.status)}`}>
                    {log.status}
                  </span>
                </td>
                <td className="py-2 px-3 text-zinc-400 font-mono text-xs">
                  {formatDuration(log.duration_ms)}
                </td>
                <td className="py-2 px-3 text-zinc-500 font-mono text-xs max-w-[120px] truncate">
                  {log.openai_conv_id || '-'}
                </td>
                <td className="py-2 px-3 text-red-400 text-xs max-w-[200px] truncate">
                  {log.error_message || '-'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {hasMore && (
        <div className="text-center">
          <button
            onClick={loadMore}
            className="px-4 py-2 text-sm bg-zinc-700 hover:bg-zinc-600 text-zinc-200 rounded-lg transition-colors"
          >
            加载更多
          </button>
        </div>
      )}
    </div>
  );
}

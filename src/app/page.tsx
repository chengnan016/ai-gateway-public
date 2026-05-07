'use client';

import { useCallback, useEffect, useState } from 'react';
import { ToastProvider, useToast } from './components/toast';
import { CredentialsPanel } from './components/credentials-panel';
import { ConversationsPanel } from './components/conversations-panel';
import { LogsPanel } from './components/logs-panel';

interface Stats {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  successRate: number;
  avgDurationMs: number | null;
}

function Dashboard() {
  const [tab, setTab] = useState<'overview' | 'credentials' | 'conversations' | 'logs'>('overview');
  const [stats, setStats] = useState<Stats | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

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
    if (tab === 'overview') fetchStats();
  }, [tab, fetchStats, refreshKey]);

  const tabs = [
    { key: 'overview' as const, label: '概览' },
    { key: 'credentials' as const, label: '凭据' },
    { key: 'conversations' as const, label: '会话' },
    { key: 'logs' as const, label: '日志' },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Header */}
      <header className="border-b border-zinc-800 bg-zinc-900/50 backdrop-blur-sm sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center text-sm font-bold">
              AI
            </div>
            <div>
              <h1 className="text-lg font-semibold">AI Gateway</h1>
            </div>
          </div>
          <button
            onClick={() => setRefreshKey((k) => k + 1)}
            className="px-3 py-1.5 text-sm bg-zinc-700 hover:bg-zinc-600 text-zinc-200 rounded-lg transition-colors"
          >
            刷新
          </button>
        </div>
      </header>

      {/* Tabs */}
      <nav className="border-b border-zinc-800 bg-zinc-900/30">
        <div className="max-w-6xl mx-auto px-4 flex gap-1">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`px-4 py-2.5 text-sm font-medium transition-colors border-b-2 ${
                tab === t.key
                  ? 'text-blue-400 border-blue-400'
                  : 'text-zinc-400 border-transparent hover:text-zinc-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      {/* Content */}
      <main className="max-w-6xl mx-auto px-4 py-6">
        {tab === 'overview' && (
          <div className="space-y-6">
            {/* Quick Stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <StatCard
                title="总请求"
                value={stats?.totalRequests != null ? String(stats.totalRequests) : '-'}
                subtitle="全部请求次数"
              />
              <StatCard
                title="成功率"
                value={stats?.successRate != null ? `${(stats.successRate ?? 0).toFixed(1)}%` : '-'}
                subtitle={`${stats?.successCount ?? 0} 成功 / ${stats?.errorCount ?? 0} 失败`}
              />
              <StatCard
                title="平均耗时"
                value={
                  stats?.avgDurationMs
                    ? stats.avgDurationMs < 1000
                      ? `${Math.round(stats.avgDurationMs)}ms`
                      : `${(stats.avgDurationMs / 1000).toFixed(1)}s`
                    : '-'
                }
                subtitle="请求响应时间"
              />
              <StatCard
                title="服务状态"
                value="运行中"
                subtitle="所有服务正常"
                valueColor="text-green-400"
              />
            </div>

            {/* Quick Actions */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <QuickAction
                title="凭据管理"
                description="添加、编辑、测试平台凭据"
                onClick={() => setTab('credentials')}
              />
              <QuickAction
                title="会话列表"
                description="查看对话历史和会话映射"
                onClick={() => setTab('conversations')}
              />
              <QuickAction
                title="请求日志"
                description="查看请求记录和统计详情"
                onClick={() => setTab('logs')}
              />
            </div>

            {/* Recent Logs */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-semibold text-zinc-100">最近请求</h2>
                <button
                  onClick={() => setTab('logs')}
                  className="text-sm text-blue-400 hover:text-blue-300"
                >
                  查看全部 →
                </button>
              </div>
              <RecentLogs key={refreshKey} />
            </div>
          </div>
        )}

        {tab === 'credentials' && <CredentialsPanel refreshKey={refreshKey} />}
        {tab === 'conversations' && <ConversationsPanel refreshKey={refreshKey} />}
        {tab === 'logs' && <LogsPanel />}
      </main>
    </div>
  );
}

function StatCard({
  title,
  value,
  subtitle,
  valueColor = 'text-zinc-100',
}: {
  title: string;
  value: string;
  subtitle: string;
  valueColor?: string;
}) {
  return (
    <div className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-4">
      <div className="text-xs text-zinc-400 mb-1">{title}</div>
      <div className={`text-2xl font-semibold ${valueColor}`}>{value}</div>
      <div className="text-xs text-zinc-500 mt-1">{subtitle}</div>
    </div>
  );
}

function QuickAction({
  title,
  description,
  onClick,
}: {
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="text-left bg-zinc-800/50 border border-zinc-700 rounded-xl p-4 hover:bg-zinc-800 hover:border-zinc-600 transition-colors"
    >
      <div className="font-medium text-zinc-100">{title}</div>
      <div className="text-sm text-zinc-400 mt-1">{description}</div>
    </button>
  );
}

function RecentLogs() {
  const [logs, setLogs] = useState<Array<{
    id: number;
    provider: string;
    model: string;
    status: string;
    duration_ms: number | null;
    created_at: string;
    error_message: string | null;
  }> | null>(null);

  useEffect(() => {
    fetch('/api/logs?limit=5')
      .then((r) => r.json())
      .then((data) => setLogs(data.data || []))
      .catch(() => setLogs([]));
  }, []);

  if (!logs) return <div className="text-center py-4 text-zinc-400 text-sm">加载中...</div>;
  if (logs.length === 0) return <div className="text-center py-4 text-zinc-500 text-sm">暂无请求记录</div>;

  return (
    <div className="space-y-2">
      {logs.map((log) => (
        <div
          key={`dashboard-log-${log.id}`}
          className="flex items-center gap-3 bg-zinc-800/30 border border-zinc-800 rounded-lg px-4 py-2.5 text-sm"
        >
          <span
            className={`inline-flex items-center w-2 h-2 rounded-full ${
              log.status === 'success' ? 'bg-green-400' : 'bg-red-400'
            }`}
          />
          <span
            className={`inline-flex px-1.5 py-0.5 text-xs rounded-full ${
              log.provider === 'kimi'
                ? 'bg-purple-900/50 text-purple-300'
                : 'bg-green-900/50 text-green-300'
            }`}
          >
            {log.provider}
          </span>
          <span className="text-zinc-300 font-mono text-xs">{log.model}</span>
          <span className="text-zinc-500 text-xs">
            {log.duration_ms ? (log.duration_ms < 1000 ? `${log.duration_ms}ms` : `${(log.duration_ms / 1000).toFixed(1)}s`) : '-'}
          </span>
          {log.error_message && (
            <span className="text-red-400 text-xs truncate max-w-[200px]">
              {log.error_message}
            </span>
          )}
          <span className="text-zinc-600 text-xs ml-auto">
            {new Date(log.created_at).toLocaleString('zh-CN')}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function Page() {
  return (
    <ToastProvider>
      <Dashboard />
    </ToastProvider>
  );
}

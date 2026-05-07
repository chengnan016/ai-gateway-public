'use client';

import { useCallback, useEffect, useState } from 'react';
import { useToast } from './toast';

interface Credential {
  id: number;
  provider: string;
  label: string;
  credentials: Record<string, string>;
  is_active: boolean;
  platform_user_id: string | null;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

interface Props {
  refreshKey: number;
}

export function CredentialsPanel({ refreshKey }: Props) {
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [formProvider, setFormProvider] = useState('kimi');
  const [formLabel, setFormLabel] = useState('');
  const [formCreds, setFormCreds] = useState<Record<string, string>>({});
  const [testingId, setTestingId] = useState<number | null>(null);
  const [testResult, setTestResult] = useState<Record<number, { valid: boolean; message: string }>>({});
  const { toast } = useToast();

  const fetchCredentials = useCallback(async () => {
    try {
      const res = await fetch('/api/credentials');
      const data = await res.json();
      setCredentials(data.data || []);
    } catch {
      toast('获取凭据列表失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchCredentials();
  }, [fetchCredentials, refreshKey]);

  const providerFields: Record<string, { label: string; fields: { key: string; label: string; placeholder: string }[] }> = {
    kimi: {
      label: 'Kimi',
      fields: [
        { key: 'access_token', label: 'Access Token', placeholder: 'eyJ...' },
        { key: 'refresh_token', label: 'Refresh Token', placeholder: 'eyJ...' },
      ],
    },
    yuanbao: {
      label: '元宝',
      fields: [
        { key: 'hy_token', label: 'hy_token', placeholder: '8tE8...' },
        { key: 'hy_user', label: 'hy_user', placeholder: 'd836...' },
      ],
    },
  };

  const handleSubmit = async () => {
    try {
      const body: Record<string, unknown> = {
        provider: formProvider,
        credentials: formCreds,
      };
      if (formLabel) body.label = formLabel;

      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await res.json();
      if (!res.ok) {
        toast(data.error?.message || '添加失败', 'error');
        return;
      }

      const actionText = data.action === 'updated' ? '更新' : '添加';
      toast(`凭据${actionText}成功 (${data.data?.label || formProvider})`, 'success');
      setShowForm(false);
      resetForm();
      fetchCredentials();
    } catch {
      toast('请求失败', 'error');
    }
  };

  const handleEdit = async () => {
    if (!editId) return;
    try {
      const body: Record<string, unknown> = {};
      if (formLabel) body.label = formLabel;
      if (Object.keys(formCreds).length > 0) body.credentials = formCreds;

      const res = await fetch(`/api/credentials/${editId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        toast(data.error?.message || '更新失败', 'error');
        return;
      }

      toast('凭据更新成功', 'success');
      setEditId(null);
      resetForm();
      fetchCredentials();
    } catch {
      toast('请求失败', 'error');
    }
  };

  const handleToggleActive = async (cred: Credential) => {
    try {
      const res = await fetch(`/api/credentials/${cred.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !cred.is_active }),
      });

      if (!res.ok) {
        toast('操作失败', 'error');
        return;
      }

      toast(`凭据已${cred.is_active ? '禁用' : '启用'}`, 'success');
      fetchCredentials();
    } catch {
      toast('请求失败', 'error');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      const res = await fetch(`/api/credentials/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        toast('删除失败', 'error');
        return;
      }
      toast('凭据已删除', 'success');
      fetchCredentials();
    } catch {
      toast('请求失败', 'error');
    }
  };

  const handleTest = async (id: number) => {
    setTestingId(id);
    setTestResult((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const res = await fetch(`/api/credentials/${id}/test`);
      const data = await res.json();
      setTestResult((prev) => ({
        ...prev,
        [id]: {
          valid: data.valid,
          message: data.valid
            ? `用户: ${data.nickname || data.platform_user_id || '未知'}`
            : data.error || '验证失败',
        },
      }));
    } catch {
      setTestResult((prev) => ({ ...prev, [id]: { valid: false, message: '请求失败' } }));
    } finally {
      setTestingId(null);
    }
  };

  const handleHealthCheck = async () => {
    try {
      const res = await fetch('/api/credentials/health-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      toast(data.message || '健康检查完成', data.ok ? 'success' : 'error');
      fetchCredentials();
    } catch {
      toast('健康检查失败', 'error');
    }
  };

  const resetForm = () => {
    setFormProvider('kimi');
    setFormLabel('');
    setFormCreds({});
  };

  const startEdit = (cred: Credential) => {
    setEditId(cred.id);
    setFormProvider(cred.provider);
    setFormLabel(cred.label);
    setFormCreds({});
    setShowForm(false);
  };

  const startAdd = () => {
    setShowForm(true);
    setEditId(null);
    resetForm();
  };

  if (loading) return <div className="text-center py-8 text-zinc-400">加载中...</div>;

  const activeCount = credentials.filter((c) => c.is_active).length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">凭据管理</h2>
          <p className="text-sm text-zinc-400">
            共 {credentials.length} 个凭据，{activeCount} 个可用
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleHealthCheck}
            className="px-3 py-1.5 text-sm bg-zinc-700 hover:bg-zinc-600 text-zinc-200 rounded-lg transition-colors"
          >
            健康检查
          </button>
          <button
            onClick={startAdd}
            className="px-3 py-1.5 text-sm bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors"
          >
            + 添加凭据
          </button>
        </div>
      </div>

      {/* Add/Edit Form */}
      {(showForm || editId) && (
        <div className="bg-zinc-800/50 border border-zinc-700 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-medium text-zinc-200">
            {editId ? '编辑凭据' : '添加凭据'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">平台</label>
              <select
                value={formProvider}
                onChange={(e) => {
                  setFormProvider(e.target.value);
                  setFormCreds({});
                }}
                disabled={!!editId}
                className="w-full bg-zinc-700 border border-zinc-600 rounded-lg px-3 py-2 text-sm text-zinc-100 disabled:opacity-50"
              >
                {Object.entries(providerFields).map(([key, val]) => (
                  <option key={key} value={key}>
                    {val.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                标签{!editId && '（可选，自动取昵称）'}
              </label>
              <input
                value={formLabel}
                onChange={(e) => setFormLabel(e.target.value)}
                placeholder="账号备注"
                className="w-full bg-zinc-700 border border-zinc-600 rounded-lg px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {providerFields[formProvider]?.fields.map((field) => (
              <div key={field.key}>
                <label className="block text-xs text-zinc-400 mb-1">{field.label}</label>
                <input
                  value={formCreds[field.key] || ''}
                  onChange={(e) =>
                    setFormCreds((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  placeholder={field.placeholder}
                  type="password"
                  className="w-full bg-zinc-700 border border-zinc-600 rounded-lg px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 font-mono"
                />
              </div>
            ))}
          </div>
          <div className="flex gap-2 justify-end">
            <button
              onClick={() => {
                setShowForm(false);
                setEditId(null);
                resetForm();
              }}
              className="px-3 py-1.5 text-sm bg-zinc-700 hover:bg-zinc-600 text-zinc-200 rounded-lg transition-colors"
            >
              取消
            </button>
            <button
              onClick={editId ? handleEdit : handleSubmit}
              className="px-3 py-1.5 text-sm bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors"
            >
              {editId ? '保存' : '添加'}
            </button>
          </div>
        </div>
      )}

      {/* Credentials List */}
      <div className="space-y-2">
        {credentials.length === 0 && (
          <div className="text-center py-8 text-zinc-500">暂无凭据</div>
        )}
        {credentials.map((cred) => (
          <div
            key={`cred-${cred.id}`}
            className={`border rounded-xl p-4 transition-colors ${
              cred.is_active
                ? 'bg-zinc-800/50 border-zinc-700'
                : 'bg-zinc-900/50 border-zinc-800 opacity-60'
            }`}
          >
            <div className="flex items-start justify-between">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${
                      cred.provider === 'kimi'
                        ? 'bg-purple-900/50 text-purple-300'
                        : 'bg-green-900/50 text-green-300'
                    }`}
                  >
                    {cred.provider === 'kimi' ? 'Kimi' : '元宝'}
                  </span>
                  <span className="font-medium text-zinc-100 truncate">
                    {cred.label}
                  </span>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 text-xs rounded-full ${
                      cred.is_active
                        ? 'bg-green-900/30 text-green-400'
                        : 'bg-red-900/30 text-red-400'
                    }`}
                  >
                    {cred.is_active ? '可用' : '禁用'}
                  </span>
                  {cred.platform_user_id && (
                    <span className="text-xs text-zinc-500 font-mono">
                      {cred.platform_user_id.slice(0, 8)}...
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs text-zinc-500 flex gap-4">
                  <span>ID: {cred.id}</span>
                  {cred.last_used_at && (
                    <span>
                      最后使用: {new Date(cred.last_used_at).toLocaleString('zh-CN')}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1 ml-4">
                <button
                  onClick={() => handleTest(cred.id)}
                  disabled={testingId === cred.id}
                  className="px-2 py-1 text-xs bg-zinc-700 hover:bg-zinc-600 text-zinc-300 rounded transition-colors disabled:opacity-50"
                >
                  {testingId === cred.id ? '测试中...' : '测试'}
                </button>
                <button
                  onClick={() => startEdit(cred)}
                  className="px-2 py-1 text-xs bg-zinc-700 hover:bg-zinc-600 text-zinc-300 rounded transition-colors"
                >
                  编辑
                </button>
                <button
                  onClick={() => handleToggleActive(cred)}
                  className={`px-2 py-1 text-xs rounded transition-colors ${
                    cred.is_active
                      ? 'bg-yellow-900/50 hover:bg-yellow-900/70 text-yellow-300'
                      : 'bg-green-900/50 hover:bg-green-900/70 text-green-300'
                  }`}
                >
                  {cred.is_active ? '禁用' : '启用'}
                </button>
                <button
                  onClick={() => handleDelete(cred.id)}
                  className="px-2 py-1 text-xs bg-red-900/50 hover:bg-red-900/70 text-red-300 rounded transition-colors"
                >
                  删除
                </button>
              </div>
            </div>
            {/* Test Result */}
            {testResult[cred.id] && (
              <div
                className={`mt-2 text-xs px-3 py-1.5 rounded-lg ${
                  testResult[cred.id].valid
                    ? 'bg-green-900/20 text-green-400'
                    : 'bg-red-900/20 text-red-400'
                }`}
              >
                {testResult[cred.id].valid ? '✓ ' : '✗ '}
                {testResult[cred.id].message}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

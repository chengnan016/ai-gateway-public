"use client";

import { useEffect, useState, useCallback } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

// ---- 类型 ----
interface Stats {
  period: string;
  totalRequests: number;
  successCount: number;
  errorCount: number;
  successRate: number;
  avgDurationMs: number;
  activeConversations: number;
  byProvider: Record<string, number>;
  byModel: Record<string, number>;
}

interface Credential {
  id: number;
  provider: string;
  platform_user_id: string | null;
  label: string | null;
  credentials: Record<string, string>;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

interface Conversation {
  id: number;
  openai_conv_id: string;
  provider: string;
  platform_conv_id: string;
  model: string;
  credential_id: number | null;
  message_count: number;
  created_at: string;
  updated_at: string;
}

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

// ---- 工具 ----
function fmtDate(s: string) {
  return new Date(s).toLocaleString("zh-CN");
}
function fmtDuration(ms: number | null) {
  if (ms == null) return "-";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export default function Dashboard() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [logs, setLogs] = useState<RequestLog[]>([]);
  const [loading, setLoading] = useState(true);

  // 添加凭据对话框
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addForm, setAddForm] = useState({ provider: "kimi", label: "", credentials: "" });
  const [addStatus, setAddStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [addMessage, setAddMessage] = useState("");

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [statsRes, credRes, convRes, logsRes] = await Promise.all([
        fetch("/api/logs/stats?hours=24"),
        fetch("/api/credentials"),
        fetch("/api/conversations?limit=50"),
        fetch("/api/logs?limit=50"),
      ]);
      if (statsRes.ok) setStats(await statsRes.json());
      if (credRes.ok) { const d = await credRes.json(); setCredentials(d.data || []); }
      if (convRes.ok) { const d = await convRes.json(); setConversations(d.data || []); }
      if (logsRes.ok) { const d = await logsRes.json(); setLogs(d.data || []); }
    } catch (err) {
      console.error("Failed to fetch dashboard data:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleDeleteCred = async (id: number) => {
    if (!confirm("确认删除此凭据？")) return;
    await fetch(`/api/credentials/${id}`, { method: "DELETE" });
    fetchAll();
  };

  const handleTestCred = async (id: number) => {
    const res = await fetch(`/api/credentials/${id}/test`);
    const data = await res.json();
    alert(data.valid ? `可用 - 用户: ${data.nickname || data.platform_user_id}` : `不可用 - ${data.error}`);
  };

  const handleHealthCheck = async () => {
    const res = await fetch("/api/credentials/health-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const data = await res.json();
    alert(data.ok ? "所有凭据可用" : `有问题: ${JSON.stringify(data.results?.filter((r: { ok: boolean }) => !r.ok))}`);
    fetchAll();
  };

  const handleAddCred = async () => {
    setAddStatus("loading");
    setAddMessage("");
    try {
      const credObj = JSON.parse(addForm.credentials);
      const res = await fetch("/api/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: addForm.provider, label: addForm.label || undefined, credentials: credObj }),
      });
      const data = await res.json();
      if (res.ok) {
        setAddStatus("success");
        setAddMessage(`凭据已${data.action === "updated" ? "更新" : "创建"} (id: ${data.id})`);
        setTimeout(() => { setAddDialogOpen(false); setAddStatus("idle"); fetchAll(); }, 1000);
      } else {
        setAddStatus("error");
        setAddMessage(data.error || "添加失败");
      }
    } catch (err) {
      setAddStatus("error");
      setAddMessage("凭据 JSON 格式错误");
    }
  };

  if (loading && !stats) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Spinner className="size-8" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      {/* 顶部导航 */}
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-7xl items-center px-4">
          <h1 className="text-lg font-semibold">AI Gateway</h1>
          <span className="ml-2 text-sm text-muted-foreground">管理后台</span>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={handleHealthCheck}>
              健康检查
            </Button>
            <Button variant="outline" size="sm" onClick={fetchAll}>
              刷新
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl p-4 space-y-6">
        {/* 统计卡片 */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>24h 请求数</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{stats?.totalRequests ?? 0}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>成功率</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{stats?.successRate ?? 0}%</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>平均耗时</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{fmtDuration(stats?.avgDurationMs ?? null)}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>活跃会话</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{stats?.activeConversations ?? 0}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>错误数</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-destructive">{stats?.errorCount ?? 0}</div>
            </CardContent>
          </Card>
        </div>

        {/* 模型分布 */}
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">按平台分布</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {stats?.byProvider && Object.entries(stats.byProvider).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between">
                    <span className="text-sm">{k}</span>
                    <Badge variant="secondary">{v}</Badge>
                  </div>
                ))}
                {(!stats?.byProvider || Object.keys(stats.byProvider).length === 0) && (
                  <p className="text-sm text-muted-foreground">暂无数据</p>
                )}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">按模型分布</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {stats?.byModel && Object.entries(stats.byModel).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between">
                    <span className="text-sm font-mono">{k}</span>
                    <Badge variant="secondary">{v}</Badge>
                  </div>
                ))}
                {(!stats?.byModel || Object.keys(stats.byModel).length === 0) && (
                  <p className="text-sm text-muted-foreground">暂无数据</p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* 标签页 */}
        <Tabs defaultValue="credentials">
          <TabsList>
            <TabsTrigger value="credentials">凭据管理</TabsTrigger>
            <TabsTrigger value="conversations">会话列表</TabsTrigger>
            <TabsTrigger value="logs">请求日志</TabsTrigger>
          </TabsList>

          {/* 凭据管理 */}
          <TabsContent value="credentials" className="space-y-4">
            <div className="flex justify-end">
              <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm">添加凭据</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>添加凭据</DialogTitle>
                    <DialogDescription>
                      凭据将通过平台接口验证，无效凭据将被拒绝。Kimi 必填: access_token, refresh_token；元宝必填: hy_token, hy_user。
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-3">
                    <div>
                      <label className="text-sm font-medium">平台</label>
                      <select
                        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                        value={addForm.provider}
                        onChange={(e) => setAddForm((f) => ({ ...f, provider: e.target.value }))}
                      >
                        <option value="kimi">Kimi</option>
                        <option value="yuanbao">元宝</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-sm font-medium">标签（可选）</label>
                      <Input
                        placeholder="给凭据起个名字"
                        value={addForm.label}
                        onChange={(e) => setAddForm((f) => ({ ...f, label: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="text-sm font-medium">凭据 JSON</label>
                      <textarea
                        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm font-mono min-h-[100px]"
                        placeholder={addForm.provider === "kimi"
                          ? '{"access_token":"...", "refresh_token":"..."}'
                          : '{"hy_token":"...", "hy_user":"..."}'}
                        value={addForm.credentials}
                        onChange={(e) => setAddForm((f) => ({ ...f, credentials: e.target.value }))}
                      />
                    </div>
                    {addMessage && (
                      <p className={`text-sm ${addStatus === "error" ? "text-destructive" : "text-green-600"}`}>
                        {addMessage}
                      </p>
                    )}
                  </div>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline" size="sm">取消</Button>
                    </DialogClose>
                    <Button size="sm" onClick={handleAddCred} disabled={addStatus === "loading"}>
                      {addStatus === "loading" ? <Spinner className="size-4 mr-1" /> : null}
                      确认添加
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">ID</TableHead>
                      <TableHead>平台</TableHead>
                      <TableHead>标签</TableHead>
                      <TableHead>平台用户</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead>最后使用</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {credentials.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-mono">{c.id}</TableCell>
                        <TableCell>
                          <Badge variant={c.provider === "kimi" ? "default" : "secondary"}>
                            {c.provider}
                          </Badge>
                        </TableCell>
                        <TableCell>{c.label || "-"}</TableCell>
                        <TableCell className="font-mono text-xs max-w-[120px] truncate">{c.platform_user_id || "-"}</TableCell>
                        <TableCell>
                          <Badge variant={c.is_active ? "default" : "destructive"}>
                            {c.is_active ? "活跃" : "禁用"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{c.last_used_at ? fmtDate(c.last_used_at) : "-"}</TableCell>
                        <TableCell className="text-right space-x-1">
                          <Button variant="ghost" size="sm" onClick={() => handleTestCred(c.id)}>测试</Button>
                          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => handleDeleteCred(c.id)}>删除</Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {credentials.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center text-muted-foreground py-8">暂无凭据</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 会话列表 */}
          <TabsContent value="conversations">
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>会话 ID</TableHead>
                      <TableHead>平台</TableHead>
                      <TableHead>模型</TableHead>
                      <TableHead>消息数</TableHead>
                      <TableHead>凭据 ID</TableHead>
                      <TableHead>创建时间</TableHead>
                      <TableHead>最后活跃</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {conversations.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-mono text-xs max-w-[140px] truncate" title={c.openai_conv_id}>{c.openai_conv_id}</TableCell>
                        <TableCell>
                          <Badge variant={c.provider === "kimi" ? "default" : "secondary"}>{c.provider}</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{c.model}</TableCell>
                        <TableCell>{c.message_count}</TableCell>
                        <TableCell>{c.credential_id ?? "-"}</TableCell>
                        <TableCell className="text-xs">{fmtDate(c.created_at)}</TableCell>
                        <TableCell className="text-xs">{fmtDate(c.updated_at)}</TableCell>
                      </TableRow>
                    ))}
                    {conversations.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center text-muted-foreground py-8">暂无会话</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 请求日志 */}
          <TabsContent value="logs">
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">ID</TableHead>
                      <TableHead>时间</TableHead>
                      <TableHead>模型</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead>耗时</TableHead>
                      <TableHead>会话 ID</TableHead>
                      <TableHead>错误信息</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="font-mono">{l.id}</TableCell>
                        <TableCell className="text-xs">{fmtDate(l.created_at)}</TableCell>
                        <TableCell className="font-mono text-xs">{l.model}</TableCell>
                        <TableCell>
                          <Badge variant={l.status === "success" ? "default" : "destructive"}>
                            {l.status}
                          </Badge>
                        </TableCell>
                        <TableCell>{fmtDuration(l.duration_ms)}</TableCell>
                        <TableCell className="font-mono text-xs max-w-[120px] truncate" title={l.openai_conv_id ?? ""}>{l.openai_conv_id || "-"}</TableCell>
                        <TableCell className="text-xs text-destructive max-w-[200px] truncate" title={l.error_message ?? ""}>{l.error_message || "-"}</TableCell>
                      </TableRow>
                    ))}
                    {logs.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center text-muted-foreground py-8">暂无日志</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}

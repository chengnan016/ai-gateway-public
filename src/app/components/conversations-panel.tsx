'use client';

import { useCallback, useEffect, useState } from 'react';
import { useToast } from './toast';

interface Conversation {
  id: number;
  openai_conv_id: string;
  provider: string;
  platform_conv_id: string;
  model: string;
  credential_id: number;
  message_count: number;
  created_at: string;
  updated_at: string;
}

interface HistoryMessage {
  role: string;
  content: string;
  reasoning_content?: string;
  created_at?: number;
}

interface Props {
  refreshKey: number;
}

export function ConversationsPanel({ refreshKey }: Props) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, HistoryMessage[]>>({});
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const { toast } = useToast();

  const fetchConversations = useCallback(
    async (p: number, append = false) => {
      try {
        const offset = (p - 1) * 20;
        const res = await fetch(`/api/conversations?limit=20&offset=${offset}`);
        const data = await res.json();
        setConversations((prev) => (append ? [...prev, ...(data.data || [])] : data.data || []));
        setHasMore((data.data || []).length >= 20);
      } catch {
        toast('获取会话列表失败', 'error');
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    fetchConversations(1);
  }, [fetchConversations, refreshKey]);

  const loadMore = () => {
    const nextPage = page + 1;
    setPage(nextPage);
    fetchConversations(nextPage, true);
  };

  const toggleExpand = async (convId: string) => {
    if (expandedId === convId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(convId);

    if (messages[convId]) return;

    setLoadingMessages(true);
    try {
      const res = await fetch(`/api/conversations/${convId}/messages`);
      const data = await res.json();
      setMessages((prev) => ({ ...prev, [convId]: data.messages || [] }));
    } catch {
      toast('获取对话历史失败', 'error');
    } finally {
      setLoadingMessages(false);
    }
  };

  if (loading) return <div className="text-center py-8 text-zinc-400">加载中...</div>;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-zinc-100">会话列表</h2>
        <p className="text-sm text-zinc-400">共 {conversations.length} 个会话</p>
      </div>

      <div className="space-y-2">
        {conversations.length === 0 && (
          <div className="text-center py-8 text-zinc-500">暂无会话</div>
        )}
        {conversations.map((conv) => (
          <div
            key={`conv-${conv.id}`}
            className="border border-zinc-700 rounded-xl overflow-hidden"
          >
            <button
              onClick={() => toggleExpand(conv.openai_conv_id)}
              className="w-full text-left p-4 bg-zinc-800/50 hover:bg-zinc-800 transition-colors"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${
                      conv.provider === 'kimi'
                        ? 'bg-purple-900/50 text-purple-300'
                        : 'bg-green-900/50 text-green-300'
                    }`}
                  >
                    {conv.provider === 'kimi' ? 'Kimi' : '元宝'}
                  </span>
                  <span className="text-xs text-zinc-400 font-mono">
                    {conv.model}
                  </span>
                  <span className="text-xs text-zinc-500 font-mono truncate">
                    {conv.openai_conv_id}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs text-zinc-500 ml-4">
                  <span>{conv.message_count} 条消息</span>
                  <span>{new Date(conv.created_at).toLocaleString('zh-CN')}</span>
                  <span className="text-zinc-400">
                    {expandedId === conv.openai_conv_id ? '▼' : '▶'}
                  </span>
                </div>
              </div>
            </button>

            {expandedId === conv.openai_conv_id && (
              <div className="border-t border-zinc-700 bg-zinc-900/50 p-4 space-y-3">
                {loadingMessages ? (
                  <div className="text-sm text-zinc-400 text-center py-4">加载消息中...</div>
                ) : (messages[conv.openai_conv_id] || []).length === 0 ? (
                  <div className="text-sm text-zinc-500 text-center py-4">暂无消息记录</div>
                ) : (
                  (messages[conv.openai_conv_id] || []).map((msg, i) => (
                    <div key={i} className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs font-medium px-1.5 py-0.5 rounded ${
                            msg.role === 'user'
                              ? 'bg-blue-900/30 text-blue-300'
                              : 'bg-zinc-700 text-zinc-300'
                          }`}
                        >
                          {msg.role === 'user' ? '用户' : 'AI'}
                        </span>
                        {msg.created_at && (
                          <span className="text-xs text-zinc-600">
                            {new Date(msg.created_at * 1000).toLocaleString('zh-CN')}
                          </span>
                        )}
                      </div>
                      {msg.reasoning_content && (
                        <div className="text-xs text-zinc-500 bg-zinc-800/50 rounded-lg p-2 whitespace-pre-wrap border-l-2 border-zinc-600">
                          {msg.reasoning_content}
                        </div>
                      )}
                      {msg.content && (
                        <div className="text-sm text-zinc-200 whitespace-pre-wrap">
                          {msg.content}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        ))}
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

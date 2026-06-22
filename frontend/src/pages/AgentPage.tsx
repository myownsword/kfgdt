import { createSignal, createEffect, For, Show } from 'solid-js';
import { api, STATUS_LABELS, PRIORITY_LABELS, STATUS_FLOW, formatDate, formatSize, type Ticket, type TimelineEntry, type Attachment, type User, type TicketStatus, type TicketPriority } from '../api';

type Tab = 'list' | 'detail';
type TimelineTab = 'all' | 'public' | 'internal';

export default function AgentPage() {
  const [tab, setTab] = createSignal<Tab>('list');
  const [statusFilter, setStatusFilter] = createSignal('');
  const [assignFilter, setAssignFilter] = createSignal('all');
  const [priorityFilter, setPriorityFilter] = createSignal('');
  const [tickets, setTickets] = createSignal<Ticket[]>([]);
  const [users, setUsers] = createSignal<User[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal('');

  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [detail, setDetail] = createSignal<{ ticket: Ticket; timeline: TimelineEntry[]; attachments: Attachment[] } | null>(null);
  const [timelineTab, setTimelineTab] = createSignal<TimelineTab>('all');
  const [noteContent, setNoteContent] = createSignal('');
  const [noteInternal, setNoteInternal] = createSignal(true);

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [ts, us] = await Promise.all([
        api.listTickets({ status: statusFilter(), assigned: assignFilter(), priority: priorityFilter() }),
        api.listUsers(),
      ]);
      setTickets(ts);
      setUsers(us.filter(u => u.role === 'agent'));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  createEffect(() => { loadData(); });

  async function openDetail(id: string) {
    setSelectedId(id);
    try {
      const d = await api.getTicket(id);
      setDetail(d);
      setTab('detail');
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function handleAssign(userId: string | null) {
    if (!detail()) return;
    const u = users().find(x => x.id === userId);
    try {
      await api.assignTicket(detail()!.ticket.id, { assigned_to: userId, assignee_name: u?.name || null });
      await refreshDetail();
    } catch (e: any) { setError(e.message); }
  }

  async function handlePriority(p: TicketPriority) {
    if (!detail()) return;
    try {
      await api.setPriority(detail()!.ticket.id, p);
      await refreshDetail();
    } catch (e: any) { setError(e.message); }
  }

  async function handleStatus(s: TicketStatus) {
    if (!detail()) return;
    try {
      await api.setStatus(detail()!.ticket.id, s);
      await refreshDetail();
      await loadData();
    } catch (e: any) { setError(e.message); }
  }

  async function handleAddNote() {
    if (!detail() || !noteContent().trim()) return;
    try {
      await api.addNote(detail()!.ticket.id, { content: noteContent(), is_internal: noteInternal() });
      setNoteContent('');
      await refreshDetail();
    } catch (e: any) { setError(e.message); }
  }

  async function refreshDetail() {
    if (!detail()) return;
    const d = await api.getTicket(detail()!.ticket.id);
    setDetail(d);
  }

  function filteredTimeline() {
    if (!detail()) return [];
    if (timelineTab() === 'public') return detail()!.timeline.filter(t => !t.is_internal);
    if (timelineTab() === 'internal') return detail()!.timeline.filter(t => t.is_internal);
    return detail()!.timeline;
  }

  function availableStatuses() {
    if (!detail()) return [] as TicketStatus[];
    return STATUS_FLOW[detail()!.ticket.status];
  }

  return (
    <div>
      {error && <div class="alert alert-error">{error}</div>}

      {tab() === 'list' && (
        <div class="card">
          <h2>📋 工单列表</h2>
          <div class="filters">
            <div class="form-group">
              <label>状态筛选</label>
              <select value={statusFilter()} onChange={e => setStatusFilter(e.target.value)}>
                <option value="">全部状态</option>
                <For each={Object.entries(STATUS_LABELS)}>{([k, v]) => <option value={k}>{v}</option>}</For>
              </select>
            </div>
            <div class="form-group">
              <label>负责人筛选</label>
              <select value={assignFilter()} onChange={e => setAssignFilter(e.target.value)}>
                <option value="all">全部</option>
                <option value="unassigned">未分配</option>
                <For each={users()}>{u => <option value={u.id}>{u.name}</option>}</For>
              </select>
            </div>
            <div class="form-group">
              <label>优先级筛选</label>
              <select value={priorityFilter()} onChange={e => setPriorityFilter(e.target.value)}>
                <option value="">全部优先级</option>
                <For each={Object.entries(PRIORITY_LABELS)}>{([k, v]) => <option value={k}>{v}</option>}</For>
              </select>
            </div>
            <button class="btn btn-primary" onClick={loadData}>🔄 刷新</button>
          </div>

          <Show when={loading()}>
            <div class="empty-state">加载中...</div>
          </Show>
          <Show when={!loading() && tickets().length === 0}>
            <div class="empty-state">
              <div style="font-size: 48px;">📭</div>
              <p>暂无工单</p>
            </div>
          </Show>
          <Show when={!loading() && tickets().length > 0}>
            <table>
              <thead>
                <tr>
                  <th>查询码</th>
                  <th>标题</th>
                  <th>状态</th>
                  <th>优先级</th>
                  <th>负责人</th>
                  <th>提交时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <For each={tickets()}>
                  {t => (
                    <tr class="clickable" onClick={() => openDetail(t.id)}>
                      <td><code style="background:#f5f7fa; padding:2px 6px; border-radius:4px;">{t.query_code}</code></td>
                      <td>{t.title}</td>
                      <td>
                        <div class="tag-list">
                          <span class={`badge badge-${t.status}`}>{STATUS_LABELS[t.status]}</span>
                          {t.is_overdue && <span class="badge badge-overdue">超时</span>}
                        </div>
                      </td>
                      <td><span class={`badge badge-${t.priority}`}>{PRIORITY_LABELS[t.priority]}</span></td>
                      <td>{t.assignee_name || <span style="color:#909399;">未分配</span>}</td>
                      <td>{formatDate(t.created_at)}</td>
                      <td><button class="btn btn-secondary btn-sm" onClick={e => { e.stopPropagation(); openDetail(t.id); }}>查看</button></td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </Show>
        </div>
      )}

      {tab() === 'detail' && detail() && (
        <div>
          <button class="btn btn-secondary btn-sm" style="margin-bottom: 16px;" onClick={() => { setTab('list'); setDetail(null); setSelectedId(null); }}>← 返回列表</button>
          <div class="card">
            <h2>
              工单详情
              <span style="margin-left: 12px;">
                <code style="background:#f5f7fa; padding:2px 6px; border-radius:4px; font-size: 14px;">{detail()!.ticket.query_code}</code>
              </span>
              {detail()!.ticket.is_overdue && <span class="badge badge-overdue" style="margin-left: 12px;">超时未响应</span>}
            </h2>

            <div class="grid-2">
              <div>
                <div class="detail-row"><label>标题</label><div>{detail()!.ticket.title}</div></div>
                <div class="detail-row"><label>描述</label><div>{detail()!.ticket.description}</div></div>
                <div class="detail-row"><label>联系邮箱</label><div>{detail()!.ticket.contact_email}</div></div>
                <div class="detail-row"><label>提交时间</label><div>{formatDate(detail()!.ticket.created_at)}</div></div>
              </div>
              <div>
                <div class="detail-row">
                  <label>状态</label>
                  <div>
                    <span class={`badge badge-${detail()!.ticket.status}`} style="margin-right: 8px;">{STATUS_LABELS[detail()!.ticket.status]}</span>
                    <select value="" onChange={e => handleStatus(e.target.value as TicketStatus)}>
                      <option value="">流转状态→</option>
                      <For each={availableStatuses()}>{s => <option value={s}>{STATUS_LABELS[s]}</option>}</For>
                    </select>
                  </div>
                </div>
                <div class="detail-row">
                  <label>优先级</label>
                  <div>
                    <span class={`badge badge-${detail()!.ticket.priority}`} style="margin-right: 8px;">{PRIORITY_LABELS[detail()!.ticket.priority]}</span>
                    <select value={detail()!.ticket.priority} onChange={e => handlePriority(e.target.value as TicketPriority)}>
                      <For each={Object.entries(PRIORITY_LABELS)}>{([k, v]) => <option value={k}>{v}</option>}</For>
                    </select>
                  </div>
                </div>
                <div class="detail-row">
                  <label>负责人</label>
                  <div>
                    <select value={detail()!.ticket.assigned_to || ''} onChange={e => handleAssign(e.target.value || null)}>
                      <option value="">未分配</option>
                      <For each={users()}>{u => <option value={u.id}>{u.name}</option>}</For>
                    </select>
                  </div>
                </div>
                <div class="detail-row"><label>更新时间</label><div>{formatDate(detail()!.ticket.updated_at)}</div></div>
                <div class="detail-row"><label>最后响应</label><div>{formatDate(detail()!.ticket.last_response_at || '-')}</div></div>
              </div>
            </div>

            {detail()!.attachments.length > 0 && (
              <div class="detail-row" style="margin-top: 16px;">
                <label>附件</label>
                <div>
                  <For each={detail()!.attachments}>
                    {a => <span class="attachment-item">📎 {a.filename} ({formatSize(a.size)}) - {a.mime_type}</span>}
                  </For>
                </div>
              </div>
            )}
          </div>

          <div class="card">
            <h2>💬 时间线</h2>
            <div class="timeline-tabs">
              <button classList={{ active: timelineTab() === 'all' }} onClick={() => setTimelineTab('all')}>全部 ({detail()!.timeline.length})</button>
              <button classList={{ active: timelineTab() === 'public' }} onClick={() => setTimelineTab('public')}>访客可见 ({detail()!.timeline.filter(t => !t.is_internal).length})</button>
              <button classList={{ active: timelineTab() === 'internal' }} onClick={() => setTimelineTab('internal')}>内部备注 ({detail()!.timeline.filter(t => t.is_internal).length})</button>
            </div>

            <div class="timeline">
              <For each={filteredTimeline()}>
                {t => (
                  <div class={`timeline-item ${t.is_internal ? 'internal' : ''}`}>
                    <div class="timeline-meta">
                      <b>{t.author_name}</b>
                      <span style="opacity: 0.7;"> · {t.author_role === 'guest' ? '访客' : t.author_role === 'agent' ? '客服' : '主管'}</span>
                      <span style="opacity: 0.7;"> · {formatDate(t.created_at)}</span>
                      {t.is_internal && <span class="badge badge-danger" style="margin-left: 8px;">内部</span>}
                      {!t.is_internal && t.author_role !== 'guest' && <span class="badge badge-success" style="margin-left: 8px;">公开回复</span>}
                    </div>
                    <div class="timeline-content">{t.content}</div>
                  </div>
                )}
              </For>
            </div>

            <div style="border-top: 1px solid #ebeef5; padding-top: 16px; margin-top: 16px;">
              <div style="display: flex; gap: 12px; align-items: center; margin-bottom: 8px;">
                <label style="font-weight: 500;">备注类型：</label>
                <label><input type="radio" checked={noteInternal()} onChange={() => setNoteInternal(true)} style="margin-right: 4px;" /> 内部备注（仅客服/主管可见）</label>
                <label><input type="radio" checked={!noteInternal()} onChange={() => setNoteInternal(false)} style="margin-right: 4px;" /> 公开回复（访客可见）</label>
              </div>
              <div class="note-input">
                <textarea placeholder={noteInternal() ? '输入内部备注...' : '输入对访客的回复...'} value={noteContent()} onInput={e => setNoteContent(e.target.value)} />
                <button class={noteInternal() ? 'btn btn-warning' : 'btn btn-success'} onClick={handleAddNote} style="align-self: flex-start;">
                  {noteInternal() ? '添加内部备注' : '发送公开回复'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

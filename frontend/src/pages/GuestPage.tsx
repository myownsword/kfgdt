import { createSignal, For } from 'solid-js';
import { api, STATUS_LABELS, PRIORITY_LABELS, formatDate, formatSize, type Ticket, type TimelineEntry, type Attachment } from '../api';

type View = 'submit' | 'query';

export default function GuestPage() {
  const [view, setView] = createSignal<View>('submit');
  const [title, setTitle] = createSignal('');
  const [desc, setDesc] = createSignal('');
  const [email, setEmail] = createSignal('');
  const [attachName, setAttachName] = createSignal('');
  const [attachSize, setAttachSize] = createSignal('');
  const [attachments, setAttachments] = createSignal<{ filename: string; size: number; mime_type: string }[]>([]);
  const [submitResult, setSubmitResult] = createSignal<{ code: string } | null>(null);
  const [submitError, setSubmitError] = createSignal('');

  const [queryCode, setQueryCode] = createSignal('');
  const [queryResult, setQueryResult] = createSignal<{ ticket: Ticket; timeline: TimelineEntry[]; attachments: Attachment[] } | null>(null);
  const [queryError, setQueryError] = createSignal('');
  const [replyContent, setReplyContent] = createSignal('');

  function addAttachment() {
    if (!attachName()) return;
    const size = parseInt(attachSize()) || 1024;
    setAttachments([...attachments(), { filename: attachName(), size, mime_type: 'application/octet-stream' }]);
    setAttachName('');
    setAttachSize('');
  }

  function removeAttachment(idx: number) {
    setAttachments(attachments().filter((_, i) => i !== idx));
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    setSubmitError('');
    setSubmitResult(null);
    try {
      const r = await api.submitTicket({ title: title(), description: desc(), contact_email: email(), attachments: attachments() });
      setSubmitResult({ code: r.query_code });
      setTitle(''); setDesc(''); setEmail(''); setAttachments([]);
    } catch (e: any) {
      setSubmitError(e.message);
    }
  }

  async function handleQuery(e: Event) {
    e.preventDefault();
    setQueryError('');
    setQueryResult(null);
    try {
      const code = queryCode().trim().toUpperCase();
      const r = await api.queryTicket(code);
      setQueryResult(r);
    } catch (e: any) {
      setQueryError(e.message);
    }
  }

  async function handleReply() {
    if (!replyContent().trim() || !queryResult()) return;
    try {
      await api.guestReply(queryResult().ticket.query_code, { content: replyContent() });
      setReplyContent('');
      const r = await api.queryTicket(queryResult().ticket.query_code);
      setQueryResult(r);
    } catch (e: any) {
      setQueryError(e.message);
    }
  }

  return (
    <div>
      <div style="display: flex; gap: 4px; margin-bottom: 20px; background: #fff; border-radius: 10px; padding: 6px; width: fit-content;">
        <button class={view() === 'submit' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setView('submit')}>提交工单</button>
        <button class={view() === 'query' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setView('query')}>查询工单</button>
      </div>

      {view() === 'submit' && (
        <div class="card">
          <h2>📝 提交新工单</h2>
          {submitError && <div class="alert alert-error">{submitError}</div>}
          {submitResult() && (
            <div class="query-result">
              <div style="font-weight: 600; margin-bottom: 8px;">✅ 工单已提交成功！</div>
              <div>请妥善保存您的查询码，用于后续跟进：</div>
              <div class="query-code" style="margin: 12px 0;">{submitResult()!.code}</div>
              <button class="btn btn-secondary btn-sm" onClick={() => { setView('query'); setQueryCode(submitResult()!.code); }}>立即查询</button>
            </div>
          )}
          <form onSubmit={handleSubmit}>
            <div class="form-group">
              <label>联系邮箱 *</label>
              <input type="email" value={email()} onInput={e => setEmail(e.target.value)} placeholder="your@email.com" required />
            </div>
            <div class="form-group">
              <label>工单标题 *</label>
              <input value={title()} onInput={e => setTitle(e.target.value)} placeholder="简要描述问题" required />
            </div>
            <div class="form-group">
              <label>问题描述 *</label>
              <textarea value={desc()} onInput={e => setDesc(e.target.value)} placeholder="详细描述您遇到的问题..." required />
            </div>
            <div class="form-group">
              <label>附件元数据（可选，仅记录不上传）</label>
              <div style="display: flex; gap: 8px; margin-bottom: 8px;">
                <input placeholder="文件名" value={attachName()} onInput={e => setAttachName(e.target.value)} style="flex:1;" />
                <input type="number" placeholder="大小(字节)" value={attachSize()} onInput={e => setAttachSize(e.target.value)} style="width: 140px;" />
                <button type="button" class="btn btn-secondary btn-sm" onClick={addAttachment}>添加</button>
              </div>
              {attachments().length > 0 && (
                <div>
                  <For each={attachments()}>
                    {(att, idx) => {
                      const handleRemove = () => removeAttachment(idx());
                      return (
                        <span class="attachment-item">
                          {'\u{1F4CE}'} {att.filename} ({formatSize(att.size)})
                          <button
                            type="button"
                            onClick={handleRemove}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#f56c6c', padding: 0 }}
                          >
                            {'\u2715'}
                          </button>
                        </span>
                      );
                    }}
                  </For>
                </div>
              )}
            </div>
            <button type="submit" class="btn btn-primary">提交工单</button>
          </form>
        </div>
      )}

      {view() === 'query' && (
        <div>
          <div class="card">
            <h2>🔍 查询工单</h2>
            <form onSubmit={handleQuery}>
              <div style="display: flex; gap: 8px;">
                <input
                  placeholder="输入查询码，如 TK-XXXXXXXX"
                  value={queryCode()}
                  onInput={e => setQueryCode(e.target.value.toUpperCase())}
                  style="flex: 1;"
                />
                <button type="submit" class="btn btn-primary">查询</button>
              </div>
            </form>
          </div>

          {queryError && (
            <div class="card">
              <div class="alert alert-error">{queryError}</div>
            </div>
          )}

          {queryResult() && (
            <div class="card">
              <h2>工单详情</h2>
              <div class="detail-row"><label>查询码</label><div class="query-code" style="font-size: 16px;">{queryResult()!.ticket.query_code}</div></div>
              <div class="detail-row"><label>标题</label><div>{queryResult()!.ticket.title}</div></div>
              <div class="detail-row"><label>描述</label><div>{queryResult()!.ticket.description}</div></div>
              <div class="detail-row"><label>状态</label><div><span class={`badge badge-${queryResult()!.ticket.status}`}>{STATUS_LABELS[queryResult()!.ticket.status]}</span></div></div>
              <div class="detail-row"><label>优先级</label><div><span class={`badge badge-${queryResult()!.ticket.priority}`}>{PRIORITY_LABELS[queryResult()!.ticket.priority]}</span></div></div>
              <div class="detail-row"><label>负责人</label><div>{queryResult()!.ticket.assignee_name || '暂未分配'}</div></div>
              <div class="detail-row"><label>提交时间</label><div>{formatDate(queryResult()!.ticket.created_at)}</div></div>
              <div class="detail-row"><label>更新时间</label><div>{formatDate(queryResult()!.ticket.updated_at)}</div></div>
              {queryResult()!.attachments.length > 0 && (
                <div class="detail-row">
                  <label>附件</label>
                  <div>
                    <For each={queryResult()!.attachments}>
                      {a => <span class="attachment-item">📎 {a.filename} ({formatSize(a.size)})</span>}
                    </For>
                  </div>
                </div>
              )}

              <h2 style="margin-top: 24px;">💬 时间线</h2>
              <div class="timeline">
                <For each={queryResult()!.timeline}>
                  {t => (
                    <div class={`timeline-item ${t.is_internal ? 'internal' : ''}`}>
                      <div class="timeline-meta">
                        {t.author_name} · {formatDate(t.created_at)}
                        {t.is_internal && <span class="badge badge-danger" style="margin-left: 8px;">内部</span>}
                      </div>
                      <div class="timeline-content">{t.content}</div>
                    </div>
                  )}
                </For>
              </div>

              {queryResult()!.ticket.status !== 'closed' && (
                <div>
                  <h2 style="margin-top: 24px;">📨 补充回复</h2>
                  <div class="note-input">
                    <textarea placeholder="输入您的补充信息..." value={replyContent()} onInput={e => setReplyContent(e.target.value)} />
                    <button class="btn btn-primary" onClick={handleReply} style="align-self: flex-start;">发送</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

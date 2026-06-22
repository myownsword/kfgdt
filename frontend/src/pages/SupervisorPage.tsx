import { createSignal, createEffect, For, Show } from 'solid-js';
import { api, STATUS_LABELS, PRIORITY_LABELS, formatDate, type OverviewStats, type AgentStats, type User, type TicketPriority } from '../api';

export default function SupervisorPage() {
  const [overview, setOverview] = createSignal<OverviewStats | null>(null);
  const [agentStats, setAgentStats] = createSignal<AgentStats[]>([]);
  const [allAgents, setAllAgents] = createSignal<User[]>([]);
  const [overdue, setOverdue] = createSignal<any[]>([]);
  const [duplicates, setDuplicates] = createSignal<any[]>([]);
  const [priorityFilter, setPriorityFilter] = createSignal('all');
  const [agentFilter, setAgentFilter] = createSignal('all');
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal('');

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [ov, as, od, dp] = await Promise.all([
        api.overviewStats(),
        api.agentStats({ priority: priorityFilter(), agent: agentFilter() }),
        api.overdueTickets(),
        api.duplicateTickets(),
      ]);
      setOverview(ov);
      setAgentStats(as.agents);
      setAllAgents(as.all_agents);
      setOverdue(od);
      setDuplicates(dp);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  createEffect(() => { loadAll(); });

  createEffect(() => {
    priorityFilter(); agentFilter();
    api.agentStats({ priority: priorityFilter(), agent: agentFilter() }).then(as => {
      setAgentStats(as.agents);
    }).catch(e => setError(e.message));
  });

  function totalByStatus(status: string) {
    return overview()?.by_status[status] || 0;
  }

  const maxTotal = () => agentStats().reduce((m, a) => Math.max(m, a.total), 1);

  function groupDuplicates() {
    const map: Record<string, any[]> = {};
    for (const d of duplicates()) {
      if (!map[d.contact_email]) map[d.contact_email] = [];
      map[d.contact_email].push(d);
    }
    return map;
  }

  return (
    <div>
      {error && <div class="alert alert-error">{error}</div>}

      <div class="grid-3" style="margin-bottom: 20px;">
        <div class="stat-card">
          <div class="stat-value">{overview()?.total || 0}</div>
          <div class="stat-label">总工单数</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" style="background: linear-gradient(135deg, #f56c6c, #e74c3c); -webkit-background-clip: text; background-clip: text;">{overview()?.overdue || 0}</div>
          <div class="stat-label">超时未响应 (SLA 24h)</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" style="background: linear-gradient(135deg, #e6a23c, #d35400); -webkit-background-clip: text; background-clip: text;">{overview()?.duplicate_tickets || 0}</div>
          <div class="stat-label">重复提交工单数 ({overview()?.duplicate_emails || 0} 个邮箱)</div>
        </div>
      </div>

      <div class="card" style="margin-bottom: 20px;">
        <h2>📊 状态分布</h2>
        <div class="grid-3" style="gap: 12px;">
          <div class="stat-card" style="box-shadow: none; background: #ecf5ff;">
            <div class="stat-value" style="font-size: 24px; color: #409eff; background: none; -webkit-text-fill-color: #409eff;">{totalByStatus('new')}</div>
            <div class="stat-label"><span class="badge badge-new">新建</span></div>
          </div>
          <div class="stat-card" style="box-shadow: none; background: #fdf6ec;">
            <div class="stat-value" style="font-size: 24px; color: #e6a23c; background: none; -webkit-text-fill-color: #e6a23c;">{totalByStatus('in_progress')}</div>
            <div class="stat-label"><span class="badge badge-in_progress">处理中</span></div>
          </div>
          <div class="stat-card" style="box-shadow: none; background: #fef0f0;">
            <div class="stat-value" style="font-size: 24px; color: #f56c6c; background: none; -webkit-text-fill-color: #f56c6c;">{totalByStatus('waiting_user')}</div>
            <div class="stat-label"><span class="badge badge-waiting_user">待用户</span></div>
          </div>
          <div class="stat-card" style="box-shadow: none; background: #f0f9eb;">
            <div class="stat-value" style="font-size: 24px; color: #67c23a; background: none; -webkit-text-fill-color: #67c23a;">{totalByStatus('resolved')}</div>
            <div class="stat-label"><span class="badge badge-resolved">已解决</span></div>
          </div>
          <div class="stat-card" style="box-shadow: none; background: #f4f4f5;">
            <div class="stat-value" style="font-size: 24px; color: #909399; background: none; -webkit-text-fill-color: #909399;">{totalByStatus('closed')}</div>
            <div class="stat-label"><span class="badge badge-closed">已关闭</span></div>
          </div>
          <div class="stat-card" style="box-shadow: none; background: #f5f7fa;">
            <div class="stat-value" style="font-size: 24px; background: linear-gradient(135deg, #667eea, #764ba2); -webkit-background-clip: text;">{agentStats().length}</div>
            <div class="stat-label">在岗客服</div>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom: 20px;">
        <h2>👥 客服处理量</h2>
        <div class="filters">
          <div class="form-group">
            <label>按客服过滤</label>
            <select value={agentFilter()} onChange={e => setAgentFilter(e.target.value)}>
              <option value="all">全部客服</option>
              <For each={allAgents()}>{u => <option value={u.id}>{u.name}</option>}</For>
            </select>
          </div>
          <div class="form-group">
            <label>按优先级过滤</label>
            <select value={priorityFilter()} onChange={e => setPriorityFilter(e.target.value)}>
              <option value="all">全部优先级</option>
              <For each={Object.entries(PRIORITY_LABELS)}>{([k, v]) => <option value={k}>{v}</option>}</For>
            </select>
          </div>
          <button class="btn btn-primary" onClick={loadAll}>🔄 刷新</button>
        </div>

        <Show when={agentStats().length === 0}>
          <div class="empty-state"><p>暂无数据（应用过滤器后）</p></div>
        </Show>
        <Show when={agentStats().length > 0}>
          <table>
            <thead>
              <tr>
                <th>客服</th>
                <th>总量</th>
                <th>新建</th>
                <th>处理中</th>
                <th>待用户</th>
                <th>已解决</th>
                <th>已关闭</th>
                <th>占比</th>
              </tr>
            </thead>
            <tbody>
              <For each={agentStats()}>
                {a => (
                  <tr>
                    <td><b>{a.agent_name}</b></td>
                    <td>{a.total}</td>
                    <td><span class="badge badge-new">{a.cnt_new}</span></td>
                    <td><span class="badge badge-in_progress">{a.cnt_in_progress}</span></td>
                    <td><span class="badge badge-waiting_user">{a.cnt_waiting}</span></td>
                    <td><span class="badge badge-resolved">{a.cnt_resolved}</span></td>
                    <td><span class="badge badge-closed">{a.cnt_closed}</span></td>
                    <td>
                      <div class="bar-track" style="width: 100px;">
                        <div class="bar-fill" style={`width: ${(a.total / maxTotal() * 100).toFixed(0)}%`}></div>
                      </div>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
      </div>

      <div class="card" style="margin-bottom: 20px;">
        <h2>⏰ 超时未响应工单</h2>
        <Show when={overdue().length === 0}>
          <div class="empty-state">
            <div style="font-size: 48px;">✅</div>
            <p>所有工单都在 SLA 内响应，干得漂亮！</p>
          </div>
        </Show>
        <Show when={overdue().length > 0}>
          <table>
            <thead>
              <tr>
                <th>查询码</th>
                <th>标题</th>
                <th>状态</th>
                <th>优先级</th>
                <th>负责人</th>
                <th>超时 (小时)</th>
              </tr>
            </thead>
            <tbody>
              <For each={overdue()}>
                {t => (
                  <tr>
                    <td><code style="background:#fef0f0; padding:2px 6px; border-radius:4px;">{t.query_code}</code></td>
                    <td>{t.title}</td>
                    <td><span class={`badge badge-${t.status}`}>{STATUS_LABELS[t.status as keyof typeof STATUS_LABELS]}</span></td>
                    <td><span class={`badge badge-${t.priority}`}>{PRIORITY_LABELS[t.priority as TicketPriority]}</span></td>
                    <td>{t.assignee_name || '未分配'}</td>
                    <td><b style="color: #f56c6c;">+{t.overdue_hours}h</b></td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
      </div>

      <div class="card">
        <h2>🔁 重复提交工单（同邮箱多工单）</h2>
        <Show when={Object.keys(groupDuplicates()).length === 0}>
          <div class="empty-state">
            <div style="font-size: 48px;">✨</div>
            <p>没有发现重复提交的工单</p>
          </div>
        </Show>
        <Show when={Object.keys(groupDuplicates()).length > 0}>
          <For each={Object.entries(groupDuplicates())}>
            {([email, items]) => (
              <div style="border: 1px solid #ebeef5; border-radius: 8px; padding: 16px; margin-bottom: 12px;">
                <div style="font-weight: 600; margin-bottom: 8px;">
                  📧 {email} <span class="badge badge-warning" style="margin-left: 8px;">{items.length} 条工单</span>
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>查询码</th>
                      <th>标题</th>
                      <th>状态</th>
                      <th>优先级</th>
                      <th>提交时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={items}>
                      {t => (
                        <tr>
                          <td><code style="background:#fdf6ec; padding:2px 6px; border-radius:4px;">{t.query_code}</code></td>
                          <td>{t.title}</td>
                          <td><span class={`badge badge-${t.status}`}>{STATUS_LABELS[t.status as keyof typeof STATUS_LABELS]}</span></td>
                          <td><span class={`badge badge-${t.priority}`}>{PRIORITY_LABELS[t.priority as TicketPriority]}</span></td>
                          <td>{formatDate(t.created_at)}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}

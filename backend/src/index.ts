import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { nanoid } from 'nanoid';
import { loadDb, tables } from './db';
import { canTransition, isAgentOrAbove, isSupervisor, isOverdue, STATUS_LABELS, PRIORITY_LABELS } from './rules';
import type { Ticket, TicketStatus, TicketPriority, TimelineEntry, UserRole } from './types';

loadDb();

const app = new Hono();
app.use('*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'X-User-ID', 'X-User-Role', 'X-User-Name'],
}));

function getAuthUser(c: any): { id: string; name: string; role: UserRole } {
  const id = c.req.header('X-User-ID') || 'guest';
  const name = c.req.header('X-User-Name') || '访客';
  const role = (c.req.header('X-User-Role') as UserRole) || 'guest';
  return { id, name, role };
}

function generateQueryCode(): string {
  return 'TK-' + nanoid(8).toUpperCase();
}

function addTimeline(
  ticketId: string,
  type: TimelineEntry['type'],
  content: string,
  author: { id: string; name: string; role: UserRole },
  isInternal: boolean,
  oldValue?: string,
  newValue?: string
) {
  tables.timeline.insert({
    id: nanoid(),
    ticket_id: ticketId,
    type,
    content,
    author_id: author.id,
    author_name: author.name,
    author_role: author.role,
    is_internal: isInternal,
    old_value: oldValue,
    new_value: newValue,
    created_at: new Date().toISOString(),
  });
}

app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));

app.get('/api/users', (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);
  const users = tables.users.all()
    .filter(u => u.role === 'agent' || u.role === 'supervisor')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(u => ({ id: u.id, name: u.name, role: u.role }));
  return c.json(users);
});

app.post('/api/tickets', async (c) => {
  const body = await c.req.json();
  const { title, description, contact_email, attachments = [] } = body;
  if (!title || !description || !contact_email) {
    return c.json({ error: '缺少必填字段' }, 400);
  }

  const id = nanoid();
  const queryCode = generateQueryCode();
  const now = new Date().toISOString();
  const priority: TicketPriority = 'medium';

  tables.tickets.insert({
    id,
    query_code: queryCode,
    title,
    description,
    contact_email,
    status: 'new',
    priority,
    assigned_to: null,
    assignee_name: null,
    created_at: now,
    updated_at: now,
    resolved_at: null,
    closed_at: null,
    last_response_at: null,
  });

  const guestAuth = { id: 'guest', name: '访客', role: 'guest' as UserRole };
  addTimeline(id, 'create', '工单已创建', guestAuth, false);

  for (const att of attachments) {
    tables.attachments.insert({
      id: nanoid(),
      ticket_id: id,
      filename: att.filename,
      size: att.size || 0,
      mime_type: att.mime_type || 'application/octet-stream',
      uploaded_at: now,
      uploaded_by: 'guest',
    });
  }

  return c.json({ id, query_code: queryCode }, 201);
});

app.get('/api/tickets/query/:code', (c) => {
  const code = c.req.param('code');
  const ticket = tables.tickets.get({ query_code: code });
  if (!ticket) return c.json({ error: '无效的查询码' }, 404);

  const timeline = tables.timeline.all({ ticket_id: ticket.id })
    .filter(t => !t.is_internal)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  const attachments = tables.attachments.all({ ticket_id: ticket.id }).map(a => ({
    id: a.id, filename: a.filename, size: a.size, mime_type: a.mime_type, uploaded_at: a.uploaded_at,
  }));

  return c.json({ ticket, timeline, attachments });
});

app.get('/api/tickets', (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const status = c.req.query('status');
  const assigned = c.req.query('assigned');
  const priority = c.req.query('priority');

  let results = tables.tickets.all();
  if (status) results = results.filter(t => t.status === status);
  if (assigned && assigned !== 'all') {
    if (assigned === 'unassigned') {
      results = results.filter(t => t.assigned_to === null);
    } else {
      results = results.filter(t => t.assigned_to === assigned);
    }
  }
  if (priority) results = results.filter(t => t.priority === priority);

  const pOrder: Record<string, number> = { urgent: 1, high: 2, medium: 3, low: 4 };
  results.sort((a, b) => {
    const pa = pOrder[a.priority] ?? 5;
    const pb = pOrder[b.priority] ?? 5;
    if (pa !== pb) return pa - pb;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  return c.json(results.map(t => ({ ...t, is_overdue: isOverdue(t) })));
});

app.get('/api/tickets/:id', (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const id = c.req.param('id');
  const ticket = tables.tickets.get({ id });
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  const timeline = tables.timeline.all({ ticket_id: id })
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  const attachments = tables.attachments.all({ ticket_id: id });

  return c.json({ ticket: { ...ticket, is_overdue: isOverdue(ticket) }, timeline, attachments });
});

app.patch('/api/tickets/:id/assign', async (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const id = c.req.param('id');
  const { assigned_to, assignee_name } = await c.req.json();

  const ticket = tables.tickets.get({ id });
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  const now = new Date().toISOString();
  tables.tickets.update({ id }, {
    assigned_to: assigned_to || null,
    assignee_name: assignee_name || null,
    updated_at: now,
  });

  addTimeline(
    id,
    'assign',
    assignee_name ? `分配给 ${assignee_name}` : '取消分配',
    auth,
    true,
    ticket.assignee_name || '未分配',
    assignee_name || '未分配'
  );

  return c.json({ ok: true });
});

app.patch('/api/tickets/:id/priority', async (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const id = c.req.param('id');
  const { priority } = await c.req.json();
  const valid = ['low', 'medium', 'high', 'urgent'];
  if (!valid.includes(priority)) return c.json({ error: '无效优先级' }, 400);

  const ticket = tables.tickets.get({ id });
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  const now = new Date().toISOString();
  tables.tickets.update({ id }, { priority: priority as TicketPriority, updated_at: now });

  addTimeline(
    id,
    'priority_change',
    `优先级从 ${PRIORITY_LABELS[ticket.priority as TicketPriority]} 改为 ${PRIORITY_LABELS[priority as TicketPriority]}`,
    auth,
    true,
    ticket.priority,
    priority
  );

  return c.json({ ok: true });
});

app.patch('/api/tickets/:id/status', async (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const id = c.req.param('id');
  const { status } = await c.req.json();
  const valid = ['new', 'in_progress', 'waiting_user', 'resolved', 'closed'];
  if (!valid.includes(status)) return c.json({ error: '无效状态' }, 400);

  const ticket = tables.tickets.get({ id });
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  if (!canTransition(ticket.status as TicketStatus, status as TicketStatus)) {
    return c.json({
      error: `非法状态流转: ${STATUS_LABELS[ticket.status as TicketStatus]} -> ${STATUS_LABELS[status as TicketStatus]}`
    }, 400);
  }

  const now = new Date().toISOString();
  const patch: Partial<Ticket> = { status: status as TicketStatus, updated_at: now };
  if (status === 'resolved') patch.resolved_at = now;
  if (status === 'closed') patch.closed_at = now;
  tables.tickets.update({ id }, patch);

  addTimeline(
    id,
    'status_change',
    `状态从 ${STATUS_LABELS[ticket.status as TicketStatus]} 改为 ${STATUS_LABELS[status as TicketStatus]}`,
    auth,
    false,
    ticket.status,
    status
  );

  return c.json({ ok: true });
});

app.post('/api/tickets/:id/notes', async (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const id = c.req.param('id');
  const { content, is_internal = true } = await c.req.json();
  if (!content) return c.json({ error: '内容不能为空' }, 400);

  const ticket = tables.tickets.get({ id });
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  const now = new Date().toISOString();
  tables.tickets.update({ id }, { last_response_at: now, updated_at: now });

  addTimeline(id, is_internal ? 'note' : 'reply', content, auth, is_internal);

  return c.json({ ok: true });
});

app.post('/api/tickets/:code/reply', async (c) => {
  const code = c.req.param('code');
  const { content, attachments = [] } = await c.req.json();
  if (!content) return c.json({ error: '内容不能为空' }, 400);

  const ticket = tables.tickets.get({ query_code: code });
  if (!ticket) return c.json({ error: '无效的查询码' }, 404);

  const now = new Date().toISOString();
  tables.tickets.update({ id: ticket.id }, { updated_at: now });

  const guestAuth = { id: 'guest-' + ticket.id.slice(0, 6), name: '访客', role: 'guest' as UserRole };
  addTimeline(ticket.id, 'reply', content, guestAuth, false);

  for (const att of attachments) {
    tables.attachments.insert({
      id: nanoid(),
      ticket_id: ticket.id,
      filename: att.filename,
      size: att.size || 0,
      mime_type: att.mime_type || 'application/octet-stream',
      uploaded_at: now,
      uploaded_by: 'guest',
    });
  }

  return c.json({ ok: true });
});

app.get('/api/stats/overview', (c) => {
  const auth = getAuthUser(c);
  if (!isSupervisor(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const byStatus: Record<string, number> = {};
  const allTickets = tables.tickets.all();
  allTickets.forEach(t => { byStatus[t.status] = (byStatus[t.status] || 0) + 1; });

  const overdue = allTickets.filter(t => isOverdue(t)).length;

  const byEmail: Record<string, number> = {};
  allTickets.forEach(t => { byEmail[t.contact_email] = (byEmail[t.contact_email] || 0) + 1; });
  const dupEmails = Object.entries(byEmail).filter(([_, c]) => c > 1);
  const duplicateCount = dupEmails.reduce((sum, [_, c]) => sum + (c - 1), 0);

  return c.json({
    total: allTickets.length,
    by_status: byStatus,
    overdue,
    duplicate_emails: dupEmails.length,
    duplicate_tickets: duplicateCount,
  });
});

app.get('/api/stats/by-agent', (c) => {
  const auth = getAuthUser(c);
  if (!isSupervisor(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const priority = c.req.query('priority') || 'all';
  const agentFilter = c.req.query('agent') || 'all';

  let assignedTickets = tables.tickets.all().filter(t => t.assigned_to !== null);
  if (priority !== 'all') assignedTickets = assignedTickets.filter(t => t.priority === priority);
  if (agentFilter !== 'all') assignedTickets = assignedTickets.filter(t => t.assigned_to === agentFilter);

  const byAgent: Record<string, any> = {};
  assignedTickets.forEach(t => {
    const key = t.assigned_to!;
    if (!byAgent[key]) {
      byAgent[key] = {
        agent_id: key,
        agent_name: t.assignee_name,
        total: 0,
        cnt_new: 0, cnt_in_progress: 0, cnt_waiting: 0, cnt_resolved: 0, cnt_closed: 0,
      };
    }
    byAgent[key].total++;
    (byAgent[key] as any)['cnt_' + (t.status === 'waiting_user' ? 'waiting' : t.status)]++;
  });

  const agents = Object.values(byAgent).sort((a, b) => b.total - a.total);
  const allAgents = tables.users.all()
    .filter(u => u.role === 'agent')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(u => ({ id: u.id, name: u.name }));

  return c.json({ agents, all_agents: allAgents });
});

app.get('/api/stats/overdue', (c) => {
  const auth = getAuthUser(c);
  if (!isSupervisor(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const nowTs = Date.now();
  const tickets = tables.tickets.all()
    .filter(t => t.status !== 'resolved' && t.status !== 'closed')
    .map(t => {
      const ref = t.last_response_at || t.created_at;
      const hoursSince = (nowTs - new Date(ref).getTime()) / (1000 * 60 * 60);
      return { ...t, hours_since: hoursSince };
    })
    .filter(t => t.hours_since > 24)
    .map(t => ({ ...t, overdue_hours: Math.round(t.hours_since - 24) }))
    .sort((a, b) => b.hours_since - a.hours_since);

  return c.json(tickets);
});

app.get('/api/stats/duplicates', (c) => {
  const auth = getAuthUser(c);
  if (!isSupervisor(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const byEmail: Record<string, number> = {};
  tables.tickets.all().forEach(t => { byEmail[t.contact_email] = (byEmail[t.contact_email] || 0) + 1; });
  const dupEmails = new Set(Object.keys(byEmail).filter(e => byEmail[e] > 1));

  const rows = tables.tickets.all()
    .filter(t => dupEmails.has(t.contact_email))
    .map(t => ({
      contact_email: t.contact_email,
      id: t.id,
      query_code: t.query_code,
      title: t.title,
      status: t.status,
      priority: t.priority,
      created_at: t.created_at,
      total_by_email: byEmail[t.contact_email],
    }))
    .sort((a, b) => {
      if (a.contact_email < b.contact_email) return -1;
      if (a.contact_email > b.contact_email) return 1;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  return c.json(rows);
});

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 8787;
console.log(`Backend starting on http://localhost:${PORT}`);

import http from 'http';
const server = http.createServer();
server.on('request', async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host}`);
  const webReq = new Request(url.toString(), {
    method: req.method,
    headers: new Headers(req.headers as Record<string, string>),
    body: req.method !== 'GET' && req.method !== 'HEAD' ? (req as any) : undefined,
    duplex: 'half',
  } as RequestInit);
  try {
    const resp: Response = await app.fetch(webReq);
    res.statusCode = resp.status;
    resp.headers.forEach((v, k) => res.setHeader(k, v));
    const body = await resp.arrayBuffer();
    res.end(Buffer.from(body));
  } catch (e: any) {
    console.error('Request error:', e);
    res.statusCode = 500;
    res.end(e?.message || 'Internal Error');
  }
});
server.listen(PORT, () => {
  console.log(`✅ Server running at http://localhost:${PORT}`);
});

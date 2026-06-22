import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { nanoid } from 'nanoid';
import { initDb, db } from './db';
import { canTransition, isAgentOrAbove, isSupervisor, isOverdue, STATUS_LABELS, PRIORITY_LABELS } from './rules';
import type { Ticket, TicketStatus, TicketPriority, TimelineEntry, UserRole } from './types';

initDb();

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
  const stmt = db.prepare(`
    INSERT INTO timeline (id, ticket_id, type, content, author_id, author_name, author_role, is_internal, old_value, new_value, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    nanoid(),
    ticketId,
    type,
    content,
    author.id,
    author.name,
    author.role,
    isInternal ? 1 : 0,
    oldValue || null,
    newValue || null,
    new Date().toISOString()
  );
}

app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));

app.get('/api/users', (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);
  const users = db.prepare(`
    SELECT id, name, role FROM users 
    WHERE role IN ('agent', 'supervisor') 
    ORDER BY name
  `).all();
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

  const insertTicket = db.prepare(`
    INSERT INTO tickets (
      id, query_code, title, description, contact_email, status, priority,
      assigned_to, assignee_name, created_at, updated_at, resolved_at, closed_at, last_response_at
    ) VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertTicket.run(
    id, queryCode, title, description, contact_email, priority,
    null, null, now, now, null, null, null
  );

  const guestAuth = { id: 'guest', name: '访客', role: 'guest' as UserRole };
  addTimeline(id, 'create', '工单已创建', guestAuth, false);

  const insertAtt = db.prepare(`
    INSERT INTO attachments (id, ticket_id, filename, size, mime_type, uploaded_at, uploaded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const att of attachments) {
    insertAtt.run(
      nanoid(), id, att.filename, att.size || 0, att.mime_type || 'application/octet-stream', now, 'guest'
    );
  }

  return c.json({ id, query_code: queryCode }, 201);
});

app.get('/api/tickets/query/:code', (c) => {
  const code = c.req.param('code');
  const ticket = db.prepare('SELECT * FROM tickets WHERE query_code = ?').get(code) as Ticket | undefined;
  if (!ticket) return c.json({ error: '无效的查询码' }, 404);

  const timeline = db.prepare(`
    SELECT * FROM timeline 
    WHERE ticket_id = ? AND is_internal = 0 
    ORDER BY created_at ASC
  `).all(ticket.id).map((row: any) => ({ ...row, is_internal: !!row.is_internal }));

  const attachments = db.prepare(`
    SELECT id, filename, size, mime_type, uploaded_at 
    FROM attachments 
    WHERE ticket_id = ?
  `).all(ticket.id);

  return c.json({ ticket, timeline, attachments });
});

app.get('/api/tickets', (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const status = c.req.query('status');
  const assigned = c.req.query('assigned');
  const priority = c.req.query('priority');

  let sql = 'SELECT * FROM tickets WHERE 1=1';
  const params: any[] = [];

  if (status) { sql += ' AND status = ?'; params.push(status); }
  if (assigned && assigned !== 'all') {
    if (assigned === 'unassigned') {
      sql += ' AND assigned_to IS NULL';
    } else {
      sql += ' AND assigned_to = ?'; params.push(assigned);
    }
  }
  if (priority) { sql += ' AND priority = ?'; params.push(priority); }

  sql += ` ORDER BY 
    CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
    created_at DESC`;

  const tickets = db.prepare(sql).all(...params) as Ticket[];
  return c.json(tickets.map(t => ({ ...t, is_overdue: isOverdue(t) })));
});

app.get('/api/tickets/:id', (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const id = c.req.param('id');
  const ticket = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as Ticket | undefined;
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  const timeline = db.prepare(`
    SELECT * FROM timeline WHERE ticket_id = ? ORDER BY created_at ASC
  `).all(id).map((row: any) => ({ ...row, is_internal: !!row.is_internal }));

  const attachments = db.prepare('SELECT * FROM attachments WHERE ticket_id = ?').all(id);

  return c.json({ ticket: { ...ticket, is_overdue: isOverdue(ticket) }, timeline, attachments });
});

app.patch('/api/tickets/:id/assign', async (c) => {
  const auth = getAuthUser(c);
  if (!isAgentOrAbove(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const id = c.req.param('id');
  const { assigned_to, assignee_name } = await c.req.json();

  const ticket = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as Ticket | undefined;
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  const now = new Date().toISOString();
  db.prepare('UPDATE tickets SET assigned_to = ?, assignee_name = ?, updated_at = ? WHERE id = ?')
    .run(assigned_to || null, assignee_name || null, now, id);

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

  const ticket = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as Ticket | undefined;
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  const now = new Date().toISOString();
  db.prepare('UPDATE tickets SET priority = ?, updated_at = ? WHERE id = ?')
    .run(priority, now, id);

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

  const ticket = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as Ticket | undefined;
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  if (!canTransition(ticket.status as TicketStatus, status as TicketStatus)) {
    return c.json({
      error: `非法状态流转: ${STATUS_LABELS[ticket.status as TicketStatus]} -> ${STATUS_LABELS[status as TicketStatus]}`
    }, 400);
  }

  const now = new Date().toISOString();
  let updateSql = 'UPDATE tickets SET status = ?, updated_at = ?';
  const updates: any[] = [status, now];
  if (status === 'resolved') { updateSql += ', resolved_at = ?'; updates.push(now); }
  if (status === 'closed') { updateSql += ', closed_at = ?'; updates.push(now); }
  updateSql += ' WHERE id = ?';
  updates.push(id);
  db.prepare(updateSql).run(...updates);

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

  const ticket = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id);
  if (!ticket) return c.json({ error: '工单不存在' }, 404);

  const now = new Date().toISOString();
  db.prepare('UPDATE tickets SET last_response_at = ?, updated_at = ? WHERE id = ?')
    .run(now, now, id);

  addTimeline(id, is_internal ? 'note' : 'reply', content, auth, is_internal);

  return c.json({ ok: true });
});

app.post('/api/tickets/:code/reply', async (c) => {
  const code = c.req.param('code');
  const { content, attachments = [] } = await c.req.json();
  if (!content) return c.json({ error: '内容不能为空' }, 400);

  const ticket = db.prepare('SELECT * FROM tickets WHERE query_code = ?').get(code) as Ticket | undefined;
  if (!ticket) return c.json({ error: '无效的查询码' }, 404);

  const now = new Date().toISOString();
  db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').run(now, ticket.id);

  const guestAuth = { id: 'guest-' + ticket.id.slice(0, 6), name: '访客', role: 'guest' as UserRole };
  addTimeline(ticket.id, 'reply', content, guestAuth, false);

  const insertAtt = db.prepare(`
    INSERT INTO attachments (id, ticket_id, filename, size, mime_type, uploaded_at, uploaded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const att of attachments) {
    insertAtt.run(
      nanoid(), ticket.id, att.filename, att.size || 0, att.mime_type || 'application/octet-stream', now, 'guest'
    );
  }

  return c.json({ ok: true });
});

app.get('/api/stats/overview', (c) => {
  const auth = getAuthUser(c);
  if (!isSupervisor(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const byStatus: Record<string, number> = {};
  const statusRows = db.prepare('SELECT status, COUNT(*) as c FROM tickets GROUP BY status').all() as { status: string; c: number }[];
  statusRows.forEach(r => { byStatus[r.status] = r.c; });

  const allTickets = db.prepare('SELECT * FROM tickets').all() as Ticket[];
  const overdue = allTickets.filter(t => isOverdue(t)).length;

  const dupRows = db.prepare(`
    SELECT contact_email, COUNT(*) as c 
    FROM tickets 
    GROUP BY contact_email 
    HAVING c > 1
    ORDER BY c DESC
  `).all() as { contact_email: string; c: number }[];
  const duplicateCount = dupRows.reduce((sum, r) => sum + (r.c - 1), 0);

  return c.json({
    total: allTickets.length,
    by_status: byStatus,
    overdue,
    duplicate_emails: dupRows.length,
    duplicate_tickets: duplicateCount,
  });
});

app.get('/api/stats/by-agent', (c) => {
  const auth = getAuthUser(c);
  if (!isSupervisor(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const priority = c.req.query('priority') || 'all';
  const agentFilter = c.req.query('agent') || 'all';

  let where = 'WHERE assigned_to IS NOT NULL';
  const params: any[] = [];
  if (priority !== 'all') { where += ' AND priority = ?'; params.push(priority); }
  if (agentFilter !== 'all') { where += ' AND assigned_to = ?'; params.push(agentFilter); }

  const rows = db.prepare(`
    SELECT 
      assigned_to as agent_id,
      assignee_name as agent_name,
      COUNT(*) as total,
      SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) as cnt_new,
      SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) as cnt_in_progress,
      SUM(CASE WHEN status = 'waiting_user' THEN 1 ELSE 0 END) as cnt_waiting,
      SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) as cnt_resolved,
      SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) as cnt_closed
    FROM tickets
    ${where}
    GROUP BY assigned_to, assignee_name
    ORDER BY total DESC
  `).all(...params);

  const allAgents = db.prepare("SELECT id, name FROM users WHERE role = 'agent' ORDER BY name").all();

  return c.json({ agents: rows, all_agents: allAgents });
});

app.get('/api/stats/overdue', (c) => {
  const auth = getAuthUser(c);
  if (!isSupervisor(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const nowTs = Date.now();
  const tickets = db.prepare(`
    SELECT * FROM tickets WHERE status NOT IN ('resolved', 'closed')
  `).all() as Ticket[];

  const result = tickets
    .map(t => {
      const ref = t.last_response_at || t.created_at;
      const hoursSince = (nowTs - new Date(ref).getTime()) / (1000 * 60 * 60);
      return { ...t, hours_since: hoursSince };
    })
    .filter(t => t.hours_since > 24)
    .map(t => ({ ...t, overdue_hours: Math.round(t.hours_since - 24) }))
    .sort((a, b) => b.hours_since - a.hours_since);

  return c.json(result);
});

app.get('/api/stats/duplicates', (c) => {
  const auth = getAuthUser(c);
  if (!isSupervisor(auth.role)) return c.json({ error: 'Forbidden' }, 403);

  const byEmail: Record<string, number> = {};
  const allTickets = db.prepare('SELECT * FROM tickets').all() as Ticket[];
  allTickets.forEach(t => { byEmail[t.contact_email] = (byEmail[t.contact_email] || 0) + 1; });

  const dupEmails = new Set(Object.keys(byEmail).filter(e => byEmail[e] > 1));
  const rows = allTickets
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
  console.log(`✅ SQLite backend running at http://localhost:${PORT}`);
});

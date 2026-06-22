export type TicketStatus = 'new' | 'in_progress' | 'waiting_user' | 'resolved' | 'closed';
export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';
export type UserRole = 'guest' | 'agent' | 'supervisor';

export interface Ticket {
  id: string;
  query_code: string;
  title: string;
  description: string;
  contact_email: string;
  status: TicketStatus;
  priority: TicketPriority;
  assigned_to: string | null;
  assignee_name: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  closed_at: string | null;
  last_response_at: string | null;
  is_overdue?: boolean;
}

export interface TimelineEntry {
  id: string;
  ticket_id: string;
  type: 'create' | 'status_change' | 'priority_change' | 'assign' | 'note' | 'reply';
  content: string;
  author_id: string;
  author_name: string;
  author_role: UserRole;
  is_internal: boolean;
  created_at: string;
  old_value?: string;
  new_value?: string;
}

export interface Attachment {
  id: string;
  filename: string;
  size: number;
  mime_type: string;
  uploaded_at: string;
  uploaded_by?: string;
}

export interface User {
  id: string;
  name: string;
  role: UserRole;
}

export interface OverviewStats {
  total: number;
  by_status: Record<string, number>;
  overdue: number;
  duplicate_emails: number;
  duplicate_tickets: number;
}

export interface AgentStats {
  agent_id: string;
  agent_name: string;
  total: number;
  cnt_new: number;
  cnt_in_progress: number;
  cnt_waiting: number;
  cnt_resolved: number;
  cnt_closed: number;
}

export const STATUS_LABELS: Record<TicketStatus, string> = {
  new: '新建',
  in_progress: '处理中',
  waiting_user: '待用户',
  resolved: '已解决',
  closed: '已关闭',
};

export const PRIORITY_LABELS: Record<TicketPriority, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急',
};

export const STATUS_FLOW: Record<TicketStatus, TicketStatus[]> = {
  new: ['in_progress'],
  in_progress: ['waiting_user', 'resolved', 'closed'],
  waiting_user: ['in_progress', 'resolved', 'closed'],
  resolved: ['in_progress', 'closed'],
  closed: [],
};

let currentUser: { id: string; name: string; role: UserRole } = {
  id: 'guest',
  name: '访客',
  role: 'guest',
};

export function setCurrentUser(user: { id: string; name: string; role: UserRole }) {
  currentUser = user;
}

export function getCurrentUser() {
  return currentUser;
}

const BASE = '/api';

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };
  if (currentUser.id) headers['X-User-ID'] = currentUser.id;
  if (currentUser.name) headers['X-User-Name'] = currentUser.name;
  if (currentUser.role) headers['X-User-Role'] = currentUser.role;

  const res = await fetch(BASE + path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
  return data as T;
}

export const api = {
  submitTicket: (d: { title: string; description: string; contact_email: string; attachments?: any[] }) =>
    request<{ id: string; query_code: string }>('/tickets', { method: 'POST', body: JSON.stringify(d) }),
  queryTicket: (code: string) =>
    request<{ ticket: Ticket; timeline: TimelineEntry[]; attachments: Attachment[] }>(`/tickets/query/${code}`),
  listTickets: (params?: { status?: string; assigned?: string; priority?: string }) => {
    const q = new URLSearchParams();
    if (params?.status) q.set('status', params.status);
    if (params?.assigned) q.set('assigned', params.assigned);
    if (params?.priority) q.set('priority', params.priority);
    return request<Ticket[]>(`/tickets${q.toString() ? '?' + q.toString() : ''}`);
  },
  getTicket: (id: string) =>
    request<{ ticket: Ticket; timeline: TimelineEntry[]; attachments: Attachment[] }>(`/tickets/${id}`),
  assignTicket: (id: string, d: { assigned_to: string | null; assignee_name: string | null }) =>
    request<{ ok: boolean }>(`/tickets/${id}/assign`, { method: 'PATCH', body: JSON.stringify(d) }),
  setPriority: (id: string, priority: TicketPriority) =>
    request<{ ok: boolean }>(`/tickets/${id}/priority`, { method: 'PATCH', body: JSON.stringify({ priority }) }),
  setStatus: (id: string, status: TicketStatus) =>
    request<{ ok: boolean }>(`/tickets/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  addNote: (id: string, d: { content: string; is_internal: boolean }) =>
    request<{ ok: boolean }>(`/tickets/${id}/notes`, { method: 'POST', body: JSON.stringify(d) }),
  guestReply: (code: string, d: { content: string; attachments?: any[] }) =>
    request<{ ok: boolean }>(`/tickets/${code}/reply`, { method: 'POST', body: JSON.stringify(d) }),
  listUsers: () => request<User[]>('/users'),
  overviewStats: () => request<OverviewStats>('/stats/overview'),
  agentStats: (params?: { priority?: string; agent?: string }) => {
    const q = new URLSearchParams();
    if (params?.priority && params.priority !== 'all') q.set('priority', params.priority);
    if (params?.agent && params.agent !== 'all') q.set('agent', params.agent);
    return request<{ agents: AgentStats[]; all_agents: User[] }>(`/stats/by-agent${q.toString() ? '?' + q.toString() : ''}`);
  },
  overdueTickets: () => request<any[]>('/stats/overdue'),
  duplicateTickets: () => request<any[]>('/stats/duplicates'),
};

export function formatDate(iso: string) {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

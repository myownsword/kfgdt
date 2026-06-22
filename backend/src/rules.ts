import type { TicketStatus, TicketPriority, UserRole } from './types';

export const STATUS_FLOW: Record<TicketStatus, TicketStatus[]> = {
  new: ['in_progress'],
  in_progress: ['waiting_user', 'resolved', 'closed'],
  waiting_user: ['in_progress', 'resolved', 'closed'],
  resolved: ['in_progress', 'closed'],
  closed: [],
};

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

export const PRIORITY_ORDER: Record<TicketPriority, number> = {
  low: 1,
  medium: 2,
  high: 3,
  urgent: 4,
};

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return STATUS_FLOW[from].includes(to);
}

export function requireRole(userRole: UserRole, required: UserRole[]): boolean {
  const hierarchy: Record<UserRole, number> = { guest: 0, agent: 1, supervisor: 2 };
  for (const r of required) {
    if (hierarchy[userRole] >= hierarchy[r]) return true;
  }
  return false;
}

export function isAgentOrAbove(role: UserRole): boolean {
  return role === 'agent' || role === 'supervisor';
}

export function isSupervisor(role: UserRole): boolean {
  return role === 'supervisor';
}

export const SLA_HOURS = 24;

export function isOverdue(ticket: { status: TicketStatus; created_at: string; last_response_at: string | null }): boolean {
  if (ticket.status === 'resolved' || ticket.status === 'closed') return false;
  const reference = ticket.last_response_at || ticket.created_at;
  const hours = (Date.now() - new Date(reference).getTime()) / (1000 * 60 * 60);
  return hours > SLA_HOURS;
}

export type TicketStatus = 'new' | 'in_progress' | 'waiting_user' | 'resolved' | 'closed';
export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';
export type UserRole = 'guest' | 'agent' | 'supervisor';

export interface User {
  id: string;
  name: string;
  role: UserRole;
  created_at?: string;
}

export interface AttachmentMeta {
  id: string;
  ticket_id: string;
  filename: string;
  size: number;
  mime_type: string;
  uploaded_at: string;
  uploaded_by: string;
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
}

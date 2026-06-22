import fs from 'fs';
import path from 'path';
import type { Ticket, TimelineEntry, AttachmentMeta, User } from './types';
import type { TicketStatus, TicketPriority, UserRole } from './types';

const DATA_PATH = path.join(__dirname, '..', 'data.json');

interface DataStore {
  users: User[];
  tickets: Ticket[];
  timeline: TimelineEntry[];
  attachments: AttachmentMeta[];
}

let store: DataStore = {
  users: [],
  tickets: [],
  timeline: [],
  attachments: [],
};

let saveTimer: NodeJS.Timeout | null = null;

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(DATA_PATH, JSON.stringify(store, null, 2), 'utf-8');
    } catch (e) {
      console.error('Save failed:', e);
    }
  }, 100);
}

export function loadDb() {
  try {
    if (fs.existsSync(DATA_PATH)) {
      const raw = fs.readFileSync(DATA_PATH, 'utf-8');
      store = JSON.parse(raw);
      console.log('Loaded data from', DATA_PATH, '- tickets:', store.tickets.length);
      return;
    }
  } catch (e) {
    console.warn('Failed to load data, starting fresh:', e);
  }
  initDb();
}

export function initDb() {
  if (store.users.length === 0) {
    const now = new Date().toISOString();
    store.users = [
      { id: 'agent-1', name: '张三', role: 'agent' as UserRole, created_at: now },
      { id: 'agent-2', name: '李四', role: 'agent' as UserRole, created_at: now },
      { id: 'agent-3', name: '王五', role: 'agent' as UserRole, created_at: now },
      { id: 'super-1', name: '赵主管', role: 'supervisor' as UserRole, created_at: now },
    ];
    scheduleSave();
    console.log('Initialized fresh database');
  }
}

type WhereCondition = Record<string, any>;

function matchRow(row: any, where: WhereCondition): boolean {
  for (const key in where) {
    if (where[key] === undefined || where[key] === null) {
      if (row[key] !== null && row[key] !== undefined) return false;
    } else if (row[key] !== where[key]) {
      return false;
    }
  }
  return true;
}

class Table<T extends { id: string }> {
  constructor(private list: () => T[]) {}

  all(where?: WhereCondition, orderBy?: { key: string; dir?: 'asc' | 'desc' }[]): T[] {
    let result = where ? this.list().filter(r => matchRow(r, where)) : [...this.list()];
    if (orderBy) {
      result.sort((a, b) => {
        for (const o of orderBy) {
          const va = (a as any)[o.key];
          const vb = (b as any)[o.key];
          if (va < vb) return o.dir === 'desc' ? 1 : -1;
          if (va > vb) return o.dir === 'desc' ? -1 : 1;
        }
        return 0;
      });
    }
    return result;
  }

  get(where: WhereCondition): T | undefined {
    return this.list().find(r => matchRow(r, where));
  }

  insert(row: T) {
    this.list().push(row);
    scheduleSave();
  }

  update(where: WhereCondition, patch: Partial<T>) {
    const rows = this.list();
    let count = 0;
    for (let i = 0; i < rows.length; i++) {
      if (matchRow(rows[i], where)) {
        rows[i] = { ...rows[i], ...patch } as T;
        count++;
      }
    }
    if (count > 0) scheduleSave();
    return count;
  }

  delete(where: WhereCondition) {
    const before = this.list().length;
    store.tickets = store.tickets.filter(r => !matchRow(r, where)) as any;
    store.timeline = store.timeline.filter(r => !matchRow(r, where)) as any;
    store.attachments = store.attachments.filter(r => !matchRow(r, where)) as any;
    const after = this.list().length;
    if (before !== after) scheduleSave();
    return before - after;
  }

  custom<R>(fn: (rows: T[]) => R): R {
    return fn(this.list());
  }
}

export const tables = {
  users: new Table<User>(() => store.users),
  tickets: new Table<Ticket>(() => store.tickets),
  timeline: new Table<TimelineEntry>(() => store.timeline),
  attachments: new Table<AttachmentMeta>(() => store.attachments),
};

class StatementSim {
  constructor(private sql: string) {}
  run(...params: any[]) {
    const sql = this.sql.trim().toUpperCase();
    if (sql.startsWith('INSERT INTO USERS')) {
      tables.users.insert({
        id: params[0], name: params[1], role: params[2], created_at: params[3],
      } as User);
      return { changes: 1 };
    }
    if (sql.startsWith('INSERT INTO TICKETS')) {
      const keys = ['id','query_code','title','description','contact_email','status','priority','assigned_to','assignee_name','created_at','updated_at','resolved_at','closed_at','last_response_at'];
      const obj: any = {};
      keys.forEach((k, i) => { obj[k] = params[i] ?? null; });
      tables.tickets.insert(obj as Ticket);
      return { changes: 1 };
    }
    if (sql.startsWith('INSERT INTO TIMELINE')) {
      const keys = ['id','ticket_id','type','content','author_id','author_name','author_role','is_internal','old_value','new_value','created_at'];
      const obj: any = {};
      keys.forEach((k, i) => { obj[k] = params[i] ?? null; });
      obj.is_internal = obj.is_internal === 1 ? true : obj.is_internal === 0 ? false : obj.is_internal;
      tables.timeline.insert(obj as TimelineEntry);
      return { changes: 1 };
    }
    if (sql.startsWith('INSERT INTO ATTACHMENTS')) {
      const keys = ['id','ticket_id','filename','size','mime_type','uploaded_at','uploaded_by'];
      const obj: any = {};
      keys.forEach((k, i) => { obj[k] = params[i] ?? null; });
      tables.attachments.insert(obj as AttachmentMeta);
      return { changes: 1 };
    }
    if (sql.startsWith('UPDATE TICKETS')) {
      const setClauses = this.sql.match(/SET (.+?) WHERE/i)?.[1] || '';
      const setKeys = setClauses.split(',').map(s => s.trim().split('=')[0].trim());
      const whereKey = this.sql.match(/WHERE (.+)$/i)?.[1].trim().split('=')[0].trim() || 'id';
      const whereValue = params[params.length - 1];
      const patch: any = {};
      setKeys.forEach((k, i) => { patch[k] = params[i] ?? null; });
      return tables.tickets.update({ [whereKey]: whereValue }, patch);
    }
    return { changes: 0 };
  }

  all(...params: any[]): any[] {
    const sql = this.sql.toUpperCase();
    if (sql.includes('FROM USERS')) {
      if (sql.includes('ROLE IN')) {
        return tables.users.all().filter(u => u.role === 'agent' || u.role === 'supervisor')
          .sort((a, b) => a.name.localeCompare(b.name));
      }
      if (sql.includes("ROLE = 'AGENT'")) {
        return tables.users.all().filter(u => u.role === 'agent').sort((a, b) => a.name.localeCompare(b.name));
      }
      return tables.users.all();
    }
    if (sql.includes('FROM TICKETS')) {
      if (sql.includes('GROUP BY')) return [];
      let results = tables.tickets.all();
      if (sql.includes('STATUS = ?')) {
        const statusIdx = sql.indexOf('STATUS = ?');
        const assignedIdx = sql.indexOf('ASSIGNED_TO');
        let si = 0, ai = -1;
        if (statusIdx >= 0) {
          if (assignedIdx > statusIdx) { ai = 1; si = 0; }
        }
        results = results.filter(t => t.status === params[si]);
        if (ai >= 0) {
          if (params[ai] === null || params[ai] === undefined) {
            results = results.filter(t => t.assigned_to === null);
          } else {
            results = results.filter(t => t.assigned_to === params[ai]);
          }
        }
      }
      if (sql.includes('ASSIGNED_TO IS NOT NULL')) {
        results = results.filter(t => t.assigned_to !== null);
        const wherePriority = sql.includes('PRIORITY = ?');
        const whereAssigned = sql.includes('AND ASSIGNED_TO = ?');
        if (wherePriority && !whereAssigned) {
          results = results.filter(t => t.priority === params[0]);
        } else if (whereAssigned) {
          let pi = 0, ai = 1;
          if (!wherePriority) { pi = -1; ai = 0; }
          if (pi >= 0) results = results.filter(t => t.priority === params[pi]);
          results = results.filter(t => t.assigned_to === params[ai]);
        }
      }
      const pOrder = { urgent: 1, high: 2, medium: 3, low: 4 } as Record<string, number>;
      results.sort((a, b) => {
        const pa = pOrder[a.priority] ?? 5;
        const pb = pOrder[b.priority] ?? 5;
        if (pa !== pb) return pa - pb;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
      return results;
    }
    if (sql.includes('FROM TIMELINE')) {
      const ticketId = this.sql.includes('?') ? params[0] : null;
      let list = tables.timeline.all();
      if (ticketId) list = list.filter(t => t.ticket_id === ticketId);
      if (sql.includes('IS_INTERNAL = 0')) list = list.filter(t => !t.is_internal);
      list.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      return list;
    }
    if (sql.includes('FROM ATTACHMENTS')) {
      const ticketId = this.sql.includes('?') ? params[0] : null;
      let list = tables.attachments.all();
      if (ticketId) list = list.filter(a => a.ticket_id === ticketId);
      return list;
    }
    if (sql.includes('COUNT(*)') && sql.includes('FROM USERS')) {
      return [{ c: tables.users.all().length }];
    }
    if (sql.includes('GROUP BY STATUS') && sql.includes('COUNT(*)')) {
      const byStatus: Record<string, number> = {};
      for (const t of tables.tickets.all()) byStatus[t.status] = (byStatus[t.status] || 0) + 1;
      return Object.entries(byStatus).map(([status, c]) => ({ status, c }));
    }
    if (sql.includes('GROUP BY CONTACT_EMAIL')) {
      const byEmail: Record<string, number> = {};
      for (const t of tables.tickets.all()) byEmail[t.contact_email] = (byEmail[t.contact_email] || 0) + 1;
      return Object.entries(byEmail)
        .filter(([_, c]) => c > 1)
        .map(([contact_email, c]) => ({ contact_email, c }))
        .sort((a, b) => b.c - a.c);
    }
    return [];
  }

  get(...params: any[]): any | undefined {
    const results = this.all(...params);
    return results[0];
  }
}

export const db = {
  pragma: () => {},
  exec: () => {},
  prepare: (sql: string) => new StatementSim(sql),
  tables,
};

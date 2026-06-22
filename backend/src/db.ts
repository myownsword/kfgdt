import fs from 'fs';
import path from 'path';
const { DatabaseSync } = require('node:sqlite');
import type { Ticket, TimelineEntry, AttachmentMeta, User } from './types';
import type { TicketStatus, TicketPriority, UserRole } from './types';

const DB_PATH = path.join(__dirname, '..', 'tickets.db');
const LEGACY_DATA_PATH = path.join(__dirname, '..', 'data.json');

export type DatabaseSyncType = any;
export let db: DatabaseSyncType;

export function initDb() {
  console.log(`Using SQLite database at: ${DB_PATH}`);
  db = new DatabaseSync(DB_PATH);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('guest', 'agent', 'supervisor')),
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      query_code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      contact_email TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('new', 'in_progress', 'waiting_user', 'resolved', 'closed')),
      priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
      assigned_to TEXT REFERENCES users(id),
      assignee_name TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT,
      closed_at TEXT,
      last_response_at TEXT
    );

    CREATE TABLE IF NOT EXISTS timeline (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      content TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      is_internal INTEGER NOT NULL DEFAULT 0,
      old_value TEXT,
      new_value TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      size INTEGER NOT NULL,
      mime_type TEXT NOT NULL,
      uploaded_at TEXT NOT NULL,
      uploaded_by TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_tickets_assigned ON tickets(assigned_to);
    CREATE INDEX IF NOT EXISTS idx_tickets_priority ON tickets(priority);
    CREATE INDEX IF NOT EXISTS idx_timeline_ticket ON timeline(ticket_id);
    CREATE INDEX IF NOT EXISTS idx_attachments_ticket ON attachments(ticket_id);
  `);

  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount === 0) {
    console.log('Initializing default users...');
    const now = new Date().toISOString();
    const insertUser = db.prepare('INSERT INTO users (id, name, role, created_at) VALUES (?, ?, ?, ?)');
    insertUser.run('agent-1', '张三', 'agent', now);
    insertUser.run('agent-2', '李四', 'agent', now);
    insertUser.run('agent-3', '王五', 'agent', now);
    insertUser.run('super-1', '赵主管', 'supervisor', now);
  }

  migrateLegacyData();

  const ticketCount = (db.prepare('SELECT COUNT(*) as c FROM tickets').get() as { c: number }).c;
  console.log(`SQLite initialized: ${ticketCount} tickets in database`);
}

function migrateLegacyData() {
  if (!fs.existsSync(LEGACY_DATA_PATH)) return;

  try {
    console.log('Found legacy data.json, migrating to SQLite...');
    const raw = fs.readFileSync(LEGACY_DATA_PATH, 'utf-8');
    const legacy = JSON.parse(raw);

    const insertUser = db.prepare('INSERT OR IGNORE INTO users (id, name, role, created_at) VALUES (?, ?, ?, ?)');
    const insertTicket = db.prepare(`INSERT OR IGNORE INTO tickets (
      id, query_code, title, description, contact_email, status, priority,
      assigned_to, assignee_name, created_at, updated_at, resolved_at, closed_at, last_response_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertTimeline = db.prepare(`INSERT OR IGNORE INTO timeline (
      id, ticket_id, type, content, author_id, author_name, author_role,
      is_internal, old_value, new_value, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertAttachment = db.prepare(`INSERT OR IGNORE INTO attachments (
      id, ticket_id, filename, size, mime_type, uploaded_at, uploaded_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`);

    let migrated = 0;
    for (const u of legacy.users || []) {
      insertUser.run(u.id, u.name, u.role, u.created_at || new Date().toISOString());
    }
    for (const t of legacy.tickets || []) {
      insertTicket.run(
        t.id, t.query_code, t.title, t.description, t.contact_email, t.status, t.priority,
        t.assigned_to, t.assignee_name, t.created_at, t.updated_at, t.resolved_at, t.closed_at, t.last_response_at
      );
      migrated++;
    }
    for (const tl of legacy.timeline || []) {
      insertTimeline.run(
        tl.id, tl.ticket_id, tl.type, tl.content, tl.author_id, tl.author_name, tl.author_role,
        tl.is_internal ? 1 : 0, tl.old_value || null, tl.new_value || null, tl.created_at
      );
    }
    for (const a of legacy.attachments || []) {
      insertAttachment.run(a.id, a.ticket_id, a.filename, a.size, a.mime_type, a.uploaded_at, a.uploaded_by);
    }

    console.log(`Migration complete: ${migrated} tickets imported from JSON`);

    const backupPath = LEGACY_DATA_PATH + '.bak';
    fs.renameSync(LEGACY_DATA_PATH, backupPath);
    console.log(`Legacy data backed up to: ${backupPath}`);
  } catch (e) {
    console.error('Migration failed:', e);
  }
}

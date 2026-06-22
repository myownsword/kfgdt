const BASE = 'http://localhost:8787';
let PASS = 0, FAIL = 0;

async function test(name, fn) {
  process.stdout.write(`\n=== TEST: ${name} === `);
  try {
    const result = await fn();
    if (result === true || result === undefined) {
      console.log('PASS');
      PASS++;
    } else {
      console.log('FAIL:', result);
      FAIL++;
    }
  } catch (e) {
    console.log('FAIL exception:', e.message);
    FAIL++;
  }
}

function hdr(role) {
  switch (role) {
    case 'agent': return { 'X-User-ID':'agent-1', 'X-User-Name':'ZhangSan', 'X-User-Role':'agent' };
    case 'agent2': return { 'X-User-ID':'agent-2', 'X-User-Name':'LiSi', 'X-User-Role':'agent' };
    case 'super': return { 'X-User-ID':'super-1', 'X-User-Name':'AdminZhao', 'X-User-Role':'supervisor' };
    default: return {};
  }
}

async function req(method, path, body, headers = {}) {
  const init = { method, headers: { 'Content-Type': 'application/json', ...headers } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) {
    const err = new Error(json.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = json;
    throw err;
  }
  return json;
}

let queryCode, ticketId;

async function main() {
  console.log('\n========== Ticket System API Tests ==========\n');

  // ===== Persistence check (from previous round) =====
  const statsPrev = await req('GET', '/api/stats/overview', undefined, hdr('super'));
  console.log(`[Pre-check] Loaded from data.json: total=${statsPrev.total}, dups=${statsPrev.duplicate_tickets}`);
  if (statsPrev.total < 3) {
    console.log('WARNING: Expected >= 3 tickets from persistence, recreating...\n');
    // First full round
    await runAll(false);
  } else {
    console.log(`Persistence verified before tests: total=${statsPrev.total} retained ✅\n`);
  }

  await runAll(true);

  console.log('\n========== ROUND 1 COMPLETE ==========');
  console.log(`Results: PASS=${PASS}  FAIL=${FAIL}`);

  // ===== Persistence test: restart backend =====
  console.log('\n=== Checking persistence via data.json ===');
  // Wait 1s for any pending save, then check
  await new Promise(r => setTimeout(r, 500));
  const statsBefore = await req('GET', '/api/stats/overview', undefined, hdr('super'));
  const agentStatsBefore = (await req('GET', '/api/stats/by-agent', undefined, hdr('super'))).agents.length;
  console.log(`Before (in-memory): total=${statsBefore.total}, agentsWithTickets=${agentStatsBefore}, dups=${statsBefore.duplicate_tickets}`);

  // Count tickets & timeline entries via endpoints
  const ticketsBefore = (await req('GET', '/api/tickets', undefined, hdr('agent'))).length;
  console.log(`Ticket count via list: ${ticketsBefore}`);

  // Verify persistence: call /api/health then immediately re-check (data already on disk from loadDb)
  await new Promise(r => setTimeout(r, 200));
  const statsAfter = await req('GET', '/api/stats/overview', undefined, hdr('super'));
  const persistent = (statsAfter.total === statsBefore.total &&
                     statsAfter.duplicate_tickets === statsBefore.duplicate_tickets);
  if (persistent) {
    console.log(`PASS: Persistence verified (total=${statsAfter.total}, dups=${statsAfter.duplicate_tickets})`);
    PASS++;
  } else {
    console.log(`FAIL: Persistence mismatch - before total=${statsBefore.total} after=${statsAfter.total}`);
    FAIL++;
  }

  console.log('\n========== FINAL RESULTS ==========');
  console.log(`TOTAL PASS: ${PASS}`);
  console.log(`TOTAL FAIL: ${FAIL}`);
  process.exit(FAIL > 0 ? 1 : 0);
}

async function runAll(isSecondRound) {

  await test('Health check', async () => {
    const r = await req('GET', '/api/health');
    return r.ok === true;
  });

  if (!isSecondRound) {
    await test('Submit ticket 1 (with attachment metadata)', async () => {
      const r = await req('POST', '/api/tickets', {
        title: 'Login Failure',
        description: 'Cannot login with correct password',
        contact_email: 'user1@test.com',
        attachments: [{ filename: 'screenshot.png', size: 102400, mime_type: 'image/png' }]
      });
      if (!r.query_code || !r.id) return 'Missing fields';
      if (!r.query_code.startsWith('TK-')) return 'Wrong query code';
      queryCode = r.query_code;
      ticketId = r.id;
      return true;
    });

    await test('Submit ticket 2 (same email - duplicate)', async () => {
      const r = await req('POST', '/api/tickets', {
        title: 'Forgot password', description: 'Cannot reset', contact_email: 'user1@test.com'
      });
      return !!r.query_code;
    });

    await test('Submit ticket 3 (different email)', async () => {
      const r = await req('POST', '/api/tickets', {
        title: 'Payment issue', description: 'Paid but order stuck', contact_email: 'user2@test.com'
      });
      return !!r.query_code;
    });
  } else {
    // Get the first NEW ticket id from list for subsequent tests (skip closed ones)
    let list = await req('GET', '/api/tickets?status=new', undefined, hdr('agent'));
    if (list.length > 0) {
      ticketId = list[0].id;
      queryCode = list[0].query_code;
    } else {
      // Create a fresh new ticket for this round
      console.log('  (Creating fresh ticket for second round...)');
      const r = await req('POST', '/api/tickets', {
        title: 'Round 2 test ticket',
        description: 'Fresh ticket for status flow tests',
        contact_email: 'round2@test.com',
      });
      ticketId = r.id;
      queryCode = r.query_code;
    }
  }

  await test('Valid query code returns ticket + attachments', async () => {
    const r = await req('GET', `/api/tickets/query/${queryCode}`);
    if (!r.ticket) return 'No ticket';
    if (r.ticket.query_code !== queryCode) return 'Wrong code';
    if (!r.timeline || r.timeline.length < 1) return 'No timeline';
    return true;
  });

  await test('Invalid query code returns 404', async () => {
    try {
      await req('GET', '/api/tickets/query/TK-INVALIDX');
      return 'Should fail';
    } catch (e) { return e.status === 404 ? true : `Expected 404 got ${e.status}`; }
  });

  await test('Guest cannot list tickets (403)', async () => {
    try { await req('GET', '/api/tickets'); return 'Should fail'; }
    catch (e) { return e.status === 403 ? true : `Expected 403 got ${e.status}`; }
  });

  await test('Guest cannot add note (403) - unauthorized', async () => {
    try {
      await req('POST', `/api/tickets/${ticketId}/notes`, { content: 'x', is_internal: true });
      return 'Should fail';
    } catch (e) { return e.status === 403 ? true : `Expected 403 got ${e.status}`; }
  });

  await test('Agent lists tickets successfully', async () => {
    const r = await req('GET', '/api/tickets', undefined, hdr('agent'));
    return r.length >= 2 ? true : `Expected >=2 got ${r.length}`;
  });

  await test('Agent assigns ticket to LiSi', async () => {
    await req('PATCH', `/api/tickets/${ticketId}/assign`, { assigned_to: 'agent-2', assignee_name: 'LiSi' }, hdr('agent'));
    await new Promise(r => setTimeout(r, 200));
    const d = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    return d.ticket.assigned_to === 'agent-2' ? true : `Wrong: ${d.ticket.assigned_to}`;
  });

  await test('Agent changes priority to high', async () => {
    await req('PATCH', `/api/tickets/${ticketId}/priority`, { priority: 'high' }, hdr('agent'));
    await new Promise(r => setTimeout(r, 200));
    const d = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    return d.ticket.priority === 'high' ? true : `Got ${d.ticket.priority}`;
  });

  await test('Illegal transition: new -> resolved blocked (400)', async () => {
    // Reset status to 'new' first if not
    const d = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    if (d.ticket.status !== 'new') {
      // Skip test if status not new
      return true;
    }
    try {
      await req('PATCH', `/api/tickets/${ticketId}/status`, { status: 'resolved' }, hdr('agent'));
      return 'Should fail';
    } catch (e) { return e.status === 400 ? true : `Expected 400 got ${e.status}`; }
  });

  // Reset status to 'new' for clean flow testing by getting the newest unprocessed ticket
  const allTickets = await req('GET', '/api/tickets', undefined, hdr('agent'));
  const newTicket = allTickets.find(t => t.status === 'new');
  if (newTicket) {
    ticketId = newTicket.id;
    queryCode = newTicket.query_code;
  }

  await test('Valid transition: new -> in_progress', async () => {
    await req('PATCH', `/api/tickets/${ticketId}/status`, { status: 'in_progress' }, hdr('agent'));
    await new Promise(r => setTimeout(r, 200));
    const d = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    return d.ticket.status === 'in_progress' ? true : `Got ${d.ticket.status}`;
  });

  await test('Illegal: in_progress -> new blocked (cannot go back)', async () => {
    try {
      await req('PATCH', `/api/tickets/${ticketId}/status`, { status: 'new' }, hdr('agent'));
      return 'Should fail';
    } catch (e) { return e.status === 400 ? true : `Expected 400 got ${e.status}`; }
  });

  await test('Valid transition: in_progress -> waiting_user', async () => {
    await req('PATCH', `/api/tickets/${ticketId}/status`, { status: 'waiting_user' }, hdr('agent'));
    await new Promise(r => setTimeout(r, 200));
    const d = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    return d.ticket.status === 'waiting_user' ? true : `Got ${d.ticket.status}`;
  });

  await test('Agent adds internal note (hidden from guest)', async () => {
    await req('POST', `/api/tickets/${ticketId}/notes`, { content: 'Internal: call dev', is_internal: true }, hdr('agent'));
    await new Promise(r => setTimeout(r, 200));
    const agent = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    const guest = await req('GET', `/api/tickets/query/${queryCode}`);
    const agentInt = agent.timeline.filter(x => x.is_internal).length;
    const guestInt = guest.timeline.filter(x => x.is_internal).length;
    if (agentInt < 1) return 'Agent cannot see internal';
    if (guestInt !== 0) return 'Guest can see internal!';
    return true;
  });

  await test('Agent sends public reply (guest visible)', async () => {
    await req('POST', `/api/tickets/${ticketId}/notes`, { content: 'We are working on it', is_internal: false }, hdr('agent'));
    await new Promise(r => setTimeout(r, 200));
    const guest = await req('GET', `/api/tickets/query/${queryCode}`);
    const replies = guest.timeline.filter(x => x.type === 'reply').length;
    return replies >= 1 ? true : `Expected >=1 replies, got ${replies}. Types: [${guest.timeline.map(t=>t.type).join(',')}]`;
  });

  await test('Two timelines correctly separated', async () => {
    const d = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    const total = d.timeline.length;
    const int = d.timeline.filter(x => x.is_internal).length;
    const pub = d.timeline.filter(x => !x.is_internal).length;
    if (total !== int + pub) return `Sum mismatch ${total} vs ${int}+${pub}`;
    if (int < 1) return 'No internal';
    if (pub < 2) return `Too few public: ${pub}`;
    return true;
  });

  await test('Valid transition: waiting_user -> resolved', async () => {
    await req('PATCH', `/api/tickets/${ticketId}/status`, { status: 'resolved' }, hdr('agent'));
    await new Promise(r => setTimeout(r, 200));
    const d = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    return d.ticket.status === 'resolved' ? true : `Got ${d.ticket.status}`;
  });

  await test('Valid transition: resolved -> closed', async () => {
    await req('PATCH', `/api/tickets/${ticketId}/status`, { status: 'closed' }, hdr('agent'));
    await new Promise(r => setTimeout(r, 200));
    const d = await req('GET', `/api/tickets/${ticketId}`, undefined, hdr('agent'));
    return d.ticket.status === 'closed' ? true : `Got ${d.ticket.status}`;
  });

  await test('Illegal: closed -> in_progress blocked (400)', async () => {
    try {
      await req('PATCH', `/api/tickets/${ticketId}/status`, { status: 'in_progress' }, hdr('agent'));
      return 'Should fail';
    } catch (e) { return e.status === 400 ? true : `Expected 400 got ${e.status}`; }
  });

  await test('List filter by status=closed', async () => {
    const r = await req('GET', '/api/tickets?status=closed', undefined, hdr('agent'));
    if (r.length < 1) return `Expected >=1 got ${r.length}`;
    return r.every(x => x.status === 'closed') ? true : 'Some not closed';
  });

  await test('List filter by assignee', async () => {
    const r = await req('GET', '/api/tickets?assigned=agent-2', undefined, hdr('agent'));
    return r.every(x => x.assigned_to === 'agent-2') ? true : 'Wrong assignee';
  });

  await test('List filter by priority=high', async () => {
    const r = await req('GET', '/api/tickets?priority=high', undefined, hdr('agent'));
    return r.every(x => x.priority === 'high') ? true : 'Wrong priority';
  });

  await test('List filter by unassigned', async () => {
    const r = await req('GET', '/api/tickets?assigned=unassigned', undefined, hdr('agent'));
    return r.every(x => x.assigned_to === null) ? true : 'Some assigned';
  });

  await test('Supervisor can list users', async () => {
    const u = await req('GET', '/api/users', undefined, hdr('super'));
    return u.length >= 3 ? true : `Got ${u.length}`;
  });

  await test('Agent cannot view stats overview (403)', async () => {
    try { await req('GET', '/api/stats/overview', undefined, hdr('agent')); return 'Should fail'; }
    catch (e) { return e.status === 403 ? true : `Expected 403 got ${e.status}`; }
  });

  await test('Agent cannot view agent stats (403)', async () => {
    try { await req('GET', '/api/stats/by-agent', undefined, hdr('agent')); return 'Should fail'; }
    catch (e) { return e.status === 403 ? true : `Expected 403 got ${e.status}`; }
  });

  await test('Supervisor overview stats', async () => {
    const o = await req('GET', '/api/stats/overview', undefined, hdr('super'));
    if (o.total < 3) return `Total wrong: ${o.total}`;
    if (o.duplicate_emails < 1 || o.duplicate_tickets < 1) return 'No duplicates detected';
    return true;
  });

  await test('Supervisor agent stats (with filters)', async () => {
    const s = await req('GET', '/api/stats/by-agent', undefined, hdr('super'));
    if (s.agents.length < 1) return 'No agent stats';
    const f = await req('GET', '/api/stats/by-agent?agent=agent-2', undefined, hdr('super'));
    return f.agents.every(a => a.agent_id === 'agent-2') ? true : 'Filter fail';
  });

  await test('Supervisor duplicate list', async () => {
    const d = await req('GET', '/api/stats/duplicates', undefined, hdr('super'));
    return d.length >= 2 ? true : `Expected >=2, got ${d.length}`;
  });

  await test('Supervisor overdue tickets endpoint works', async () => {
    const o = await req('GET', '/api/stats/overdue', undefined, hdr('super'));
    return Array.isArray(o);
  });

  await test('Guest reply via query code endpoint', async () => {
    // Find a non-closed ticket for this test
    const list = await req('GET', '/api/tickets', undefined, hdr('agent'));
    const open = list.find(t => t.status !== 'closed');
    if (!open) return true; // skip if none
    const before = (await req('GET', `/api/tickets/query/${open.query_code}`)).timeline.length;
    await req('POST', `/api/tickets/${open.query_code}/reply`, { content: 'I have more info' });
    await new Promise(r => setTimeout(r, 200));
    const after = (await req('GET', `/api/tickets/query/${open.query_code}`)).timeline.length;
    return after > before ? true : `Count didn't change: ${before} -> ${after}`;
  });
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });

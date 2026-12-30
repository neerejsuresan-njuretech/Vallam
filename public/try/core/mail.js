// Email: what goes out, in whose words, and what became of it. This file only writes to the outbox. The
// host (src/server/post.js) takes letters from it, sends them through the company's own mail account, and
// writes back what happened.
import { op, view } from './engine.js';
import { docsPdf, statementPdf, slipsPdf, receiptPdf, fileName } from './paper.js';
import { TYPES } from './docs.js';
import { invite } from './letters.js';
import { fail, need, id, str, int, bool, email, oneOf, rupees, dayText, monthText, daysBetween, addDays } from './util.js';

/** Which rights a kind of letter belongs to. */
const AREA = { quote: 'sales', so: 'sales', dn: 'sales', inv: 'sales', cn: 'sales', po: 'purchases', dbn: 'purchases', receipt: 'accounts', overdue: 'sales', statement: 'accounts', payslip: 'payroll', invite: 'admin', reset: 'admin', test: 'admin', note: 'accounts' };
export const WORDS = {
  quote: ['Quotation {number} from {company}', 'Dear {name},\n\nPlease find our quotation {number} for {amount} attached. It is valid until {due}.\n\nReply to this email if you have a question or would like a change.\n\nThank you,\n{person}\n{company}'],
  so: ['Your order {number} with {company}', 'Dear {name},\n\nThank you for your order. We have confirmed it as {number}, and the details are attached. The total is {amount}.\n\nThank you,\n{person}\n{company}'],
  dn: ['Delivery {number} from {company}', 'Dear {name},\n\nThe goods on delivery {number} are on their way. The delivery challan is attached.\n\nThank you,\n{person}\n{company}'],
  inv: ['Invoice {number} from {company}', 'Dear {name},\n\nPlease find invoice {number} dated {date} attached. The amount to pay is {balance}, due on {due}.\n\nThank you for your business,\n{person}\n{company}'],
  cn: ['Credit note {number} from {company}', 'Dear {name},\n\nWe have made credit note {number} for {amount}. It is attached.\n\nThank you,\n{person}\n{company}'],
  po: ['Purchase order {number} from {company}', 'Dear {name},\n\nPlease find our purchase order {number} for {amount} attached. Please confirm it, with the date you can deliver.\n\nThank you,\n{person}\n{company}'],
  dbn: ['Debit note {number} from {company}', 'Dear {name},\n\nWe have made debit note {number} for {amount}. It is attached.\n\nThank you,\n{person}\n{company}'],
  receipt: ['Receipt {number} from {company}', 'Dear {name},\n\nThank you. We received {amount} on {date}. The receipt is attached.\n\n{person}\n{company}'],
  overdue: ['Reminder: invoice {number} was due on {due}', 'Dear {name},\n\nOur records show {balance} still to pay on invoice {number}, which was due on {due}. A copy is attached.\n\nIf you have already paid, please ignore this message.\n\nThank you,\n{person}\n{company}'],
  statement: ['Your account with {company}', 'Dear {name},\n\nYour statement up to {date} is attached. The balance is {balance}.\n\nThank you,\n{person}\n{company}'],
  payslip: ['Your payslip for {month}', 'Dear {name},\n\nYour payslip for {month} is attached.\n\n{company}'],
};
const NAMES = { quote: 'Quotation', so: 'Order confirmation', dn: 'Delivery', inv: 'Invoice', cn: 'Credit note', po: 'Purchase order', dbn: 'Debit note', receipt: 'Receipt', overdue: 'Payment reminder', statement: 'Statement', payslip: 'Payslip' };
const words = (ctx, kind) => ctx.get('SELECT subject, body FROM email_words WHERE kind = ?', [kind]) || { subject: WORDS[kind][0], body: WORDS[kind][1] };
const fill = (t, v) => t.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? '').replace(/[ \t]+$/gm, '');
export const setup = (ctx) => { const v = ctx.val("SELECT value FROM private WHERE key = 'mail'"); return v ? JSON.parse(v) : null; };
const may = (ctx, kind, level) => ctx.can(AREA[kind] || 'accounts', level) || (AREA[kind] !== 'payroll' && AREA[kind] !== 'admin' && ctx.can('accounts', level));

// ---- writing a letter -------------------------------------------------------------------------------------------
/** The letter for a paper, with everything filled in. ref is the id of the document, party, payment or payslip. */
function letter(ctx, kind, ref) {
  const c = ctx.cfg, base = { company: c.name, person: ctx.system ? c.name : ctx.who, date: dayText(ctx.today) }; let v, to, party = null, attach, entity;
  if (TYPES[kind] || kind === 'overdue') {
    const d = ctx.row('docs', id(ref, 'Document'), 'Document'), p = ctx.row('parties', d.party_id, 'Party');
    need(kind === 'overdue' ? d.type === 'inv' : d.type === kind, 'That is a different kind of paper.');
    need(d.no && d.status !== 'cancelled' && (d.status !== 'draft' || TYPES[d.type].early), `${d.no || 'A draft'} can’t be sent yet. Post it first.`);
    if (kind === 'overdue') need(d.status === 'posted' && d.settled < d.total, `${d.no} is already paid.`);
    v = { name: p.contact || p.name, number: d.no, date: dayText(d.date), due: d.due_date ? dayText(d.due_date) : '', amount: rupees(d.total), balance: rupees(d.total - d.settled), days: String(d.due_date ? Math.max(0, daysBetween(d.due_date, ctx.today)) : 0) };
    to = p.email; party = p.id; attach = [{ kind: 'doc', id: d.id, name: `${fileName(d.no)}.pdf` }]; entity = [d.type, d.id];
  } else if (kind === 'receipt') {
    const x = ctx.row('payments', id(ref, 'Payment'), 'Payment'), p = ctx.row('parties', x.party_id, 'Party'); need(x.status === 'posted', `${x.no} is cancelled.`);
    v = { name: p.contact || p.name, number: x.no, date: dayText(x.date), amount: rupees(x.total) }; to = p.email; party = p.id; attach = [{ kind: 'pay', id: x.id, name: `${fileName(x.no)}.pdf` }]; entity = ['pay', x.id];
  } else if (kind === 'statement') {
    const p = ctx.row('parties', id(ref, 'Party'), 'Party'), s = ctx.call('report.statement', { party_id: p.id, from: ctx.fy, to: ctx.today });
    v = { name: p.contact || p.name, balance: rupees(s.close) }; to = p.email; party = p.id; attach = [{ kind: 'statement', id: p.id, from: ctx.fy, to: ctx.today, name: `Statement-${fileName(p.name)}.pdf` }]; entity = ['party', p.id];
  } else if (kind === 'payslip') {
    const s = ctx.row('payslips', id(ref, 'Payslip'), 'Payslip'), r = ctx.row('payruns', s.payrun_id, 'Pay run'), e = ctx.row('employees', s.employee_id, 'Staff member'); need(['approved', 'paid'].includes(r.status), 'Approve the pay run first.');
    v = { name: e.name, month: monthText(r.month) }; to = e.email; attach = [{ kind: 'slip', id: s.id, name: `Payslip-${fileName(e.name)}-${r.month}.pdf` }]; entity = ['payslip', s.id];
  } else fail('There is no such letter.');
  const w = words(ctx, kind);
  return { kind, to: to || '', cc: '', subject: fill(w.subject, { ...base, ...v }), body: fill(w.body, { ...base, ...v }), attach, entity: entity[0], entity_id: entity[1], party_id: party };
}
const addresses = (s, name) => str(s, name, { max: 500 }).split(/[,;\s]+/).filter(Boolean).map((x) => email(x, name));
/** Puts a letter in the outbox. A sample company's letters stay there. */
function put(ctx, l, step = null, secret) {
  const to = addresses(l.to, 'To'), cc = addresses(l.cc, 'Copy to'), demo = !!ctx.cfg.demo;
  need(to.length, 'There is no email address to send it to.');
  need(to.length + cc.length <= 20, 'Send it to 20 addresses at most.');
  if (!demo && !setup(ctx)) fail('Email isn’t set up yet. Someone with settings rights can do it under Email, Set up.', 409);
  const n = ctx.insert('emails', { at: ctx.now, by: ctx.who, kind: l.kind, to_addr: to.join(', '), cc: cc.join(', '), subject: str(l.subject, 'Subject', { req: true, max: 300 }).replace(/[\r\n]+/g, ' '), body: str(l.body, 'Message', { req: true, max: 20000 }), attach: JSON.stringify(l.attach || []), entity: l.entity || '', entity_id: l.entity_id ?? null, party_id: l.party_id ?? null, step, status: demo ? 'held' : 'queued', next_at: demo ? null : ctx.now });
  if (secret && !demo) ctx.run('INSERT INTO private (key, value) VALUES (?, ?)', [`mail:${n}`, secret]);
  return { id: n, held: demo };
}
view('mail.draft', 'any', (ctx, a) => { const kind = oneOf(a.kind, 'Letter', Object.keys(WORDS)); need(may(ctx, kind, 2), 'Your role doesn’t allow sending this.', 403); return { ...letter(ctx, kind, a.id), ready: !!ctx.cfg.demo || !!setup(ctx), demo: !!ctx.cfg.demo, name: NAMES[kind] }; });
const send = (ctx, kind, a) => {
  need(may(ctx, kind, 2), 'Your role doesn’t allow sending this.', 403);
  const l = letter(ctx, kind, a.id), r = put(ctx, { ...l, to: a.to ?? l.to, cc: a.cc ?? '', subject: a.subject ?? l.subject, body: a.body ?? l.body, attach: a.bare ? [] : l.attach });
  ctx.log('mail.send', l.entity, l.entity_id, `${NAMES[kind]} emailed to ${a.to ?? l.to}${r.held ? ' (kept in the outbox, since this is the sample company)' : ''}`);
  return r;
};
op('mail.document', 'any', (ctx, a) => { const t = ctx.row('docs', id(a.id, 'Document'), 'Document').type; need(WORDS[t], 'This kind of paper isn’t sent by email.'); return send(ctx, a.overdue ? 'overdue' : t, a); });
op('mail.payment', 'any', (ctx, a) => send(ctx, 'receipt', a));
op('mail.statement', 'any', (ctx, a) => send(ctx, 'statement', a));
op('mail.payslip', 'any', (ctx, a) => send(ctx, 'payslip', a));

/** A letter with no paper behind it, such as asking a supplier to file a bill. */
op('mail.note', ['accounts:2', 'purchases:2', 'sales:2'], (ctx, a) => { const r = put(ctx, { kind: 'note', to: a.to, cc: a.cc, subject: a.subject, body: a.body }); ctx.log('mail.send', 'mail', r.id, `Email sent to ${str(a.to, 'To', { max: 500 })}: ${str(a.subject, 'Subject', { max: 300 })}`); return r; });

// ---- the outbox --------------------------------------------------------------------------------------------------------
const seen = (ctx) => Object.keys(AREA).filter((k) => may(ctx, k, 1));
view('mail.list', 'any', (ctx, a) => {
  const kinds = seen(ctx), st = str(a.state, 'State'), q = `%${str(a.q, 'Search')}%`;
  need(kinds.length, 'Your role doesn’t allow this.', 403);
  return { ready: !!setup(ctx), demo: !!ctx.cfg.demo, rows: ctx.all(`SELECT id, at, by, kind, to_addr, cc, subject, attach, entity, entity_id, status, tries, error, sent_at FROM emails WHERE kind IN (${kinds.map(() => '?').join(', ')}) AND (? = '' OR status = ? OR (? = 'waiting' AND status IN ('queued', 'sending'))) AND (to_addr LIKE ? OR subject LIKE ?) ORDER BY id DESC LIMIT ?`, [...kinds, st, st, st, q, q, int(a.limit, 'Limit', { min: 1, max: 5000, def: 1000 })]).map((r) => ({ ...r, files: JSON.parse(r.attach).length, name: NAMES[r.kind] || { invite: 'Invitation', reset: 'Password reset', test: 'Test', note: 'Message' }[r.kind] })) };
});
view('mail.get', 'any', (ctx, a) => { const m = ctx.row('emails', id(a.id, 'Email'), 'Email'); need(may(ctx, m.kind, 1), 'Your role doesn’t allow this.', 403); return { ...m, attach: JSON.parse(m.attach) }; });
const mine = (ctx, n) => { const m = ctx.row('emails', id(n, 'Email'), 'Email'); need(may(ctx, m.kind, 2), 'Your role doesn’t allow this.', 403); return m; };
op('mail.again', 'any', (ctx, a) => { const m = mine(ctx, a.id); need(['failed', 'sent'].includes(m.status), m.status === 'held' ? 'The sample company never sends email.' : 'It is already on its way.'); need(!['invite', 'reset'].includes(m.kind), 'Make a new link instead. Each one is used once.'); need(setup(ctx), 'Email isn’t set up yet.'); ctx.update('emails', m.id, { status: 'queued', tries: 0, next_at: ctx.now, error: '' }); ctx.log('mail.again', m.entity || 'mail', m.entity_id, `Email to ${m.to_addr} sent again`); });
op('mail.drop', 'any', (ctx, a) => { const m = mine(ctx, a.id); need(['queued', 'failed', 'held'].includes(m.status), 'It has already gone out.'); ctx.run('DELETE FROM private WHERE key = ?', [`mail:${m.id}`]); ctx.run('DELETE FROM emails WHERE id = ?', [m.id]); ctx.log('mail.drop', m.entity || 'mail', m.entity_id, `Email to ${m.to_addr} taken out of the outbox: ${m.subject}`); });

// ---- the words ------------------------------------------------------------------------------------------------------------
view('mail.words', 'any', (ctx) => { need(seen(ctx).length, 'Your role doesn’t allow this.', 403); return Object.keys(WORDS).map((kind) => ({ id: kind, kind, name: NAMES[kind], ...words(ctx, kind), own: !!ctx.get('SELECT 1 FROM email_words WHERE kind = ?', [kind]) })); });
op('mail.words_save', ['admin:2', 'sales:3', 'accounts:3'], (ctx, a) => { const kind = oneOf(a.kind, 'Letter', Object.keys(WORDS)); if (bool(a.reset)) ctx.run('DELETE FROM email_words WHERE kind = ?', [kind]); else ctx.run('INSERT INTO email_words (kind, subject, body) VALUES (?, ?, ?) ON CONFLICT (kind) DO UPDATE SET subject = excluded.subject, body = excluded.body', [kind, str(a.subject, 'Subject', { req: true, max: 300 }), str(a.body, 'Message', { req: true, max: 20000 })]); ctx.log('mail.words', 'settings', null, `Words of the ${NAMES[kind].toLowerCase()} email ${bool(a.reset) ? 'put back' : 'changed'}`); });

// ---- setting up, and what only the host may call ----------------------------------------------------------------------------
view('mail.setup', 'admin:1', (ctx) => { const s = setup(ctx); return { ready: !!s, demo: !!ctx.cfg.demo, ...(s ? { host: s.host, port: s.port, user: s.user, from: s.from, name: s.name, at: s.at, by: s.by } : {}), remind_on: ctx.cfg.remind_on, remind_days: ctx.cfg.remind_days, mail_copy: ctx.cfg.mail_copy }; });
const host = (ctx) => need(ctx.system, 'Not allowed.', 403);
op('mail.setup_save', 'admin:3', (ctx, a) => {
  host(ctx);
  if (a.off) { ctx.run("DELETE FROM private WHERE key = 'mail'"); ctx.log('mail.setup', 'settings', null, 'Email account taken off'); return; }
  const old = setup(ctx), s = { host: str(a.host, 'Mail server', { req: true, max: 120 }).toLowerCase(), port: oneOf(+a.port, 'Port', [465, 587, 2525]), user: str(a.user, 'Sign-in name', { max: 200 }), from: email(a.from, 'Send from', true), name: str(a.name, 'Sender’s name', { max: 100 }).replace(/["\r\n<>]/g, '') || ctx.cfg.name, pass: a.pass || old?.pass || '', at: ctx.now, by: ctx.who };
  need(/^[a-z0-9.-]+\.[a-z]{2,}$/.test(s.host) || a.local, 'The mail server looks like smtp.example.com.');
  if (old && old.host !== s.host && !a.pass) fail('Type the password again, since the mail server changed.');
  ctx.run("INSERT INTO private (key, value) VALUES ('mail', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify(s)]);
  ctx.log('mail.setup', 'settings', null, `Email set up to go out from ${s.from}`);
});
op('mail.system', 'admin:3', (ctx, a) => { // invitations, password links and the test
  host(ctx);
  const kind = oneOf(a.kind, 'Letter', ['invite', 'reset', 'test']), c = ctx.cfg.name;
  const [subject, body] = { invite: [`${a.by} invited you to ${c}`, `Hello,\n\n${a.by} has invited you to work in ${c}’s books, as ${a.role}.\n\nOpen this address to accept. It works once, for 7 days:\n{link}\n\nIf you weren’t expecting this, you can ignore it.`], reset: ['Choose a new password', `Hello,\n\n${a.by} made a link for you to choose a new password. It works once, for a day:\n{link}\n\nIf you didn’t ask for it, tell ${a.by}, and don’t open it.`], test: [`Email from ${c} is working`, `Hello,\n\nThis is a test from Vallam. ${c} can now send its papers by email.`] }[kind];
  const r = put(ctx, { kind, to: a.to, subject, body, entity: 'member' }, null, a.link ? (kind === 'invite' ? JSON.stringify({ link: String(a.link), by: String(a.by), role: String(a.role) }) : String(a.link)) : undefined);
  ctx.log('mail.send', 'member', null, `${{ invite: 'Invitation', reset: 'Password link', test: 'Test email' }[kind]} emailed to ${a.to}`);
  return r;
});
/** The next letter to send, with its files made fresh. */
op('mail.take', 'admin:3', (ctx) => {
  host(ctx);
  ctx.run("UPDATE emails SET status = 'failed', error = 'Vallam stopped while sending this. Check whether it arrived before you send it again.' WHERE status = 'sending' AND next_at < ?", [new Date(Date.parse(ctx.now) - 10 * 60e3).toISOString()]);
  const s = setup(ctx), m = s && ctx.get("SELECT * FROM emails WHERE status = 'queued' AND next_at <= ? ORDER BY next_at, id LIMIT 1", [ctx.now]);
  if (!m) return { none: true };
  try {
    const files = JSON.parse(m.attach).map((x) => ({ name: x.name, data: (x.kind === 'doc' ? docsPdf(ctx, [x.id], x.name) : x.kind === 'pay' ? receiptPdf(ctx, [x.id]) : x.kind === 'slip' ? slipsPdf(ctx, [x.id]) : statementPdf(ctx, [x.id], x.from, x.to)).base64() }));
    ctx.update('emails', m.id, { status: 'sending', tries: m.tries + 1, next_at: ctx.now });
    const link = ctx.val('SELECT value FROM private WHERE key = ?', [`mail:${m.id}`]) || '', x = link.startsWith('{') ? JSON.parse(link) : { link };
    return { server: s, letter: { id: m.id, to: m.to_addr.split(', '), cc: m.cc ? m.cc.split(', ') : [], bcc: ctx.cfg.mail_copy && !['invite', 'reset', 'payslip'].includes(m.kind) ? [s.from] : [], subject: m.subject, body: m.body.replace('{link}', () => x.link), files, ...(x.by && /^https:/.test(x.link) ? { html: invite({ site: new URL(x.link).origin, by: x.by, role: x.role, company: ctx.cfg.name, link: x.link }).html } : {}) } };
  } catch (e) { if (!e.status) throw e; ctx.update('emails', m.id, { status: 'failed', error: e.message }); return { skipped: true }; }
});
op('mail.result', 'admin:3', (ctx, a) => {
  host(ctx);
  const m = ctx.get('SELECT * FROM emails WHERE id = ?', [a.id]); if (!m) return;
  if (a.sent) { ctx.update('emails', m.id, { status: 'sent', sent_at: ctx.now, error: '' }); ctx.run('DELETE FROM private WHERE key = ?', [`mail:${m.id}`]); if (TYPES[m.entity]) ctx.update('docs', m.entity_id, { emailed_at: ctx.now }); return; }
  const wait = [2, 15, 120][m.tries - 1], over = a.final || !wait;
  ctx.update('emails', m.id, { status: over ? 'failed' : 'queued', error: str(a.error, 'Error', { max: 300 }), next_at: over ? m.next_at : new Date(Date.parse(ctx.now) + wait * 60e3).toISOString() });
});
/** When the host should look again: now, at a time, or not at all. */
view('mail.due', 'admin:3', (ctx) => { host(ctx); return { at: setup(ctx) ? ctx.val("SELECT min(next_at) FROM emails WHERE status IN ('queued', 'sending')") ?? null : null, remind: !!ctx.cfg.remind_on && !ctx.cfg.demo && !!setup(ctx) }; });
/** Once a day: reminders for invoices that have just passed one of the chosen days. */
op('mail.daily', 'admin:3', (ctx) => {
  host(ctx);
  const days = ctx.cfg.remind_days; if (!ctx.cfg.remind_on || !days.length || ctx.cfg.demo || !setup(ctx)) return { made: 0 };
  let made = 0;
  for (const d of ctx.all("SELECT d.id, d.due_date, p.email FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type = 'inv' AND d.status = 'posted' AND d.settled < d.total AND d.due_date <= ? AND p.email <> '' AND d.counter = 0", [addDays(ctx.today, -days[0])])) {
    const late = daysBetween(d.due_date, ctx.today), step = days.filter((x) => x <= late).at(-1);
    if (late > days.at(-1) + 7 || ctx.get("SELECT 1 FROM emails WHERE kind = 'overdue' AND entity = 'inv' AND entity_id = ? AND (step >= ? OR at > ?)", [d.id, step, new Date(Date.parse(ctx.now) - 2 * 864e5).toISOString()])) continue;
    put(ctx, letter(ctx, 'overdue', d.id), step); made++;
  }
  if (made) ctx.log('mail.daily', 'mail', null, `${made} payment ${made === 1 ? 'reminder' : 'reminders'} sent`);
  return { made };
});

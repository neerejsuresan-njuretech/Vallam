// Accounts: chart, manual entries, money in and out without a customer or supplier, bank matching, GST settling, budgets.
import { op, view } from './engine.js';
import { post, reverseJournal, account, openPeriod } from './post.js';
import { fail, need, dayText, str, int, id, optId, bool, date, money, month, oneOf, sum, mulDiv, monthEnd, monthStart, monthText, rupees } from './util.js';

export const balanceSql = 'coalesce(sum(l.debit), 0) - coalesce(sum(l.credit), 0)';

view('accounts.list', ['accounts:1', 'reports:1'], (ctx, a) => {
  const d = date(a.date, 'Date', { def: ctx.today });
  return ctx.all(`SELECT a.*, coalesce((SELECT sum(l.debit) - sum(l.credit) FROM journal_lines l JOIN journals j ON j.id = l.journal_id WHERE l.account_id = a.id AND j.date <= ?), 0) AS balance FROM accounts a ORDER BY a.code`, [d]);
});
op('accounts.save', 'accounts:3', (ctx, a) => {
  const old = a.id ? ctx.row('accounts', id(a.id, 'Account'), 'Account') : null;
  a = { ...old, ...a };
  const r = {
    code: str(a.code, 'Account code', { req: true, max: 12 }), name: str(a.name, 'Account name', { req: true, max: 100 }), note: str(a.note, 'Note', { max: 300 }),
    grp: str(a.grp, 'Group', { req: true, max: 60 }), type: oneOf(a.type, 'Type', ['asset', 'liability', 'equity', 'income', 'expense']), money: bool(a.money), active: bool(a.active, true),
  };
  if (r.money && r.type !== 'asset' && r.type !== 'liability') fail('A cash or bank account has to be an asset or a liability.');
  if (old) {
    const used = ctx.val('SELECT count(*) FROM journal_lines WHERE account_id = ?', [old.id]);
    if (used && r.type !== old.type) fail('This account has entries, so its type can’t change.');
    if (old.role && !r.active) fail('The system posts to this account, so it has to stay active.');
    if (old.role && r.type !== old.type) fail('The system posts to this account, so its type can’t change.');
    if (old.role) r.money = old.money;
    ctx.update('accounts', old.id, r);
    ctx.log('accounts.save', 'account', old.id, `Account ${r.code} ${r.name} changed`);
    return { id: old.id };
  }
  const n = ctx.insert('accounts', r);
  ctx.log('accounts.save', 'account', n, `Account ${r.code} ${r.name} added`);
  return { id: n };
});

function freeAccount(ctx, accountId, what) {
  const a = ctx.row('accounts', id(accountId, what), what);
  need(a.active, `${a.name} is no longer in use.`);
  if (a.control) fail(`${a.name} is kept by the system. Use an invoice, bill, payment or stock entry instead, so the details stay in step.`);
  return a;
}
op('journals.post', 'accounts:2', (ctx, a) => {
  const d = date(a.date, 'Date', { def: ctx.today }), lines = Array.isArray(a.lines) ? a.lines : fail('Add at least two lines.');
  const rows = lines.filter((l) => l.debit || l.credit).map((l, i) => {
    const dr = money(l.debit, `Debit on line ${i + 1}`, { def: 0 }), cr = money(l.credit, `Credit on line ${i + 1}`, { def: 0 });
    need(!(dr && cr), `Line ${i + 1} has both a debit and a credit.`);
    return { account: freeAccount(ctx, l.account_id, `Account on line ${i + 1}`).id, dr, cr, memo: str(l.memo, 'Note', { max: 200 }), project: optId(l.project_id, 'Project') };
  });
  need(rows.length >= 2, 'An entry needs at least two lines.');
  const dr = sum(rows, 'dr'), cr = sum(rows, 'cr');
  need(dr === cr, `Debits (${rupees(dr)}) and credits (${rupees(cr)}) have to be equal.`);
  const narration = str(a.narration, 'What it is for', { req: true, max: 300 });
  const j = post(ctx, { date: d, kind: 'manual', narration, lines: rows });
  ctx.log('journals.post', 'journal', j, `Entry of ${rupees(dr)}: ${narration}`);
  return { id: j };
});
op('journals.reverse', 'accounts:3', (ctx, a) => {
  const j = ctx.row('journals', id(a.id, 'Entry'), 'Entry');
  need(['manual', 'spend', 'receive', 'transfer', 'gst', 'opening'].includes(j.kind), 'This entry came from a document. Cancel that document instead.');
  need(!j.reversed_by, 'This entry is already reversed.');
  need(!ctx.val('SELECT count(*) FROM journal_lines WHERE journal_id = ? AND cleared_on IS NOT NULL', [j.id]), 'This entry is matched to a bank statement. Unmatch it first.');
  const n = reverseJournal(ctx, j, date(a.date, 'Date', { def: ctx.today }), str(a.reason, 'Reason', { max: 200 }));
  ctx.log('journals.reverse', 'journal', j.id, `Entry ${j.no} reversed`);
  return { id: n };
});
view('journals.list', ['accounts:1', 'reports:1'], (ctx, a) => {
  const where = ['j.date BETWEEN ? AND ?'], p = [date(a.from, 'From', { def: ctx.fy }), date(a.to, 'To', { def: '2100-01-01' })];
  if (a.kind) { where.push('j.kind = ?'); p.push(str(a.kind, 'Kind')); }
  if (a.money) where.push('EXISTS (SELECT 1 FROM journal_lines l JOIN accounts x ON x.id = l.account_id WHERE l.journal_id = j.id AND x.money = 1)');
  if (a.q) { where.push('(j.no LIKE ? OR j.narration LIKE ?)'); p.push(`%${a.q}%`, `%${a.q}%`); }
  return ctx.all(`SELECT j.*, (SELECT sum(debit) FROM journal_lines WHERE journal_id = j.id) AS amount FROM journals j WHERE ${where.join(' AND ')} ORDER BY j.date DESC, j.id DESC LIMIT ?`, [...p, int(a.limit, 'Limit', { min: 1, max: 5000, def: 500 })]);
});
view('journals.get', ['accounts:1', 'reports:1'], (ctx, a) => {
  const j = ctx.row('journals', id(a.id, 'Entry'), 'Entry');
  return { ...j, lines: ctx.all('SELECT l.*, a.code, a.name AS account, p.name AS party, pr.name AS project FROM journal_lines l JOIN accounts a ON a.id = l.account_id LEFT JOIN parties p ON p.id = l.party_id LEFT JOIN projects pr ON pr.id = l.project_id WHERE l.journal_id = ? ORDER BY l.id', [j.id]),
    reversal: j.reversed_by ? ctx.get('SELECT id, no, date FROM journals WHERE id = ?', [j.reversed_by]) : null };
});

const moneyAccount = (ctx, v, what = 'Cash or bank account') => {
  const a = ctx.row('accounts', id(v, what), what);
  need(a.money && a.active, `${a.name} isn’t a cash or bank account.`);
  return a;
};
export { moneyAccount };

/** Money spent or received with no supplier bill or customer invoice behind it: rent, bank charges, interest. */
op('money.entry', 'accounts:2', (ctx, a) => {
  const kind = oneOf(a.type, 'Type', ['spend', 'receive']), d = date(a.date, 'Date', { def: ctx.today }), bank = moneyAccount(ctx, a.account_id);
  const s = kind === 'spend' ? 1 : -1, lines = [];
  let total = 0;
  need(Array.isArray(a.lines) && a.lines.length, 'Add at least one line.');
  for (const [i, l] of a.lines.entries()) {
    const acc = freeAccount(ctx, l.account_id, `Account on line ${i + 1}`), amt = money(l.amount, `Amount on line ${i + 1}`, { min: 1 }), gst = int(l.gst, 'GST rate', { min: 0, max: 10000, def: 0 });
    // The amount typed is what was paid, GST included.
    let base = amt;
    if (gst && ctx.cfg.gst_registered) {
      const tax = amt - mulDiv(amt, 10000, 10000 + gst), side = kind === 'spend' ? 'in' : 'out';
      if (bool(l.interstate)) { base = amt - tax; lines.push({ role: `gst_${side}_i`, dr: s * tax }); }
      else { const h = Math.floor(tax / 2); base = amt - 2 * h; lines.push({ role: `gst_${side}_c`, dr: s * h }, { role: `gst_${side}_s`, dr: s * h }); }
    }
    lines.unshift({ account: acc.id, dr: s * base, memo: str(l.memo, 'Note', { max: 200 }), project: optId(l.project_id, 'Project') });
    total += amt;
  }
  lines.push({ account: bank.id, cr: s * total });
  const narration = [str(a.payee, 'Name', { max: 120 }), str(a.narration, 'What it is for', { max: 300 }), a.ref ? `Ref ${str(a.ref, 'Reference', { max: 60 })}` : ''].filter(Boolean).join(', ');
  need(narration, 'Say what it is for.');
  const j = post(ctx, { date: d, kind, narration, lines });
  ctx.log('money.entry', 'journal', j, `${kind === 'spend' ? 'Spent' : 'Received'} ${rupees(total)}: ${narration}`);
  return { id: j };
});
op('money.transfer', 'accounts:2', (ctx, a) => {
  const from = moneyAccount(ctx, a.from_id, 'From account'), to = moneyAccount(ctx, a.to_id, 'To account'), amt = money(a.amount, 'Amount', { min: 1 });
  need(from.id !== to.id, 'Choose two different accounts.');
  const j = post(ctx, { date: date(a.date, 'Date', { def: ctx.today }), kind: 'transfer', narration: str(a.narration, 'Note', { max: 300 }) || `${from.name} to ${to.name}`, lines: [{ account: to.id, dr: amt }, { account: from.id, cr: amt }] });
  ctx.log('money.transfer', 'journal', j, `Moved ${rupees(amt)} from ${from.name} to ${to.name}`);
  return { id: j };
});

/** Balances brought in from an older system. Customer and supplier balances use sales.opening and purchases.opening. */
op('accounts.opening', 'accounts:3', (ctx, a) => {
  const d = date(a.date, 'Date'), rows = (a.lines || []).filter((l) => l.debit || l.credit).map((l, i) => {
    const acc = ctx.row('accounts', id(l.account_id, 'Account'), 'Account');
    if (['ar', 'ap', 'inventory', 'opening', 'grni', 'wip'].includes(acc.role)) fail(`${acc.name}: bring this in through customers, suppliers or opening stock.`);
    if (['fa', 'acc_dep'].includes(acc.role)) fail(`${acc.name}: add each asset in Assets instead, with "from before this system" ticked.`);
    return { account: acc.id, dr: money(l.debit, `Line ${i + 1}`, { def: 0 }), cr: money(l.credit, `Line ${i + 1}`, { def: 0 }) };
  });
  need(rows.length, 'Enter at least one balance.');
  const diff = sum(rows, 'dr') - sum(rows, 'cr');
  const j = post(ctx, { date: d, kind: 'opening', narration: 'Opening balances', lines: [...rows, { role: 'opening', cr: diff }] });
  ctx.log('accounts.opening', 'journal', j, `Opening balances entered for ${rows.length} accounts`);
  return { id: j };
});

// ---- bank matching -----------------------------------------------------------
view('bank.lines', 'accounts:1', (ctx, a) => {
  const acc = moneyAccount(ctx, a.account_id), d = date(a.date, 'Statement date', { def: ctx.today });
  const lines = ctx.all(`SELECT l.id, j.id AS journal_id, j.no, j.date, j.narration, j.kind, j.doc_type, j.doc_id, l.debit, l.credit, l.cleared_on, p.name AS party FROM journal_lines l JOIN journals j ON j.id = l.journal_id LEFT JOIN parties p ON p.id = l.party_id
    WHERE l.account_id = ? AND j.date <= ? AND (l.cleared_on IS NULL OR l.cleared_on >= ?) ORDER BY j.date, l.id`, [acc.id, d, monthStart(d.slice(0, 7))]);
  const book = ctx.val(`SELECT ${balanceSql} FROM journal_lines l JOIN journals j ON j.id = l.journal_id WHERE l.account_id = ? AND j.date <= ?`, [acc.id, d]);
  const cleared = ctx.val(`SELECT ${balanceSql} FROM journal_lines l WHERE l.account_id = ? AND l.cleared_on IS NOT NULL AND l.cleared_on <= ?`, [acc.id, d]);
  return { account: acc, date: d, lines, book, cleared };
});
op('bank.match', 'accounts:2', (ctx, a) => {
  const on = bool(a.cleared) ? date(a.date, 'Statement date', { def: ctx.today }) : null;
  const ids = [].concat(a.ids ?? a.id).map((x) => id(x, 'Line'));
  for (const n of ids) {
    const l = ctx.get('SELECT l.*, a.money, j.date FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journals j ON j.id = l.journal_id WHERE l.id = ?', [n]) || fail('Line not found.', 404);
    need(l.money, 'Only cash and bank lines can be matched.');
    ctx.run('UPDATE journal_lines SET cleared_on = ? WHERE id = ?', [on && (on < l.date ? l.date : on), n]);
  }
  ctx.log('bank.match', 'bank', ids[0], `${ids.length} bank line${ids.length > 1 ? 's' : ''} ${on ? `matched to the statement of ${dayText(on)}` : 'unmatched'}`);
});
/** Suggest matches for a bank statement: same amount, nearest date within 7 days, each line used once. */
view('bank.suggest', 'accounts:1', (ctx, a) => {
  const acc = moneyAccount(ctx, a.account_id), rows = (a.rows || []).slice(0, 2000);
  const open = ctx.all('SELECT l.id, j.no, j.date, j.narration, l.debit - l.credit AS amount FROM journal_lines l JOIN journals j ON j.id = l.journal_id WHERE l.account_id = ? AND l.cleared_on IS NULL', [acc.id]);
  const used = new Set();
  return rows.map((r) => {
    const d = date(r.date, 'Statement line date'), amt = int(r.amount, 'Statement amount');
    let best = null, gap = 8;
    for (const o of open) {
      if (used.has(o.id) || o.amount !== amt) continue;
      const g = Math.abs(Date.parse(o.date) - Date.parse(d)) / 864e5;
      if (g < gap) { gap = g; best = o; }
    }
    if (best) used.add(best.id);
    return { date: d, amount: amt, text: str(r.text, 'Text', { max: 300 }), match: best };
  });
});

// ---- GST ---------------------------------------------------------------------
/** What is owed for a period after input credit, using the order the law sets for credits. */
export function gstPosition(ctx, upTo) {
  const bal = (role) => ctx.val(`SELECT ${balanceSql} FROM journal_lines l JOIN journals j ON j.id = l.journal_id WHERE l.account_id = ? AND j.date <= ?`, [account(ctx, role), upTo]);
  const out = { i: -bal('gst_out_i'), c: -bal('gst_out_c'), s: -bal('gst_out_s') }, inp = { i: bal('gst_in_i'), c: bal('gst_in_c'), s: bal('gst_in_s') };
  const due = { ...out }, left = { ...inp }, used = [];
  const use = (credit, tax) => {
    const n = Math.max(0, Math.min(left[credit], due[tax]));
    if (n) { left[credit] -= n; due[tax] -= n; used.push({ credit, tax, amount: n }); }
  };
  use('i', 'i'); use('i', 'c'); use('i', 's'); // IGST credit is used first, then each head against itself, then against IGST
  use('c', 'c'); use('c', 'i'); use('s', 's'); use('s', 'i');
  return { out, inp, due, left, used, pay: Math.max(0, due.i) + Math.max(0, due.c) + Math.max(0, due.s) };
}
view('gst.position', ['accounts:1', 'reports:1'], (ctx, a) => gstPosition(ctx, monthEnd(month(a.month, 'Month'))));
op('gst.settle', 'accounts:3', (ctx, a) => {
  const m = month(a.month, 'Month'), d = monthEnd(m);
  need(d <= ctx.today, 'That month isn’t over yet.');
  need(!ctx.val("SELECT count(*) FROM journals WHERE kind = 'gst' AND reversed_by IS NULL AND reversal_of IS NULL AND date >= ?", [d]), 'GST is already settled for this month or a later one.');
  const g = gstPosition(ctx, d), lines = [];
  for (const k of ['i', 'c', 's']) if (g.out[k] > 0) lines.push({ role: `gst_out_${k}`, dr: g.out[k] });
  for (const u of g.used) lines.push({ role: `gst_in_${u.credit}`, cr: u.amount });
  lines.push({ role: 'gst_due', cr: g.pay });
  need(lines.some((l) => l.dr), 'There is no GST on sales to settle for this month.');
  const j = post(ctx, { date: d, kind: 'gst', narration: `GST settled for ${monthText(m)}`, lines });
  ctx.log('gst.settle', 'journal', j, `GST settled for ${monthText(m)}: ${rupees(g.pay)} to pay`);
  return { id: j, ...g };
});

// ---- budgets -------------------------------------------------------------------
view('budgets.get', ['accounts:1', 'reports:1'], (ctx, a) => ctx.all('SELECT * FROM budgets WHERE month BETWEEN ? AND ?', [month(a.from, 'From'), month(a.to, 'To')]));
op('budgets.save', 'accounts:3', (ctx, a) => {
  for (const r of a.rows || []) {
    const acc = ctx.row('accounts', id(r.account_id, 'Account'), 'Account'), m = month(r.month, 'Month'), amt = money(r.amount, 'Budget', { def: 0 });
    need(['income', 'expense'].includes(acc.type), 'Budgets are for income and expense accounts.');
    if (amt) ctx.run('INSERT INTO budgets (account_id, month, amount) VALUES (?, ?, ?) ON CONFLICT (account_id, month) DO UPDATE SET amount = excluded.amount', [acc.id, m, amt]);
    else ctx.run('DELETE FROM budgets WHERE account_id = ? AND month = ?', [acc.id, m]);
  }
  ctx.log('budgets.save', 'budget', null, `Budget saved: ${(a.rows || []).length} figures`);
});

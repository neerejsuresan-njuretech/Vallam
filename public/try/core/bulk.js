// One action on many records. Each record is its own small step: if one can't be done, it is left as it
// was, the reason goes back to the screen, and the rest still go through.
import { op, friendly } from './engine.js';
import { fail, need, id, str, date, bool } from './util.js';

/** What may be done to many at once. Anything else, such as closing the books, is one at a time on purpose. */
const MANY = new Set([
  ...['sales', 'purchases'].flatMap((m) => [`${m}.post`, `${m}.cancel`, `${m}.step`, `${m}.transport`, `${m}.copy`]),
  'payments.cancel', 'payments.settle', 'parties.save', 'parties.delete', 'items.save', 'items.delete', 'items.reprice', 'warehouses.save', 'stock.cancel', 'boms.turn', 'work.issue', 'work.finish', 'work.cancel',
  'leads.save', 'leads.delete', 'leads.convert', 'projects.save', 'projects.delete', 'projects.invoice', 'tasks.save', 'tasks.delete', 'hours.decide', 'hours.delete', 'leave.decide', 'claims.decide', 'claims.pay', 'staff.save', 'attendance.mark', 'holidays.save', 'payroll.approve', 'payroll.pay', 'payroll.cancel', 'payroll.edit',
  'assets.save', 'assets.delete', 'assets.dispose', 'accounts.save', 'accounts.delete', 'journals.reverse', 'members.save', 'roles.delete', 'categories.delete', 'departments.delete', 'einvoice.cancel', 'einvoice.reset', 'eway.cancel', 'match.link', 'mail.again', 'mail.drop', 'mail.document', 'mail.statement', 'mail.payslip', 'mail.payment', 'tax.save', 'tax.auto',
]);
op('bulk.run', 'any', (ctx, a) => {
  const name = str(a.op, 'Action', { req: true });
  need(MANY.has(name), 'That can’t be done to many at once.');
  need(Array.isArray(a.rows) && a.rows.length > 0 && a.rows.length <= 500, 'Choose between 1 and 500.');
  ctx.allowed(name);
  const seen = new Set(), results = [];
  for (const row of a.rows) {
    try {
      need(row && typeof row === 'object' && !Array.isArray(row), 'That isn’t in the right form.');
      const k = row.id === undefined ? null : String(row.id) + (row.date || '');
      if (k !== null) { need(!seen.has(k), 'It was chosen twice.'); seen.add(k); }
      results.push({ result: ctx.db.nest(() => ctx.call(name, row)) ?? { ok: true } });
    } catch (raw) {
      const e = friendly(raw);
      if (!e || e.status === 500) throw raw;
      if (e.status === 403 && !results.some((r) => r.result) && a.rows.length === 1) throw e;
      ctx._cfg = null; ctx._roles = undefined; // anything it had started to change is undone
      results.push({ error: e.message });
    }
  }
  return { results };
});

// ---- small actions that only matter with many ------------------------------------------------------------------
const gone = (ctx, table, r, what, name, before = () => {}) => { before(); try { ctx.run(`DELETE FROM ${table} WHERE id = ?`, [r.id]); } catch (e) { if (/FOREIGN KEY/i.test(String(e?.message))) fail(`${name} is used elsewhere, so it can’t be deleted.`, 409); throw e; } ctx.log(`${table}.delete`, what, r.id, `${name} deleted`); };
op('projects.delete', 'projects:3', (ctx, a) => { const p = ctx.row('projects', id(a.id, 'Project'), 'Project'); need(!ctx.val('SELECT count(*) FROM timesheets WHERE project_id = ?', [p.id]), `${p.name} has hours recorded, so close it instead.`); gone(ctx, 'projects', p, 'project', p.name, () => ctx.run('DELETE FROM tasks WHERE project_id = ?', [p.id])); });
op('assets.delete', 'assets:3', (ctx, a) => { const x = ctx.row('assets', id(a.id, 'Asset'), 'Asset'); need(!ctx.val('SELECT count(*) FROM depreciation WHERE asset_id = ?', [x.id]) && !ctx.val("SELECT count(*) FROM journals WHERE doc_type = 'asset' AND doc_id = ?", [x.id]), `${x.name} has entries in the books, so it can’t be deleted. Sell or scrap it instead.`); gone(ctx, 'assets', x, 'asset', x.name); });
op('accounts.delete', 'accounts:3', (ctx, a) => { const x = ctx.row('accounts', id(a.id, 'Account'), 'Account'); need(!x.role, `Vallam posts to ${x.name} itself, so it has to stay.`); need(!ctx.val('SELECT count(*) FROM journal_lines WHERE account_id = ?', [x.id]), `${x.name} has entries. Make it inactive instead.`); ctx.run('DELETE FROM budgets WHERE account_id = ?', [x.id]); gone(ctx, 'accounts', x, 'account', x.name); });
op('boms.turn', 'making:2', (ctx, a) => { const b = ctx.row('boms', id(a.id, 'Recipe'), 'Recipe'); ctx.update('boms', b.id, { active: bool(a.active) }); ctx.log('boms.save', 'bom', b.id, `Recipe ${b.name} ${bool(a.active) ? 'in use again' : 'no longer used'}`); });
/** Records the whole of what is still owed on an invoice or bill as paid. */
op('payments.settle', ['sales:2', 'purchases:2', 'accounts:2'], (ctx, a) => {
  const d = ctx.row('docs', id(a.id, 'Document'), 'Document'), left = d.total - d.settled;
  need(['inv', 'bill'].includes(d.type) && d.status === 'posted', `${d.no || 'That draft'} can’t be paid.`);
  need(left > 0, `${d.no} is already paid.`);
  const on = date(a.date, 'Date', { def: ctx.today });
  return ctx.call('payments.save', { side: d.type === 'inv' ? 'customer' : 'supplier', party_id: d.party_id, date: on, amount: left, account_id: a.account_id, mode: a.mode, ref: a.ref, matches: [{ kind: 'doc', id: d.id, amount: left }] });
});

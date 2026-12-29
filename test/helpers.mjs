import { openDb } from '../src/server/node-db.js';
import { openCompany, createCompany, run, friendly } from '../src/core/index.js';
import assert from 'node:assert/strict';

export const NOW = '2026-06-15T06:00:00.000Z', R = 100, Q = 1000;
export function company(settings = {}, now = NOW) {
  const db = openCompany(openDb(':memory:')), owner = { id: 1, name: 'Olive Owner', email: 'olive@example.com' };
  createCompany(db, { company: { name: 'Test Co', state: '32', ...settings }, owner }, now);
  const as = (user) => (op, args = {}, when = now) => { try { return run(db, user, op, args, when); } catch (e) { throw friendly(e) || e; } };
  const go = as(owner), role = Object.fromEntries(go('roles.list').map((r) => [r.name, r.id]));
  let uid = 1;
  const person = (roleName, name = roleName) => { const id = ++uid; run(db, { system: true, name: 'x' }, 'members.join', { user_id: id, name, email: `u${id}@example.com`, role_id: role[roleName] }, now); return Object.assign(as({ id, name, email: `u${id}@example.com` }), { id }); };
  const acc = Object.fromEntries(go('lists').accounts.map((a) => [a.role || a.name, a.id]));
  const bal = (r) => go('accounts.list', { date: '2099-01-01' }).find((a) => a.id === (acc[r] ?? r)).balance;
  const sound = () => { const c = go('books.check'); assert.ok(c.ok, JSON.stringify(c.checks.filter((x) => !x.ok))); };
  const customer = (o = {}) => go('parties.save', { name: `Customer ${++uid}`, is_customer: 1, state: '32', ...o }).id, supplier = (o = {}) => go('parties.save', { name: `Supplier ${++uid}`, is_supplier: 1, state: '32', ...o }).id;
  const item = (o = {}) => go('items.save', { name: `Item ${++uid}`, gst: 1800, sale_price: 100 * R, buy_price: 60 * R, hsn: '9403', ...o }).id;
  const stockUp = (id, qty, rate, wh = 1) => go('stock.entry', { type: 'opening', date: '2026-04-01', warehouse_id: wh, lines: [{ item_id: id, qty: qty * Q, rate: rate * R }] });
  return { db, go, person, acc, bal, sound, customer, supplier, item, stockUp, role, wh: 1 };
}
export const throws = (fn, re, status) => assert.throws(fn, (e) => { assert.match(e.message, re); if (status) assert.equal(e.status, status); return true; });

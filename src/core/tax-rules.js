// Income tax on salary: the rates, and the sum itself. Amounts are in paise.
// These are the figures for salaries of the year from April 2026 (Income-tax Act, 2025), which are the same
// as the year before. When a budget changes them, the company can change them in Settings.
import { need, int, money, mulDiv } from './util.js';

const L = 10000000; // one lakh rupees
export const REGIMES = { new: 'New regime', old: 'Old regime' };
const NEW = { slabs: [[4 * L, 0], [8 * L, 500], [12 * L, 1000], [16 * L, 1500], [20 * L, 2000], [24 * L, 2500], [null, 3000]], standard: 7500000, rebate_upto: 12 * L, rebate: 6000000 };
const OLD = { slabs: [[2.5 * L, 0], [5 * L, 500], [10 * L, 2000], [null, 3000]], standard: 5000000, rebate_upto: 5 * L, rebate: 1250000 };
export const BASE = { cess: 400, new: NEW, old: OLD };
export const KNOWN = [2025, 2026];
/** Limits that belong to the old regime's deductions. */
export const LIMITS = { c80: 1.5 * L, health: 2500000, health_senior: 5000000, home: 2 * L, nps: 5000000 };

/** Checks a company's own version of the rates. */
export function taxRules(v) {
  if (!v || !Object.keys(v).length) return {};
  const one = (r, name) => {
    need(Array.isArray(r?.slabs) && r.slabs.length > 1 && r.slabs.length <= 12, `${name}: write between 2 and 12 steps.`);
    let last = 0;
    const slabs = r.slabs.map(([to, rate], i) => { const end = i === r.slabs.length - 1; if (!end) { to = money(to, `${name}: step ${i + 1}`, { min: 1 }); need(to > last, `${name}: each step has to end higher than the one before.`); last = to; } return [end ? null : to, int(rate, `${name}: rate ${i + 1}`, { min: 0, max: 10000 })]; });
    return { slabs, standard: money(r.standard, 'Standard deduction', { def: 0 }), rebate_upto: money(r.rebate_upto, 'Income with no tax', { def: 0 }), rebate: money(r.rebate, 'Rebate', { def: 0 }) };
  };
  return { cess: int(v.cess, 'Cess', { min: 0, max: 5000, def: BASE.cess }), new: one(v.new, 'New regime'), old: one(v.old, 'Old regime') };
}
export const rulesOf = (cfg) => (cfg.tax_rules?.new ? cfg.tax_rules : BASE);

const onSlabs = (slabs, income) => { let t = 0, from = 0; for (const [to, rate] of slabs) { if (income <= from) break; t += mulDiv(Math.min(income, to ?? Infinity) - from, rate, 10000); from = to; } return t; };
const SUR = [[50 * L, 1000], [100 * L, 1500], [200 * L, 2500], [500 * L, 3700]];
/** Tax for a year on a taxable income, step by step. */
export function yearTax(rules, regime, income, age = '') {
  const r = rules[regime], round10 = (v) => mulDiv(v, 1, 1000) * 1000;
  income = round10(Math.max(0, income));
  let slabs = r.slabs;
  if (regime === 'old' && age === '60') slabs = [[3 * L, 0], ...slabs.slice(1)];
  if (regime === 'old' && age === '80') slabs = [[5 * L, 0], ...slabs.slice(2)];
  const base = onSlabs(slabs, income);
  let rebate = income <= r.rebate_upto ? Math.min(base, r.rebate) : 0;
  // Just above the limit, the tax can't be more than the income above it (new regime only).
  if (regime === 'new' && income > r.rebate_upto && r.rebate_upto) rebate = Math.max(0, base - (income - r.rebate_upto));
  let tax = base - rebate, surcharge = 0;
  for (const [over, rate0] of SUR) if (income > over) {
    const rate = regime === 'new' ? Math.min(rate0, 2500) : rate0, full = mulDiv(tax, rate, 10000);
    const i = SUR.findIndex((x) => x[0] === over), before = i ? (regime === 'new' ? Math.min(SUR[i - 1][1], 2500) : SUR[i - 1][1]) : 0, at = onSlabs(slabs, over), most = at + mulDiv(at, before, 10000) + (income - over);
    surcharge = Math.min(full, Math.max(0, most - tax));
  }
  tax += surcharge;
  const cess = mulDiv(tax, rules.cess, 10000), total = round10(tax + cess);
  return { income, base, rebate, surcharge, cess, total };
}
/** What may be taken off salary, by regime. p: { basic, hra, gross, pf, pt } for the year; d: what the person declared. */
export function takeOff(rules, regime, p, d = {}) {
  const out = [], add = (name, amount, most) => { const v = Math.max(0, Math.min(amount || 0, most ?? Infinity)); if (v) out.push({ name, amount: v, asked: amount }); };
  add('Standard deduction', rules[regime].standard, p.gross);
  if (regime === 'new') return out;
  add('Professional tax', p.pt);
  add('House rent allowance', d.rent ? Math.min(p.hra, d.rent - mulDiv(p.basic, 1000, 10000), mulDiv(p.basic, d.metro ? 5000 : 4000, 10000)) : 0);
  add('Savings: PF, insurance, tuition fees, home-loan principal', (d.c80 || 0) + p.pf, LIMITS.c80);
  add('NPS, own payment', d.nps, LIMITS.nps);
  add('Health insurance for the family', d.health, d.age ? LIMITS.health_senior : LIMITS.health);
  add('Health insurance for parents', d.health_parents, d.parents_senior ? LIMITS.health_senior : LIMITS.health);
  add('Home-loan interest', d.home, LIMITS.home);
  add('Education-loan interest', d.education);
  add('Other deductions', d.other_ded);
  return out;
}
export function wholeYear(rules, regime, p, d = {}) {
  const off = takeOff(rules, regime, p, d), less = off.reduce((t, x) => t + x.amount, 0), income = Math.max(0, p.gross - less) + (d.other_income || 0);
  return { regime, gross: p.gross, off, less, other: d.other_income || 0, ...yearTax(rules, regime, income, d.age) };
}

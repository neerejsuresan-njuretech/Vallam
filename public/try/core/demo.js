// A made-up company with half a year of business behind it, so every screen has something to show.
// Every name, number and amount here is invented. Emails use example.com, which belongs to nobody.
import { run } from './engine.js';
import { addDays, addMonths, monthEnd, monthOf, monthStart, monthText, gstinCheckChar, weekday, fyStart } from './util.js';

const fakeGstin = (s) => s + gstinCheckChar(s);
export function fillDemo(db, owner) {
  const sys = { system: true, name: owner.name }, real = new Date().toISOString();
  let clock = real, seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n, pick = (a) => a[rnd(a.length)];
  const on = (d, h = 11) => { clock = `${d}T${String(h - 5).padStart(2, '0')}:00:00.000Z`; };
  const go = (name, args = {}) => run(db, sys, name, args, clock);
  const today = go('session').today, start = monthStart(addMonths(monthOf(today), -5)), Q = 1000, R = 100;
  db.tx(() => {
    on(start, 9);
    db.run("INSERT INTO settings (key, value) VALUES ('demo', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'");
    go('settings.save', { name: 'Kayal Home Works (sample)', legal_name: 'Kayal Home Works (made-up company)', address: '12 Sample Street\nSample Nagar', city: 'Kozhikode', pin: '673000', upi_id: 'sample@examplebank', sales_goal: 130000000, einv_on: true, state: '32', gstin: fakeGstin('32AAAAA0000A1Z'), phone: '00000 00000', email: 'hello@example.com', invoice_terms: 'Please pay by the due date. Goods can be returned within 7 days in their original packing.', bank_details: 'Sample Bank, account 000000000000, IFSC SAMP0000000', po_limit: 7500000, demo: true });
    const acc = Object.fromEntries(go('lists').accounts.map((a) => [a.role || a.name, a.id])), wh1 = go('lists').warehouses[0].id, wh2 = go('warehouses.save', { code: 'SHOP', name: 'Beach Road shop', address: '3 Sample Beach Road', city: 'Kozhikode', pin: '673000' }).id;
    const cat = Object.fromEntries(['Furniture', 'Lighting', 'Textiles', 'Materials', 'Services'].map((n) => [n, go('categories.save', { name: n }).id]));
    const TOWN = { 32: ['Kochi', '682000'], 33: ['Coimbatore', '641000'], 24: ['Surat', '395000'], 29: ['Bengaluru', '560000'] }, town = (st) => ({ address: '5 Sample Road', city: TOWN[st][0], pin: TOWN[st][1] });
    const S = (name, state, g, terms) => go('parties.save', { name, is_supplier: 1, state, gstin: g ? fakeGstin(g) : '', terms_days: terms, phone: '00000 00001', email: `accounts@${name.split(' ')[0].toLowerCase()}.example.com`, ...town(state) }).id;
    const sup = [S('Malabar Timber Depot', '32', '32BBBBB1111B1Z', 30), S('Coimbatore Fittings Co', '33', '33CCCCC2222C1Z', 30), S('Kannur Loom Works', '32', '32DDDDD3333D1Z', 15), S('Surat Lights Wholesale', '24', '24EEEEE4444E1Z', 45), S('Quick Freight Services', '32', '', 7)];
    const C = (name, state, g, terms, limit = 0) => go('parties.save', { name, is_customer: 1, state, gstin: g ? fakeGstin(g) : '', terms_days: terms, credit_limit: limit, phone: '00000 00002', email: `buyer@${name.split(' ')[0].toLowerCase()}.example.com`, ...town(state), contact: pick(['Meera', 'Anas', 'Joseph', 'Lakshmi', 'Ravi']) }).id;
    const cus = [C('Backwater Resorts', '32', '32FFFFF5555F1Z', 30, 150000000), C('Hilltop Cafe Chain', '32', '32GGGGG6666G1Z', 15), C('Bengaluru Office Interiors', '29', '29HHHHH7777H1Z', 30), C('Nila Apartments', '32', '', 15), C('Pepper Trail Homestay', '32', '32JJJJJ8888J1Z', 30), C('Chennai Design Studio', '33', '33KKKKK9999K1Z', 45), C('Vypin Beach Villas', '32', '', 7)];
    const I = (sku, name, c, unit, hsn, gst, sale, buy, level, qty, supplier, kind = 'stock') => ({ id: go('items.save', { sku, name, category_id: cat[c], unit, hsn, gst, sale_price: sale * R, buy_price: buy * R, reorder_level: level * Q, reorder_qty: qty * Q, supplier_id: supplier, kind, barcode: kind === 'stock' ? `89000000${String(1000 + rnd(9000))}` : '' }).id, sale: sale * R, buy: buy * R, gst });
    const it = {
      chair: I('FUR-001', 'Cane lounge chair', 'Furniture', 'NOS', '9401', 500, 6800, 4100, 20, 45, sup[0]), table: I('FUR-002', 'Teak side table', 'Furniture', 'NOS', '9403', 1800, 5400, 0, 6, 12, null), desk: I('FUR-003', 'Writing desk', 'Furniture', 'NOS', '9403', 1800, 14500, 8900, 10, 24, sup[0]),
      lamp: I('LGT-001', 'Coir pendant lamp', 'Lighting', 'NOS', '9405', 1800, 2200, 1250, 40, 90, sup[3]), bulb: I('LGT-002', 'LED bulb 9 W', 'Lighting', 'NOS', '8539', 1800, 140, 82, 120, 300, sup[3]), throw: I('TEX-001', 'Handloom throw', 'Textiles', 'NOS', '6304', 500, 1650, 960, 45, 90, sup[2]), cushion: I('TEX-002', 'Cushion cover pair', 'Textiles', 'PAC', '6304', 500, 780, 420, 60, 120, sup[2]),
      teak: I('MAT-001', 'Teak plank', 'Materials', 'SQF', '4407', 1800, 0, 340, 160, 400, sup[0]), screws: I('MAT-002', 'Brass screw box', 'Materials', 'BOX', '7415', 1800, 0, 190, 12, 30, sup[1]), polish: I('MAT-003', 'Wood polish', 'Materials', 'LTR', '3405', 1800, 0, 260, 10, 25, sup[1]),
      fit: I('SRV-001', 'Delivery and fitting', 'Services', 'NOS', '9987', 1800, 1200, 0, 0, 0, null, 'service'), design: I('SRV-002', 'Interior design hour', 'Services', 'HRS', '9983', 1800, 1500, 0, 0, 0, null, 'service'),
    };
    go('accounts.opening', { date: start, lines: [{ account_id: acc.bank, debit: 140000000 }, { account_id: acc.cash, debit: 4500000 }, { account_id: acc['Deposits and advances'], debit: 20000000 }] });
    go('stock.entry', { type: 'opening', date: start, warehouse_id: wh1, reason: 'Stock at the start', lines: [['chair', 45], ['desk', 18], ['lamp', 90], ['bulb', 320], ['throw', 90], ['cushion', 130], ['teak', 420], ['screws', 30], ['polish', 24]].map(([k, q]) => ({ item_id: it[k].id, qty: q * Q, rate: it[k].buy })) });
    const oldInv = go('sales.opening', { party_id: cus[0], date: start, due_date: addDays(start, 10), amount: 8650000, ref: 'Old/112' });
    const oldBill = go('purchases.opening', { party_id: sup[0], date: start, due_date: addDays(start, 15), amount: 5400000, ref: 'MT-88' });
    go('assets.save', { name: 'Delivery van', category: 'Vehicles', bought: addMonths(monthOf(start), -10) + '-05', cost: 64000000, salvage: 8000000, life_months: 96, from: 'opening', accumulated: 5833330, as_of: start });
    go('assets.save', { name: 'Wood planer', category: 'Machines', bought: addDays(start, 12), cost: 9600000, method: 'wdv', wdv_rate: 1500, from: 'bank', account_id: acc.bank, location: 'Workshop' });
    const dep = Object.fromEntries(['Sales', 'Workshop', 'Accounts', 'Design'].map((n) => [n, go('departments.save', { name: n }).id]));
    let staffNo = 0;
    const E = (name, d, designation, basic, hra, allowance, o = {}) => go('staff.save', { name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, department_id: dep[d], designation, joined: addMonths(monthOf(start), -14) + '-01', basic: basic * R, hra: hra * R, allowance: allowance * R, pf: 1, esi: basic + hra + allowance <= 21000 ? 1 : 0, pt: 20800, hour_cost: Math.round((basic + hra + allowance) / 176) * R, pan: `AAAP${name[0]}000${++staffNo}A`, ...o }).id;
    const boss = E('Fathima Rahman', 'Sales', 'Sales lead', 60000, 26000, 24000, { tax_auto: 1 }), emp = [boss, E('Arjun Nair', 'Workshop', 'Carpenter', 14000, 3000, 2000, { manager_id: boss }), E('Sneha Thomas', 'Accounts', 'Accountant', 24000, 7000, 4000, { manager_id: boss }), E('Biju Paul', 'Workshop', 'Workshop helper', 12000, 2500, 1500, { manager_id: boss }), E('Devika Menon', 'Design', 'Interior designer', 28000, 8000, 5000, { manager_id: boss })];
    { const f = +start.slice(5, 7) >= 4 ? start.slice(0, 4) : String(+start.slice(0, 4) - 1), gone = (+start.slice(5, 7) + 8) % 12; if (gone) go('tax.save', { id: boss, fy: f, prev_gross: 11000000 * gone, checked: true }); }
    const bom = go('boms.save', { item_id: it.table.id, name: 'Teak side table', qty: Q, labour: 65000, overhead: 20000, lines: [{ item_id: it.teak.id, qty: 5500 }, { item_id: it.screws.id, qty: 250 }, { item_id: it.polish.id, qty: 200 }] }).id;
    const prj = go('projects.save', { name: 'Resort lobby redesign', customer_id: cus[0], manager_id: emp[4], start_date: addDays(start, 40), billing: 'time', rate: 150000, budget: 45000000, description: 'New lobby layout, furniture and lighting.' }).id, prj2 = go('projects.save', { name: 'Cafe corner fit-out', customer_id: cus[1], manager_id: emp[4], start_date: addDays(today, -35), billing: 'fixed', budget: 18000000 }).id;
    const tk = [['Measure and draw the lobby', 'done', 4], ['Mood board and materials', 'done', 4], ['Lighting plan', 'doing', 4], ['Reception desk design', 'todo', 1]].map(([t, s, e]) => go('tasks.save', { project_id: prj, title: t, status: s, assignee_id: emp[e], due_date: addDays(today, rnd(20) - 4), estimate: 600 }).id);
    go('tasks.save', { project_id: prj2, title: 'Counter drawing', status: 'review', assignee_id: emp[4], due_date: addDays(today, 3) });
    for (const [n, c, v, s, src, act] of [['Harish Kumar', 'Lakeview Hostel', 420000, 'negotiating', 'Referral', 'Send final price'], ['Asha Pillai', 'Sunrise Clinic', 160000, 'quoted', 'Website', 'Call about the quotation'], ['Imran Sait', '', 65000, 'contacted', 'Walk-in', 'Share catalogue'], ['Gowri S', 'Coastal Book Shop', 90000, 'new', 'Exhibition', 'First call'], ['Peter Mathew', 'Fort Gallery', 230000, 'new', 'Website', 'First call']]) go('leads.save', { name: n, company: c, phone: '00000 00003', value: v * R, stage: s, source: src, next_action: act, next_date: addDays(today, rnd(6) - 2) });

    const line = (k, q, disc = 0) => ({ item_id: it[k].id, qty: q * Q, disc });
    const baskets = [[['chair', 12], ['lamp', 10], ['fit', 1]], [['desk', 6], ['lamp', 8], ['fit', 1]], [['throw', 28], ['cushion', 40]], [['table', 8], ['chair', 8], ['fit', 1]], [['bulb', 90], ['lamp', 20], ['design', 6]], [['desk', 5], ['chair', 8], ['table', 4], ['fit', 1]], [['cushion', 46], ['throw', 16], ['lamp', 8]]];
    const waitingBills = [{ id: oldBill.id, party: sup[0], total: 5400000, pay: addDays(start, 14) }], waitingInv = [{ id: oldInv.id, party: cus[0], total: 8650000, pay: addDays(start, 12) }];
    const have = (k, w) => go('items.get', { id: it[k].id }).stock.find((s) => s.warehouse_id === w)?.qty || 0;
    let basket = 0, seq = 401;
    for (let m = monthOf(start); m <= monthOf(today); m = addMonths(m, 1)) {
      const last = monthEnd(m) > today ? today : monthEnd(m), day = (n) => { const d = addDays(monthStart(m), n - 1); return d > last ? null : d; };
      for (let n = 2; n <= 31; n++) {
        const d = day(n);
        if (!d) break;
        on(d);
        for (const b of waitingBills.filter((x) => x.pay === d)) go('payments.save', { side: 'supplier', party_id: b.party, account_id: acc.bank, amount: b.total, mode: 'Bank transfer', ref: `UTR${100000 + rnd(900000)}`, date: d, matches: [{ kind: 'doc', id: b.id, amount: b.total }] });
        for (const b of waitingInv.filter((x) => x.pay === d)) go('payments.save', { side: 'customer', party_id: b.party, account_id: acc.bank, amount: b.total, mode: pick(['Bank transfer', 'UPI', 'Cheque']), ref: `REF${100000 + rnd(900000)}`, date: d, matches: [{ kind: 'doc', id: b.id, amount: b.total }] });
        if (n === 3) go('money.entry', { type: 'spend', account_id: acc.bank, payee: 'Building owner', narration: `Rent for ${monthText(m)}`, date: d, lines: [{ account_id: acc.Rent, amount: 2800000 }] });
        if (n === 9) go('money.entry', { type: 'spend', account_id: acc.bank, payee: 'Electricity and phone', narration: 'Monthly bills', date: d, lines: [{ account_id: acc['Electricity and water'], amount: 780000 + rnd(90000) }, { account_id: acc['Phone and internet'], amount: 236000, gst: 1800 }] });
        if (n === 6 || n === 18) { // restock: order, receive, get billed
          const need = go('stock.reorder').filter((x) => x.supplier_id), by = new Map();
          for (const x of need) by.set(x.supplier_id, [...(by.get(x.supplier_id) || []), x]);
          for (const [s, xs] of by) {
            const po = go('purchases.save', { type: 'po', party_id: s, date: d, warehouse_id: wh1, lines: xs.map((x) => ({ item_id: x.id, qty: Math.ceil(x.suggest / Q) * Q })) });
            go('purchases.step', { id: po.id, to: 'submit' });
            const later = addDays(d, 3 + rnd(4));
            if (later > today) continue;
            on(later);
            const g = go('purchases.save', { ...go('purchases.prefill', { type: 'grn', source_id: po.id }), date: later, post: true });
            const bill = go('purchases.save', { ...go('purchases.prefill', { type: 'bill', source_id: g.id }), date: later, ref: `S/${seq++}`, post: true }), pay = addDays(later, 20 + rnd(15));
            waitingBills.push({ id: bill.id, party: s, total: bill.total, pay });
            on(d);
          }
        }
        if (n === 11 && have('teak', wh1) >= 77 * Q && have('screws', wh1) >= 4 * Q && have('polish', wh1) >= 3 * Q) {
          const w = go('work.save', { bom_id: bom, qty: 12 * Q, warehouse_id: wh1, date: d, due_date: addDays(d, 6) }).id;
          go('work.issue', { id: w, date: d });
          const f = addDays(d, 5);
          if (f <= today) { on(f); go('work.finish', { id: w, date: f }); on(d); }
        }
        if (n === 5 && have('lamp', wh1) > 30 * Q) go('stock.entry', { type: 'transfer', date: d, warehouse_id: wh1, to_warehouse_id: wh2, reason: 'Shop refill', lines: [{ item_id: it.lamp.id, qty: 10 * Q }, ...(have('throw', wh1) > 30 * Q ? [{ item_id: it.throw.id, qty: 10 * Q }] : []), ...(have('bulb', wh1) > 80 * Q ? [{ item_id: it.bulb.id, qty: 40 * Q }] : [])] });
        if ([4, 8, 13, 17, 22, 26].includes(n)) {
          const b = baskets[basket++ % baskets.length].filter(([k, q]) => k === 'fit' || k === 'design' || have(k, wh1) >= q * Q), party = cus[basket % cus.length];
          if (b.some(([k]) => k !== 'fit' && k !== 'design')) {
            const lines = b.map(([k, q]) => line(k, q, basket % 4 ? 0 : 500));
            let inv;
            if (basket % 3 === 0) inv = go('sales.save', { type: 'inv', party_id: party, date: d, warehouse_id: wh1, ref: `PO-${rnd(900) + 100}`, lines, post: true, over_limit: true });
            else {
              const q = go('sales.save', { type: 'quote', party_id: party, date: d, warehouse_id: wh1, lines }), so = go('sales.save', { ...go('sales.prefill', { type: 'so', source_id: q.id }), date: d, ref: `PO-${rnd(900) + 100}` });
              go('sales.step', { id: so.id, to: 'confirmed' });
              const later = addDays(d, 2);
              if (later <= today && !(m === monthOf(today) && n >= 22)) {
                on(later);
                const dn = go('sales.save', { ...go('sales.prefill', { type: 'dn', source_id: so.id }), date: later, post: true });
                inv = go('sales.save', { ...go('sales.prefill', { type: 'inv', source_id: dn.id }), date: later, post: true, over_limit: true });
                on(d);
              }
            }
            if (inv) { const g = go('sales.get', { id: inv.id }), slow = basket % 6 === 1; waitingInv.push({ id: inv.id, party, total: inv.total, pay: addDays(g.due_date, slow ? 400 : rnd(9) - 5) }); }
          }
        }
        if (n % 4 === 2 && weekday(d) !== 0) {
          const k = ['lamp', 'throw', 'bulb'].filter((x) => have(x, wh2) >= 4 * Q);
          if (k.length) go('sales.counter', { warehouse_id: wh2, account_id: pick([acc.cash, acc.bank]), mode: pick(['Cash', 'UPI', 'Card']), lines: k.slice(0, 1 + rnd(k.length)).map((x) => ({ item_id: it[x].id, qty: (1 + rnd(3)) * Q, rate: Math.round(it[x].sale * (1 + it[x].gst / 10000) / 100) * 100 })) });
        }
        if (d >= addDays(start, 45) && n % 3 === 0 && weekday(d) % 6) go('hours.save', { employee_id: emp[4], project_id: prj, task_id: tk[rnd(3)], date: d, minutes: 120 + rnd(5) * 30, note: 'Design work' });
        if (n === 20) go('hours.decide', { ids: [...go('hours.list', { state: 'pending' }).map((h) => h.id), ...[]], to: 'approved' });
      }
      if (monthEnd(m) < today) {
        on(monthEnd(m), 17);
        const run1 = go('payroll.start', { month: m }).id;
        go('payroll.approve', { id: run1 });
        go('payroll.pay', { id: run1, account_id: acc.bank, date: monthEnd(m) });
        go('assets.depreciate', { month: m });
        const owed = go('gst.settle', { month: m }).pay;
        const pay = addDays(monthEnd(m), 18);
        if (owed && pay <= today) { on(pay); go('money.entry', { type: 'spend', account_id: acc.bank, payee: 'GST portal', narration: `GST for ${monthText(m)}`, date: pay, lines: [{ account_id: acc.gst_due, amount: owed }] }); }
      }
    }
    on(today, 10);
    const marks = [];
    for (let d = monthStart(monthOf(today)); d < today; d = addDays(d, 1)) if (weekday(d) !== 0) emp.forEach((e, i) => marks.push({ employee_id: e, date: d, status: i === 2 && d.endsWith('-09') ? 'H' : i === 0 && d.endsWith('-16') ? 'A' : 'P' }));
    if (marks.length) go('attendance.mark', { rows: marks });
    const y = fyStart(today, 4).slice(0, 4);
    for (const [date, name] of [[`${y}-08-15`, 'Independence Day'], [`${y}-10-02`, 'Gandhi Jayanti'], [`${y}-12-25`, 'Christmas'], [`${+y + 1}-01-26`, 'Republic Day']]) go('holidays.save', { date, name });
    const plan = { 'Sales of goods': 60000000, 'Sales of services': 1500000, 'Cost of goods sold': 35000000, 'Salaries and wages': 22000000, Rent: 2800000, Travel: 300000 }, rows = [];
    for (const a of go('accounts.list')) if (plan[a.name]) for (let k = 0; k < 12; k++) rows.push({ account_id: a.id, month: addMonths(`${y}-04`, k), amount: plan[a.name] });
    go('budgets.save', { rows });
    const lt = go('lists').leave_types, soon = addDays(today, 4 + (weekday(addDays(today, 4)) === 0 ? 1 : 0));
    go('leave.ask', { employee_id: emp[1], type_id: lt[0].id, from_date: soon, to_date: soon, reason: 'Family function' });
    go('claims.save', { employee_id: emp[4], title: 'Site visit', lines: [{ account_id: acc.Travel, description: 'Bus and auto to the resort', amount: 84000, project_id: prj }, { account_id: acc['Office supplies'], description: 'Sample boards', amount: 126000 }] });
    const big = go('purchases.save', { type: 'po', party_id: sup[0], warehouse_id: wh1, lines: [{ item_id: it.desk.id, qty: 12 * Q }], due_date: addDays(today, 10) });
    go('purchases.get', { id: big.id });
    db.run("UPDATE docs SET status = 'pending' WHERE id = ?", [big.id]); // the system user could approve it, and the demo needs one waiting
    go('sales.save', { type: 'inv', party_id: cus[4], warehouse_id: wh1, lines: [line('cushion', 6), line('fit', 1)] });

    // ---- GST papers, returns, tax and email ----
    const abroad = go('parties.save', { name: 'Marina Home Gallery', is_customer: 1, gst_kind: 'overseas', country: 'AE', city: 'Dubai', address: '9 Sample Marina', email: 'buyer@marina.example.com', contact: 'Noor', terms_days: 30 }).id;
    if (have('cushion', wh1) >= 12 * Q) go('sales.save', { type: 'inv', party_id: abroad, warehouse_id: wh1, lines: [line('cushion', 12)], post: true, export: { port: 'INCOK1' } });
    const hex = (n) => { let x = n * 7919 + 13, o = ''; while (o.length < 64) { x = (x * 48271) % 2147483647; o += x.toString(16); } return o.slice(0, 64); }, VAN = ['KL11AB1234', 'KL11CD5678'], old = addDays(today, -6);
    for (const d of db.all("SELECT d.id, d.no, d.type, d.date, d.total, p.gstin, d.source_id FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type IN ('inv', 'dn') AND d.status = 'posted' AND d.opening = 0 AND d.counter = 0 ORDER BY d.id")) {
      on(d.date, 16);
      const goods = db.get("SELECT 1 FROM doc_lines l JOIN items i ON i.id = l.item_id WHERE l.doc_id = ? AND i.kind = 'stock'", [d.id]), first = d.type === 'dn' || !d.source_id;
      if (goods && first && d.total > 5000000 && (d.date < old || d.id % 2)) go('sales.transport', { id: d.id, transport: { mode: '1', vehicle: VAN[d.id % 2], km: 40 + (d.id % 9) * 35 } });
      if (goods && first && d.total > 5000000 && d.date < old) go('eway.record', { id: d.id, no: String(990000000000 + d.id), date: d.date });
      if (d.type === 'inv' && d.gstin && d.date < old) go('einvoice.record', { id: d.id, irn: hex(d.id), ack_no: String(990000000000000 + d.id), ack_at: `${d.date.split('-').reverse().join('/')} 16:20:00`, qr: `SAMPLE.${btoa(JSON.stringify({ data: JSON.stringify({ DocNo: d.no, TotInvVal: d.total / 100, note: 'Made-up sample, not a real e-invoice' }) })).replace(/=+$/, '')}.SAMPLE` });
    }
    on(today, 12);
    const before = addMonths(monthOf(today), -1);
    for (let m = monthOf(start), k = 1; m < before; m = addMonths(m, 1)) for (const kind of ['gstr1', 'gstr3b']) go('returns.file', { kind, period: m, arn: `AA32${m.slice(5)}${m.slice(2, 4)}000000${k++}`.slice(0, 15), filed_on: `${addMonths(m, 1)}-${kind === 'gstr1' ? '10' : '19'}` });
    // GSTR-2B for the last two months, with one bill missing, one different and one the books don't have.
    for (const at of [addMonths(before, -1), before]) {
      const bills = db.all("SELECT d.*, p.gstin, p.name AS party FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type = 'bill' AND d.status = 'posted' AND d.opening = 0 AND p.gstin <> '' AND d.date BETWEEN ? AND ? ORDER BY d.id", [monthStart(at), monthEnd(at)]), by2 = new Map(), dd = (x) => x.split('-').reverse().join('-');
      bills.forEach((b, i) => { if (i === 1 && bills.length > 2) return; if (!by2.has(b.gstin)) by2.set(b.gstin, { ctin: b.gstin, trdnm: b.party, inv: [] }); const x = i === 2 ? 1.1 : 1, r = (v) => Math.round(v * x) / 100; by2.get(b.gstin).inv.push({ inum: b.ref, dt: dd(b.date), val: r(b.total), pos: '32', rev: 'N', itcavl: 'Y', txval: r(b.taxable), igst: r(b.igst), cgst: r(b.cgst), sgst: r(b.sgst), cess: 0 }); });
      if (bills.length) { const g = by2.get(bills[0].gstin); g.inv.push({ inum: 'S/399', dt: dd(monthEnd(at)), val: 11800, pos: '32', rev: 'N', itcavl: 'Y', txval: 10000, ...(bills[0].igst ? { igst: 1800, cgst: 0, sgst: 0 } : { igst: 0, cgst: 900, sgst: 900 }), cess: 0 }); go('match.import', { data: { data: { rtnprd: at.slice(5) + at.slice(0, 4), docdata: { b2b: [...by2.values()] } } } }); }
    }
    const ty = +today.slice(5, 7) >= 4 ? y : String(+today.slice(0, 4) - 1);
    go('tax.save', { id: emp[4], fy: ty, regime: 'old', rent: 14400000, c80: 6000000, health: 1800000, checked: false });
    for (const e of emp.slice(1)) go('tax.auto', { id: e, on: true });
    for (const d of db.all("SELECT id FROM docs WHERE type = 'inv' AND status = 'posted' AND opening = 0 AND counter = 0 ORDER BY id DESC LIMIT 4")) go('mail.document', { id: d.id });
    for (const d of db.all("SELECT id FROM docs WHERE type = 'inv' AND status = 'posted' AND opening = 0 AND counter = 0 AND settled < total AND due_date < ? ORDER BY due_date LIMIT 2", [today])) go('mail.document', { id: d.id, overdue: true });
  });
}

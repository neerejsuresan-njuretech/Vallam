// The database of one company. Each entry in MIGRATIONS runs once, in order.
// Add new entries at the end; never edit one that has shipped.

const V1 = `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE series (name TEXT PRIMARY KEY, prefix TEXT NOT NULL, yearly INTEGER NOT NULL DEFAULT 1) WITHOUT ROWID;
CREATE TABLE counters (name TEXT NOT NULL, fy TEXT NOT NULL, last INTEGER NOT NULL, PRIMARY KEY (name, fy)) WITHOUT ROWID;
CREATE TABLE roles (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, perms TEXT NOT NULL, builtin INTEGER NOT NULL DEFAULT 0);
CREATE TABLE members (user_id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, role_id INTEGER NOT NULL REFERENCES roles(id),
  active INTEGER NOT NULL DEFAULT 1, joined TEXT NOT NULL);
CREATE TABLE audit (id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER, user_name TEXT NOT NULL, op TEXT NOT NULL,
  entity TEXT NOT NULL, entity_id INTEGER, summary TEXT NOT NULL, detail TEXT);
CREATE INDEX audit_entity ON audit(entity, entity_id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'The history can not be changed'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'The history can not be changed'); END;
CREATE TABLE requests (rid TEXT PRIMARY KEY, at TEXT NOT NULL, result TEXT) WITHOUT ROWID;

CREATE TABLE accounts (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','income','expense')),
  grp TEXT NOT NULL, role TEXT UNIQUE, money INTEGER NOT NULL DEFAULT 0, control INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '');
CREATE TABLE journals (id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE, date TEXT NOT NULL, kind TEXT NOT NULL, doc_type TEXT, doc_id INTEGER,
  narration TEXT NOT NULL DEFAULT '', reversal_of INTEGER REFERENCES journals(id), reversed_by INTEGER REFERENCES journals(id),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX journals_date ON journals(date);
CREATE INDEX journals_doc ON journals(doc_type, doc_id);
CREATE TABLE journal_lines (id INTEGER PRIMARY KEY, journal_id INTEGER NOT NULL REFERENCES journals(id), account_id INTEGER NOT NULL REFERENCES accounts(id),
  debit INTEGER NOT NULL DEFAULT 0 CHECK (debit >= 0), credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  party_id INTEGER REFERENCES parties(id), project_id INTEGER REFERENCES projects(id), memo TEXT NOT NULL DEFAULT '', cleared_on TEXT,
  CHECK (debit = 0 OR credit = 0));
CREATE INDEX jl_journal ON journal_lines(journal_id);
CREATE INDEX jl_account ON journal_lines(account_id);
CREATE INDEX jl_party ON journal_lines(party_id) WHERE party_id IS NOT NULL;
CREATE INDEX jl_project ON journal_lines(project_id) WHERE project_id IS NOT NULL;
CREATE TRIGGER journals_no_delete BEFORE DELETE ON journals BEGIN SELECT RAISE(ABORT, 'Posted entries can not be deleted'); END;
CREATE TRIGGER jl_no_delete BEFORE DELETE ON journal_lines BEGIN SELECT RAISE(ABORT, 'Posted entries can not be deleted'); END;
CREATE TRIGGER jl_no_change BEFORE UPDATE OF debit, credit, account_id, journal_id, party_id ON journal_lines BEGIN SELECT RAISE(ABORT, 'Posted entries can not be changed'); END;

CREATE TABLE parties (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, is_customer INTEGER NOT NULL DEFAULT 0, is_supplier INTEGER NOT NULL DEFAULT 0,
  gstin TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', ship_address TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  terms_days INTEGER NOT NULL DEFAULT 0, credit_limit INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL);
CREATE INDEX parties_name ON parties(name COLLATE NOCASE);

CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE items (id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('stock','service')),
  unit TEXT NOT NULL DEFAULT 'NOS', category_id INTEGER REFERENCES categories(id), hsn TEXT NOT NULL DEFAULT '', gst INTEGER NOT NULL DEFAULT 0,
  sale_price INTEGER NOT NULL DEFAULT 0, buy_price INTEGER NOT NULL DEFAULT 0, reorder_level INTEGER NOT NULL DEFAULT 0, reorder_qty INTEGER NOT NULL DEFAULT 0,
  barcode TEXT NOT NULL DEFAULT '', supplier_id INTEGER REFERENCES parties(id), income_account INTEGER REFERENCES accounts(id), expense_account INTEGER REFERENCES accounts(id),
  description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE INDEX items_name ON items(name COLLATE NOCASE);
CREATE INDEX items_barcode ON items(barcode) WHERE barcode <> '';
CREATE TABLE warehouses (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE stock (item_id INTEGER NOT NULL REFERENCES items(id), warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0), value INTEGER NOT NULL DEFAULT 0 CHECK (value >= 0), PRIMARY KEY (item_id, warehouse_id)) WITHOUT ROWID;
CREATE TABLE stock_moves (id INTEGER PRIMARY KEY, date TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES items(id), warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  qty INTEGER NOT NULL, value INTEGER NOT NULL, doc_type TEXT NOT NULL, doc_id INTEGER NOT NULL, line_id INTEGER, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE INDEX moves_item ON stock_moves(item_id, warehouse_id, date);
CREATE INDEX moves_doc ON stock_moves(doc_type, doc_id);

CREATE TABLE docs (id INTEGER PRIMARY KEY, type TEXT NOT NULL CHECK (type IN ('quote','so','dn','inv','cn','po','grn','bill','dbn')),
  no TEXT UNIQUE, date TEXT NOT NULL, due_date TEXT, party_id INTEGER NOT NULL REFERENCES parties(id), status TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '', pos_state TEXT NOT NULL DEFAULT '', warehouse_id INTEGER REFERENCES warehouses(id), project_id INTEGER REFERENCES projects(id),
  inclusive INTEGER NOT NULL DEFAULT 0, itc INTEGER NOT NULL DEFAULT 1, opening INTEGER NOT NULL DEFAULT 0, counter INTEGER NOT NULL DEFAULT 0, restock INTEGER NOT NULL DEFAULT 1,
  subtotal INTEGER NOT NULL DEFAULT 0, discount INTEGER NOT NULL DEFAULT 0, taxable INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0,
  igst INTEGER NOT NULL DEFAULT 0, round_off INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, settled INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '', terms TEXT NOT NULL DEFAULT '', source_id INTEGER REFERENCES docs(id), lead_id INTEGER,
  created_by TEXT NOT NULL, created_by_id INTEGER, created_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT, cancelled_by TEXT, cancelled_at TEXT, cancel_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX docs_type ON docs(type, date);
CREATE INDEX docs_party ON docs(party_id, type);
CREATE INDEX docs_source ON docs(source_id) WHERE source_id IS NOT NULL;
CREATE TABLE doc_lines (id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES docs(id), pos INTEGER NOT NULL, item_id INTEGER REFERENCES items(id),
  account_id INTEGER REFERENCES accounts(id), description TEXT NOT NULL DEFAULT '', hsn TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL CHECK (qty > 0), rate INTEGER NOT NULL DEFAULT 0 CHECK (rate >= 0), disc INTEGER NOT NULL DEFAULT 0, gst INTEGER NOT NULL DEFAULT 0,
  gross INTEGER NOT NULL DEFAULT 0, taxable INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0,
  source_line_id INTEGER REFERENCES doc_lines(id), moved INTEGER NOT NULL DEFAULT 0, billed INTEGER NOT NULL DEFAULT 0, returned INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0);
CREATE INDEX dl_doc ON doc_lines(doc_id);
CREATE INDEX dl_source ON doc_lines(source_line_id) WHERE source_line_id IS NOT NULL;
CREATE INDEX dl_item ON doc_lines(item_id);

CREATE TABLE payments (id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE, date TEXT NOT NULL, side TEXT NOT NULL CHECK (side IN ('customer','supplier')),
  dir TEXT NOT NULL CHECK (dir IN ('in','out')), party_id INTEGER NOT NULL REFERENCES parties(id), account_id INTEGER NOT NULL REFERENCES accounts(id),
  amount INTEGER NOT NULL CHECK (amount >= 0), tds INTEGER NOT NULL DEFAULT 0 CHECK (tds >= 0), total INTEGER NOT NULL CHECK (total > 0), settled INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'posted',
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, cancelled_by TEXT, cancelled_at TEXT, cancel_reason TEXT);
CREATE INDEX pay_party ON payments(party_id);
CREATE INDEX pay_date ON payments(date);
CREATE TABLE matches (id INTEGER PRIMARY KEY, side TEXT NOT NULL, dr_kind TEXT NOT NULL CHECK (dr_kind IN ('doc','pay')), dr_id INTEGER NOT NULL,
  cr_kind TEXT NOT NULL CHECK (cr_kind IN ('doc','pay')), cr_id INTEGER NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), date TEXT NOT NULL);
CREATE INDEX match_dr ON matches(dr_kind, dr_id);
CREATE INDEX match_cr ON matches(cr_kind, cr_id);

CREATE TABLE stock_docs (id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE, type TEXT NOT NULL CHECK (type IN ('opening','adjust','transfer','count')), date TEXT NOT NULL,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), to_warehouse_id INTEGER REFERENCES warehouses(id), reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'posted',
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, cancelled_by TEXT, cancelled_at TEXT, cancel_reason TEXT);
CREATE TABLE stock_doc_lines (id INTEGER PRIMARY KEY, stock_doc_id INTEGER NOT NULL REFERENCES stock_docs(id), item_id INTEGER NOT NULL REFERENCES items(id),
  qty INTEGER NOT NULL, value INTEGER NOT NULL DEFAULT 0, counted INTEGER, was INTEGER);
CREATE INDEX sdl_doc ON stock_doc_lines(stock_doc_id);

CREATE TABLE boms (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), name TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0),
  labour INTEGER NOT NULL DEFAULT 0, overhead INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, notes TEXT NOT NULL DEFAULT '');
CREATE TABLE bom_lines (id INTEGER PRIMARY KEY, bom_id INTEGER NOT NULL REFERENCES boms(id), item_id INTEGER NOT NULL REFERENCES items(id), qty INTEGER NOT NULL CHECK (qty > 0));
CREATE INDEX bl_bom ON bom_lines(bom_id);
CREATE TABLE work_orders (id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE, item_id INTEGER NOT NULL REFERENCES items(id), bom_id INTEGER NOT NULL REFERENCES boms(id),
  qty INTEGER NOT NULL CHECK (qty > 0), done INTEGER NOT NULL DEFAULT 0, warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), date TEXT NOT NULL, due_date TEXT,
  status TEXT NOT NULL DEFAULT 'planned', wip INTEGER NOT NULL DEFAULT 0, spent INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', so_id INTEGER REFERENCES docs(id),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE wo_lines (id INTEGER PRIMARY KEY, wo_id INTEGER NOT NULL REFERENCES work_orders(id), item_id INTEGER NOT NULL REFERENCES items(id), qty INTEGER NOT NULL,
  issued INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0);
CREATE INDEX wl_wo ON wo_lines(wo_id);

CREATE TABLE departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE employees (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  department_id INTEGER REFERENCES departments(id), designation TEXT NOT NULL DEFAULT '', manager_id INTEGER REFERENCES employees(id), user_id INTEGER UNIQUE,
  joined TEXT NOT NULL, left_on TEXT, basic INTEGER NOT NULL DEFAULT 0, hra INTEGER NOT NULL DEFAULT 0, allowance INTEGER NOT NULL DEFAULT 0,
  pf INTEGER NOT NULL DEFAULT 0, esi INTEGER NOT NULL DEFAULT 0, pt INTEGER NOT NULL DEFAULT 0, tds INTEGER NOT NULL DEFAULT 0, hour_cost INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE leave_types (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, days INTEGER NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE leaves (id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), type_id INTEGER NOT NULL REFERENCES leave_types(id), from_date TEXT NOT NULL, to_date TEXT NOT NULL,
  half INTEGER NOT NULL DEFAULT 0, days INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL);
CREATE INDEX leaves_emp ON leaves(employee_id, from_date);
CREATE TABLE attendance (employee_id INTEGER NOT NULL REFERENCES employees(id), date TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('P','A','H','L','W')), note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (employee_id, date)) WITHOUT ROWID;
CREATE TABLE holidays (date TEXT PRIMARY KEY, name TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE payruns (id INTEGER PRIMARY KEY, month TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', gross INTEGER NOT NULL DEFAULT 0, deductions INTEGER NOT NULL DEFAULT 0,
  employer INTEGER NOT NULL DEFAULT 0, net INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL, approved_by TEXT, paid_on TEXT);
CREATE UNIQUE INDEX payruns_month ON payruns(month) WHERE status <> 'cancelled';
CREATE TABLE payslips (id INTEGER PRIMARY KEY, payrun_id INTEGER NOT NULL REFERENCES payruns(id), employee_id INTEGER NOT NULL REFERENCES employees(id), days INTEGER NOT NULL, lop INTEGER NOT NULL DEFAULT 0,
  basic INTEGER NOT NULL DEFAULT 0, hra INTEGER NOT NULL DEFAULT 0, allowance INTEGER NOT NULL DEFAULT 0, bonus INTEGER NOT NULL DEFAULT 0, gross INTEGER NOT NULL DEFAULT 0,
  pf INTEGER NOT NULL DEFAULT 0, esi INTEGER NOT NULL DEFAULT 0, pt INTEGER NOT NULL DEFAULT 0, tds INTEGER NOT NULL DEFAULT 0, other INTEGER NOT NULL DEFAULT 0, net INTEGER NOT NULL DEFAULT 0,
  er_pf INTEGER NOT NULL DEFAULT 0, er_esi INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', UNIQUE (payrun_id, employee_id));
CREATE TABLE claims (id INTEGER PRIMARY KEY, no TEXT NOT NULL UNIQUE, employee_id INTEGER NOT NULL REFERENCES employees(id), date TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  total INTEGER NOT NULL DEFAULT 0, decided_by TEXT, decided_at TEXT, paid_on TEXT, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE claim_lines (id INTEGER PRIMARY KEY, claim_id INTEGER NOT NULL REFERENCES claims(id), date TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id), description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0), project_id INTEGER REFERENCES projects(id));
CREATE INDEX cl_claim ON claim_lines(claim_id);

CREATE TABLE projects (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, customer_id INTEGER REFERENCES parties(id), manager_id INTEGER REFERENCES employees(id),
  start_date TEXT, end_date TEXT, status TEXT NOT NULL DEFAULT 'active', billing TEXT NOT NULL DEFAULT 'time', rate INTEGER NOT NULL DEFAULT 0, budget INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE tasks (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', assignee_id INTEGER REFERENCES employees(id),
  status TEXT NOT NULL DEFAULT 'todo', priority TEXT NOT NULL DEFAULT 'normal', due_date TEXT, estimate INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, done_at TEXT);
CREATE INDEX tasks_project ON tasks(project_id);
CREATE TABLE timesheets (id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), project_id INTEGER NOT NULL REFERENCES projects(id), task_id INTEGER REFERENCES tasks(id),
  date TEXT NOT NULL, minutes INTEGER NOT NULL CHECK (minutes > 0 AND minutes <= 1440), note TEXT NOT NULL DEFAULT '', billable INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'pending',
  cost INTEGER NOT NULL DEFAULT 0, invoice_id INTEGER REFERENCES docs(id), decided_by TEXT, created_at TEXT NOT NULL);
CREATE INDEX ts_project ON timesheets(project_id);
CREATE INDEX ts_emp ON timesheets(employee_id, date);

CREATE TABLE leads (id INTEGER PRIMARY KEY, name TEXT NOT NULL, company TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'new', value INTEGER NOT NULL DEFAULT 0, chance INTEGER NOT NULL DEFAULT 20, owner TEXT NOT NULL DEFAULT '', next_action TEXT NOT NULL DEFAULT '', next_date TEXT,
  notes TEXT NOT NULL DEFAULT '', party_id INTEGER REFERENCES parties(id), lost_reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, closed_at TEXT);
CREATE TABLE activities (id INTEGER PRIMARY KEY, lead_id INTEGER REFERENCES leads(id), party_id INTEGER REFERENCES parties(id), at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, user_name TEXT NOT NULL);
CREATE INDEX act_lead ON activities(lead_id);
CREATE INDEX act_party ON activities(party_id);

CREATE TABLE assets (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', custodian_id INTEGER REFERENCES employees(id),
  bought TEXT NOT NULL, cost INTEGER NOT NULL, salvage INTEGER NOT NULL DEFAULT 0, method TEXT NOT NULL DEFAULT 'slm', life_months INTEGER NOT NULL DEFAULT 60, wdv_rate INTEGER NOT NULL DEFAULT 0,
  accumulated INTEGER NOT NULL DEFAULT 0, last_dep TEXT, status TEXT NOT NULL DEFAULT 'active', disposed_on TEXT, proceeds INTEGER NOT NULL DEFAULT 0, serial TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE depreciation (id INTEGER PRIMARY KEY, asset_id INTEGER NOT NULL REFERENCES assets(id), month TEXT NOT NULL, amount INTEGER NOT NULL, journal_id INTEGER NOT NULL REFERENCES journals(id), UNIQUE (asset_id, month));
CREATE TABLE budgets (account_id INTEGER NOT NULL REFERENCES accounts(id), month TEXT NOT NULL, amount INTEGER NOT NULL, PRIMARY KEY (account_id, month)) WITHOUT ROWID;
`;

const V2 = `
ALTER TABLE parties ADD COLUMN city TEXT NOT NULL DEFAULT '';
ALTER TABLE parties ADD COLUMN pin TEXT NOT NULL DEFAULT '';
ALTER TABLE parties ADD COLUMN gst_kind TEXT NOT NULL DEFAULT '';
ALTER TABLE parties ADD COLUMN country TEXT NOT NULL DEFAULT '';
ALTER TABLE parties ADD COLUMN ship_name TEXT NOT NULL DEFAULT '';
ALTER TABLE parties ADD COLUMN ship_city TEXT NOT NULL DEFAULT '';
ALTER TABLE parties ADD COLUMN ship_pin TEXT NOT NULL DEFAULT '';
ALTER TABLE parties ADD COLUMN ship_state TEXT NOT NULL DEFAULT '';
ALTER TABLE warehouses ADD COLUMN city TEXT NOT NULL DEFAULT '';
ALTER TABLE warehouses ADD COLUMN pin TEXT NOT NULL DEFAULT '';
ALTER TABLE docs ADD COLUMN lut INTEGER NOT NULL DEFAULT 0;
ALTER TABLE docs ADD COLUMN transport TEXT NOT NULL DEFAULT '';
ALTER TABLE docs ADD COLUMN export TEXT NOT NULL DEFAULT '';
ALTER TABLE docs ADD COLUMN emailed_at TEXT;
ALTER TABLE payslips ADD COLUMN tax_own INTEGER NOT NULL DEFAULT 0;
ALTER TABLE employees ADD COLUMN pan TEXT NOT NULL DEFAULT '';
ALTER TABLE employees ADD COLUMN uan TEXT NOT NULL DEFAULT '';
ALTER TABLE employees ADD COLUMN esic TEXT NOT NULL DEFAULT '';
ALTER TABLE employees ADD COLUMN tax_auto INTEGER NOT NULL DEFAULT 0;

CREATE TABLE einvoices (doc_id INTEGER PRIMARY KEY REFERENCES docs(id), status TEXT NOT NULL CHECK (status IN ('sent','done','cancelled')), irn TEXT NOT NULL DEFAULT '', ack_no TEXT NOT NULL DEFAULT '',
  ack_at TEXT NOT NULL DEFAULT '', qr TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, by TEXT NOT NULL, cancelled_at TEXT, cancel_reason TEXT NOT NULL DEFAULT '');
CREATE UNIQUE INDEX einvoices_irn ON einvoices(irn) WHERE irn <> '';
CREATE TABLE ewaybills (id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES docs(id), no TEXT NOT NULL UNIQUE, date TEXT NOT NULL, valid_to TEXT, vehicle TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  at TEXT NOT NULL, by TEXT NOT NULL, cancelled_at TEXT);
CREATE UNIQUE INDEX ewaybills_doc ON ewaybills(doc_id) WHERE status = 'active';
CREATE TABLE gst_returns (kind TEXT NOT NULL CHECK (kind IN ('gstr1','gstr3b')), period TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', extra TEXT NOT NULL DEFAULT '{}', filed TEXT, arn TEXT NOT NULL DEFAULT '', filed_on TEXT, by TEXT NOT NULL DEFAULT '', PRIMARY KEY (kind, period)) WITHOUT ROWID;
CREATE TABLE gstr2b (id INTEGER PRIMARY KEY, period TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('inv','cn','dn')), ctin TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', no TEXT NOT NULL, date TEXT, value INTEGER NOT NULL DEFAULT 0, taxable INTEGER NOT NULL DEFAULT 0,
  igst INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, itc INTEGER NOT NULL DEFAULT 1, rcm INTEGER NOT NULL DEFAULT 0, doc_id INTEGER REFERENCES docs(id), own INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', UNIQUE (period, kind, ctin, no));
CREATE TABLE tax_plans (employee_id INTEGER NOT NULL REFERENCES employees(id), fy TEXT NOT NULL, regime TEXT NOT NULL DEFAULT 'new' CHECK (regime IN ('new','old')), data TEXT NOT NULL DEFAULT '{}', checked INTEGER NOT NULL DEFAULT 0, by TEXT NOT NULL DEFAULT '', at TEXT NOT NULL DEFAULT '', PRIMARY KEY (employee_id, fy)) WITHOUT ROWID;
CREATE TABLE emails (id INTEGER PRIMARY KEY, at TEXT NOT NULL, by TEXT NOT NULL, kind TEXT NOT NULL, to_addr TEXT NOT NULL, cc TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL, body TEXT NOT NULL, attach TEXT NOT NULL DEFAULT '[]', entity TEXT NOT NULL DEFAULT '', entity_id INTEGER, party_id INTEGER,
  step INTEGER, status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed','held')), tries INTEGER NOT NULL DEFAULT 0, next_at TEXT, error TEXT NOT NULL DEFAULT '', sent_at TEXT);
CREATE INDEX emails_due ON emails(status, next_at);
CREATE INDEX emails_entity ON emails(entity, entity_id);
CREATE TABLE email_words (kind TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE private (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
`;

export const MIGRATIONS = [V1, V2];

export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL)');
  const row = db.get('SELECT max(v) AS v FROM schema_version');
  let v = row?.v || 0;
  for (; v < MIGRATIONS.length; v++) {
    db.tx(() => {
      db.exec(MIGRATIONS[v]);
      db.run('INSERT INTO schema_version (v) VALUES (?)', [v + 1]);
    });
  }
}

/** Every table that a backup carries, parents before children. The table called private (the mail password, locked with a key kept elsewhere) is left out on purpose. */
export const TABLES = ['settings', 'series', 'counters', 'roles', 'members', 'accounts', 'departments', 'employees', 'parties', 'categories', 'items', 'warehouses', 'projects',
  'journals', 'journal_lines', 'stock', 'stock_moves', 'docs', 'doc_lines', 'payments', 'matches', 'stock_docs', 'stock_doc_lines', 'boms', 'bom_lines', 'work_orders', 'wo_lines',
  'leave_types', 'leaves', 'attendance', 'holidays', 'payruns', 'payslips', 'claims', 'claim_lines', 'tasks', 'timesheets', 'leads', 'activities', 'assets', 'depreciation', 'budgets', 'einvoices', 'ewaybills', 'gst_returns', 'gstr2b', 'tax_plans', 'emails', 'email_words', 'audit'];

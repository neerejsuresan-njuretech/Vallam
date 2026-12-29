# Njure ERP

Business software by Njure Tech: sales, purchases, stock, manufacturing, accounts with GST, staff and payroll, projects, leads and assets, on one shared set of books. "Njure ERP" is a working title.

It has no outside packages to install. It needs only [Node.js](https://nodejs.org) 22.13 or newer.

## Run it on a computer

```
node src/server/node.js
```

Open http://localhost:8080. The first person to sign up owns it and invites the rest. Choose **Sample** when it asks for a company to look around a made-up one first.

| Setting | What it does | If left out |
| --- | --- | --- |
| `PORT`, `HOST` | Where it listens. Use `HOST=0.0.0.0` to let other computers on your network in. | `8080`, this computer only |
| `DATA` | Folder for the databases | `data` beside the code |
| `SIGNUP` | `first`: only the first person can sign up. `open`: anyone can. `closed`: nobody, without an invitation. | `first` |
| `TRUST_PROXY` | Set to `1` behind a web server that adds https | off |

Put it behind https before people use it over the internet. Each company is one SQLite file in the data folder. A copy of every file is made each day in `data/backups`, and the last 14 days are kept. Copy that folder somewhere else as well.

Locked out? `node src/server/node.js reset-password you@example.com` prints a link that sets a new password.

## Run it on Cloudflare

`wrangler.jsonc` is ready. `npx wrangler dev` tries it on your own computer, and `npx wrangler deploy` puts it live. Each company gets its own Durable Object with its own database. It has been tested with `wrangler dev`, and has not been deployed yet.

## What is in it

| Part | What it does |
| --- | --- |
| Sales | Quotations, orders, part deliveries, invoices, credit notes, money received, counter sales, credit limits |
| Purchases | Orders with an approval limit, goods receipts, bills, debit notes, money paid, TDS held back |
| Stock | Warehouses, average cost, counts, corrections, transfers, reorder levels that make purchase orders |
| Manufacturing | Recipes, work orders, issuing materials, cost of what is made |
| Accounts | Double entry, day book, bank matching from a statement file, GST figures for GSTR-1 and GSTR-3B, budgets, closing a period |
| Staff | Records, leave, attendance, payroll with PF, ESI and professional tax, payslips, expense claims |
| Projects | Task board, hours with approval, cost and margin, invoices from hours |
| Leads | Board, notes and next steps, turning a lead into a customer and a quotation |
| Assets | Register, monthly depreciation, selling and scrapping |
| Reports | Profit and loss, balance sheet, cash flow, trial balance, ledgers, ageing, statements, sales and purchases by customer, item and month, stock value |
| Settings | 11 roles you can change, invitations, number series, bringing lists in from CSV, backup and restore, a history that nobody can edit, and a check that adds the books up again |

Posted papers are never deleted. Cancelling one makes an opposite entry, so the history stays whole.

## What is not in it

- E-invoice (IRN), e-way bills, and filing GST returns. It gives the figures to file from.
- Income tax on salaries is typed in, not worked out. PF, ESI and GST rates are settings: check them with an accountant before you rely on them.
- Sending email or WhatsApp. Invoices are printed or saved as PDF, and invitations are links you send yourself.
- Batch, serial and expiry tracking, price lists, foreign currencies, repeating invoices, and live bank feeds.
- Phone apps. The screens work in a phone's browser.

## For developers

```
public/          screens (plain JavaScript, no build step)
src/core/        every rule of the ERP, the same on a computer, on Cloudflare and in the trial page
src/server/      node.js for a computer, worker.js for Cloudflare, http.js shared by both
trial/           a copy that runs wholly inside one web page (tools/trial.mjs puts it together)
test/            npm test: 39 tests, one of them 6,000 random actions with the books checked along the way
test/screens/    the same work done through the real screens in a browser
```

Every action is a named operation, sent as `POST /api/op`. To use it from another program, make a key under **Your account**:

```
curl https://your-erp/api/op -H "Authorization: Bearer erp_..." -H "Content-Type: application/json" \
  -d '{"op":"items.list","args":{"q":"chair"}}'
```

Amounts are whole paise, quantities are thousandths, and rates are hundredths of a percent, so nothing is ever rounded by accident. Send a `rid` of your own with a change, and sending it twice counts once.

Other people's work in here is listed in [LICENCES.md](LICENCES.md).

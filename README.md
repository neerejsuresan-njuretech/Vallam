# Vallam

Business software by Njure Tech: sales, purchases, stock, manufacturing, accounts with GST, staff and payroll, projects, leads and assets, on one shared set of books. Vallam (വള്ളം) is Malayalam for boat: a Kerala snake boat wins when everyone in it rows in time.

It has no outside packages to install. It needs only [Node.js](https://nodejs.org) 22.13 or newer.

## Run it on a computer

```
npm start
```

Open http://localhost:8080. The first person to sign up owns it and invites the rest. Choose **Sample** when it asks for a company to look around a made-up one first.

| Setting | What it does | If left out |
| --- | --- | --- |
| `PORT`, `HOST` | Where it listens. Use `HOST=0.0.0.0` to let other computers on your network in. | `8080`, this computer only |
| `DATA` | Folder for the databases | `data` beside the code |
| `SIGNUP` | `first`: only the first person can sign up. `open`: anyone can. `closed`: nobody, without an invitation. | `first` |
| `SETUP` | The SHA-256 of a set-up code. Then only whoever opens `/#/setup/THE-CODE` can be the first person. | no code |
| `TRUST_PROXY` | Set to `1` behind a web server that adds https | off |
| `MAIL_ALLOW_LOCAL` | Set to `1` to let companies send email through a mail server inside your own network | off |

Put it behind https before people use it over the internet. Each company is one SQLite file in the data folder. A copy of every file is made each day in `data/backups`, and the last 14 days are kept. Copy that folder somewhere else as well.

Locked out? `node src/server/node.js reset-password you@example.com` prints a link that sets a new password.

## The service at vallam.njuregroup.in

`wrangler.jsonc` runs Vallam as a service on Cloudflare: anyone can sign up, every company starts on the Free plan, and each has a Durable Object with a database of its own. It has been live since 30 December 2026, and every push to `main` on GitHub is built and put live by Cloudflare. After a deploy, open `/api/health?full`: `"ok": true` means that it can save, read and check passwords there.

| | Free | Growth | Business |
| --- | --- | --- | --- |
| A month, for one company | ₹0 | ₹499 | ₹1,499 |
| People | 2 | 10 | any number |
| Invoices posted a month | 50 | any number | any number |

These are the starting values in `src/core/cloud.js`. Change them in the console, not in the code. Paid time that runs out locks the company until it is renewed. An owner can still download a backup.

- **Pages:** `/` is the front page, `/app` is Vallam itself, `/try/` is a sample company that runs inside the visitor's browser, and `/terms`, `/privacy` and `/refunds` are the policies. After changing `src/core` or `trial/`, run `node tools/site.mjs` to bring the sample up to date.
- **Console:** `/app#/console`, only for the account whose email is `OPERATOR`. That account is opened with the set-up link (`/#/setup/THE-CODE`, see `wrangler.jsonc`). It shows companies, plans and payments, never anybody's books.

### Taking payments with Razorpay

Buyers pay on a Razorpay **payment page**. Razorpay then tells Vallam, and the plan opens by itself. No Razorpay API keys are used.

1. Make a payment page with an amount field named **Amount** that the customer decides, and a required text field named **Vallam code**. Vallam fills in both. Don't rename them. Paste the page's address in the console, under Prices and settings.
2. Nothing else. The webhook that Kurukku already has covers the whole Razorpay account. Kurukku checks each message and passes the ones with a Vallam code on to the `Payments` entrypoint in `src/server/worker.js`, over a private link inside Cloudflare (`RAZORPAY_VIA` in `wrangler.jsonc`).

To cut Vallam loose from Kurukku, add a webhook in Razorpay to `https://vallam.njuregroup.in/api/razorpay` for `payment.captured` and `refund.processed`, and put its secret in the `vallam` Worker as a **Secret** named `RAZORPAY_WEBHOOK_SECRET`. A message that arrives both ways counts once.

A refund made in Razorpay takes the matching days back. A payment with a wrong code waits in the console to be matched.

### Emails from the service

Add `SMTP_USER` and `SMTP_PASS` as **Secrets** (a Gmail address and an app password; for another provider also `SMTP_HOST` and `SMTP_PORT`). With them, new people confirm their email, forgotten passwords are reset by email, and owners are told before a plan ends. Without them those three are off.

### Trying the service on a computer

`OPERATOR=you@example.com SETUP=<SHA-256 of a code> npm start`. Leave `OPERATOR` out and Vallam is a copy for one business, with no plans or limits.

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
| GST | E-invoice files and the portal's answers with their QR codes, e-way bills, GSTR-1 and GSTR-3B as files for the portal, due dates, matching bills with GSTR-2B |
| Income tax | Tax on each salary worked out from the year's pay, new and old regimes, spread over the months left; figures for Form 138 |
| Email | Invoices, orders, receipts, statements, payslips, reminders and invitations, with PDFs, through the company's own mail account |
| Many at once | Every list lets you tick rows and act on all of them; what can't be done is listed with the reason |
| Assets | Register, monthly depreciation, selling and scrapping |
| Reports | Profit and loss, balance sheet, cash flow, trial balance, ledgers, ageing, statements, sales and purchases by customer, item and month, stock value |
| Settings | 11 roles you can change, invitations, number series, bringing lists in from CSV, backup and restore, a history that nobody can edit, and a check that adds the books up again |

Posted papers are never deleted. Cancelling one makes an opposite entry, so the history stays whole.

## What is not in it

- A direct line to the government. Vallam makes the files that the GST, e-invoice and e-way bill portals take, and reads what they give back. Uploading and filing happen on the portals, signed in as the business. A direct line needs a GST Suvidha Provider's account.
- A promise that the rates are right for you. GST, PF, ESI, professional tax and income tax rates are settings: check them, and the first files, with an accountant.
- Form 130 and the quarterly TDS statement itself. Vallam gives the figures; the income tax department's own tools make the forms.
- Sending WhatsApp messages by itself. The phone app can share a PDF to WhatsApp.
- Batch, serial and expiry tracking, price lists, foreign currencies, repeating invoices, and live bank feeds.

## On a phone

- **Android:** `tools/android.sh` builds `dist/vallam.apk` from `android/`. It opens a company at its own address, or the sample company with no internet. Keep the signing key: updates only install over an app signed with the same one.
- **iPhone and any other phone:** open Vallam's address in the browser and add it to the home screen. This needs https.

## For developers

```
public/          screens (plain JavaScript, no build step)
src/core/        every rule of Vallam, the same on a computer, on Cloudflare and in the trial page
src/server/      node.js for a computer, worker.js for Cloudflare, http.js shared by both
android/         the Android app: one screen that shows the pages and adds files, printing and sharing
src/core/cloud.js  plans, payments and the console: only used by the service
trial/           a copy that runs wholly inside one web page (tools/trial.mjs puts it together)
test/            npm test, with 6,000 random actions with the books checked along the way
test/screens/    the same work done through the real screens in a browser
```

Every action is a named operation, sent as `POST /api/op`. To use it from another program, make a key under **Your account**:

```
curl https://your-erp/api/op -H "Authorization: Bearer erp_..." -H "Content-Type: application/json" \
  -d '{"op":"items.list","args":{"q":"chair"}}'
```

Amounts are whole paise, quantities are thousandths, and rates are hundredths of a percent, so nothing is ever rounded by accident. Send a `rid` of your own with a change, and sending it twice counts once.

Other people's work in here is listed in [LICENCES.md](LICENCES.md).

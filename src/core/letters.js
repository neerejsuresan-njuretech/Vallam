// Vallam's own emails: how they look and what they say. Each letter gives { subject, text, html }.
// The HTML is tables and inline styles, because that is what mail apps agree on. Pictures are extra: every
// letter reads the same with them turned off. A customer's invoices and payslips don't use this: those are
// the company's own letters, in its own name.
const INK = '#14282a', SOFT = '#51666a', TEAL = '#0a5c63', SUN = '#ffb52e', LINE = '#dfe9e8', FONT = "'Anek Latin',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const HELP = 'info@njuregroup.in';

/** The shared page. picture: a file in public/mail. facts: [label, value] rows. points: [title, line] rows. button: [label, address]. */
export function page({ site, subject, peek, picture, alt, tag, title, paras = [], code, facts, points, button, after = [], note, why }) {
  const p = (t, s = '') => `<p class="vs" style="margin:0 0 16px;font:400 16px/1.6 ${FONT};color:${SOFT};${s}">${esc(t).replace(/\n/g, '<br>')}</p>`;
  const rows = [
    `<h1 class="vi" style="margin:0 0 14px;font:700 27px/1.25 ${FONT};color:${INK};letter-spacing:-.3px">${esc(title)}</h1>`, ...paras.map((t) => p(t)),
    code && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 22px"><tr><td class="vb" align="center" bgcolor="#eef6f5" style="background:#eef6f5;border:1px solid ${LINE};border-radius:14px;padding:20px 8px"><span class="vi" style="font:700 ${code.length > 6 ? 31 : 38}px/1.1 'SF Mono',Consolas,Menlo,monospace;letter-spacing:${code.length > 6 ? 4 : 9}px;color:${TEAL};padding-left:9px">${esc(code)}</span></td></tr></table>`,
    facts && `<table class="vb" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f4f9f8" style="margin:6px 0 22px;background:#f4f9f8;border:1px solid ${LINE};border-radius:14px">${facts.map(([k, v], i) => `<tr><td class="vs vl" style="padding:12px 0 12px 18px;white-space:nowrap;font:400 14px/1.4 ${FONT};color:${SOFT};${i ? `border-top:1px solid ${LINE}` : ''}">${esc(k)}</td><td class="vi vl" align="right" style="padding:12px 18px 12px 12px;word-break:break-word;overflow-wrap:anywhere;font:600 15px/1.4 ${FONT};color:${INK};${i ? `border-top:1px solid ${LINE}` : ''}">${esc(v)}</td></tr>`).join('')}</table>`,
    points && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 12px">${points.map(([t, s], i) => `<tr><td width="42" valign="top" style="padding:3px 0 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" width="28" height="28" bgcolor="${TEAL}" style="width:28px;height:28px;border-radius:14px;background:${TEAL};font:700 14px/28px ${FONT};color:#ffffff">${i + 1}</td></tr></table></td><td valign="top" style="padding:0 0 16px"><div class="vi" style="font:650 16px/1.4 ${FONT};color:${INK}">${esc(t)}</div>${s ? `<div class="vs" style="font:400 15px/1.5 ${FONT};color:${SOFT}">${esc(s)}</div>` : ''}</td></tr>`).join('')}</table>`,
    button && `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 24px"><tr><td bgcolor="${SUN}" style="background:${SUN};border-radius:12px"><a href="${esc(button[1])}" style="display:inline-block;padding:14px 28px;font:700 16px/1.2 ${FONT};color:${INK};text-decoration:none">${esc(button[0])}</a></td></tr></table>`,
    ...after.map((t) => p(t)),
    button && `<p class="vs" style="margin:0 0 8px;font:400 13px/1.5 ${FONT};color:#6d8285">Button not working? Open this address:<br><a class="va" href="${esc(button[1])}" style="color:#0b7570;word-break:break-all">${esc(button[1])}</a></p>`,
    note && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 0"><tr><td class="vs" style="border-left:3px solid ${SUN};padding:2px 0 2px 14px;font:400 14px/1.55 ${FONT};color:${SOFT}">${esc(note)}</td></tr></table>`,
  ].filter(Boolean).join('\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(subject)}</title>
<style>@media (max-width:600px){.vw{padding:0!important}.vc{border-radius:0!important}.vp{padding:26px 22px 24px!important}}@media (prefers-color-scheme:dark){.vg{background:#071517!important}.vc{background:#0f2427!important}.vi{color:#eef7f6!important}.vs{color:#a9c2c3!important}.vb{background:#153235!important;border-color:#24474a!important}.vl{border-color:#24474a!important}.va{color:#7fe0cf!important}}</style></head>
<body class="vg" style="margin:0;padding:0;background:#e9f1f0">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(peek)}${'&#8199;&#65279;&#847; '.repeat(60)}</div>
<table class="vg" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#e9f1f0" style="background:#e9f1f0"><tr><td class="vw" align="center" style="padding:28px 12px">
<table class="vc" role="presentation" width="560" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden">
<tr><td bgcolor="${TEAL}" style="background:${TEAL};padding:16px 24px;border-bottom:3px solid ${SUN}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="50"><img src="${esc(site)}/icons/192.png" width="38" height="38" alt="" style="display:block;border:0;border-radius:10px"></td><td style="font:750 23px/1 ${FONT};color:#ffffff;letter-spacing:-.2px">Vallam</td><td align="right" style="font:600 12px/1.3 ${FONT};color:#bfe3df">${esc(tag)}</td></tr></table></td></tr>
<tr><td bgcolor="#0b2529" style="background:#0b2529;font:400 13px/1.4 ${FONT};color:#bfe3df"><img src="${esc(site)}/mail/${picture}.jpg" width="560" alt="${esc(alt)}" style="display:block;width:100%;height:auto;border:0"></td></tr>
<tr><td class="vp" style="padding:32px 34px 28px">
${rows}
</td></tr>
<tr><td class="vb" bgcolor="#f4f9f8" style="background:#f4f9f8;border-top:1px solid ${LINE};padding:20px 34px 22px"><p class="vi" style="margin:0 0 6px;font:650 14px/1.4 ${FONT};color:${INK}">Everyone in the business, rowing in time.</p><p class="vs" style="margin:0;font:400 12.5px/1.6 ${FONT};color:#6d8285">Vallam, by Njure Tech, Kozhikode, Kerala. Questions? <a class="va" href="mailto:${HELP}" style="color:#0b7570">${HELP}</a><br>${esc(why)}</p></td></tr>
</table></td></tr></table></body></html>`;
  const text = [title, ...paras, code, facts && facts.map(([k, v]) => `${k}: ${v}`).join('\n'), points && points.map(([t, s], i) => `${i + 1}. ${t}${s ? `\n   ${s}` : ''}`).join('\n'), button && `${button[0]}:\n${button[1]}`, ...after, note, `--\nVallam, by Njure Tech, Kozhikode, Kerala. Questions? ${HELP}\n${why}`].filter(Boolean).join('\n\n');
  return { subject: oneLine(subject).slice(0, 200), text, html };
}

const ACCOUNT = 'You get this because this address was used on Vallam.', OWNER = 'You get this because you own this company on Vallam.';
export const signIn = ({ site, name, code, email, at }) => page({
  site, subject: `${code} is your Vallam code`, peek: 'Type it in Vallam. It works for 15 minutes.', picture: 'code', alt: 'A phone asking for a sign-in code, beside a brass padlock', tag: 'Sign-in code', title: `Hello ${name}, here is your code`,
  paras: ['Type this code in Vallam to confirm your email.'], code, facts: [['Account', email], ['Asked for', at], ['Works for', '15 minutes']],
  note: 'Never share this code. Nobody from Vallam will ask you for it. If you didn’t sign up for Vallam, ignore this email.', why: ACCOUNT });
export const password = ({ site, name, link, email, at }) => page({
  site, subject: 'Set a new Vallam password', peek: 'The link works once and runs out in a day.', picture: 'password', alt: 'A phone with a new password being saved, beside an open padlock and its key', tag: 'Password', title: 'Set a new password',
  paras: [`Hello ${name},`, 'Somebody asked for a new password for this account. If it was you, choose one here.'], facts: [['Account', email], ['Asked for', at], ['Works', 'Once, for one day']], button: ['Set a new password', link],
  note: 'If you didn’t ask for this, ignore this email. Your password stays as it is.', why: ACCOUNT });
export const welcome = ({ site, name, free }) => page({
  site, subject: 'Welcome aboard Vallam', peek: 'Three small steps to your first invoice.', picture: 'welcome', alt: 'A phone saying Welcome aboard, with the first three steps', tag: 'Welcome', title: `Welcome aboard, ${name}`,
  paras: ['Your email is confirmed and your account is ready. Post an invoice once, and stock, dues, GST and profit follow.'],
  points: [['Add your company', 'Its name, state and GSTIN, if it has one.'], ['Add what you sell and who buys it', 'Type them in, or bring in a spreadsheet.'], ['Post your first invoice', 'Send it by email or print it, with a QR code to pay by UPI.']], button: ['Open Vallam', `${site}/app`],
  after: [`You start on the Free plan: ${free}. There is no card to add, and nothing renews by itself.`], note: 'Want to look around first? The sample shop at vallam.njuregroup.in/try is full of made-up books you can’t break.', why: ACCOUNT });
/** stage 1: a week or less to go. 2: the last day. 3: it has run out. */
export const renewal = ({ site, name, company, plan, price, until, days, stage }) => {
  const over = stage === 3, last = stage === 2, left = `${days} ${days === 1 ? 'day' : 'days'}`;
  return page({
    site, subject: over ? `${company}: your Vallam plan has run out` : `${company}: your Vallam plan ends on ${until}`, peek: over ? 'Your books are safe. Renew to carry on.' : 'Nothing renews by itself. Renew when you are ready.', picture: over ? 'ended' : last ? 'lastday' : 'renew', alt: over ? 'A calendar with every day crossed off, and a phone showing the plan has ended' : last ? 'A calendar on its last day, and a phone with a Renew button' : 'A calendar with the end of the plan circled, and a phone with a Renew button',
    tag: over ? 'Plan ended' : last ? 'Last day' : 'Renewal', title: over ? `The ${plan} plan has run out` : last ? `Last day on the ${plan} plan` : `${left} left on the ${plan} plan`,
    paras: [`Hello ${name},`, over ? `Vallam is locked for ${company} until the plan is renewed. Your books are safe, and you can still download a full backup.` : `The plan for ${company} is about to end. Nothing renews by itself and nothing is taken from your account. After that day Vallam is locked until you renew.`],
    facts: [['Company', company], ['Plan', plan], ['Price', `${price} a month`], [over ? 'Ended on' : 'Ends on', until]], button: [over ? 'Renew and unlock' : 'Renew the plan', `${site}/#/admin/plan`],
    after: [over ? 'Vallam opens again as soon as the payment arrives.' : 'You can pay for 1, 3, 6 or 12 months. Renewing early loses nothing: the days you have left are added on.'], why: OWNER });
};
export const paid = ({ site, name, company, plan, months, amount, until, id, at }) => page({
  site, subject: `${company}: payment received, ${plan} until ${until}`, peek: `${amount} received. Thank you.`, picture: 'paid', alt: 'A phone saying Payment received, beside stacks of coins', tag: 'Payment received', title: 'Thank you, the payment is in',
  paras: [`Hello ${name},`, `${company} is on the ${plan} plan until ${until}. There is nothing else to do.`], facts: [['Amount', amount], ['Plan', `${plan}, ${months} ${months === 1 ? 'month' : 'months'}`], ['Paid on', at], ['Runs until', until], ['Razorpay payment', id]], button: ['See your plan', `${site}/#/admin/plan`],
  note: 'It won’t renew by itself. We’ll write a week before it ends.', why: OWNER });
/** News about Vallam itself. points: [title, line]. picture: one that shows the news, from public/mail. */
export const update = ({ site, title, intro, points, date, picture = 'app', alt = 'Vallam open on a phone in a shop' }) => page({
  site, subject: `New in Vallam: ${title}`, peek: intro, picture, alt, tag: `What’s new, ${date}`, title, paras: [intro], points, button: ['See it in Vallam', `${site}/app`], note: 'Nothing to install. It is already there the next time you open Vallam.', why: 'You get this because you have a Vallam account. To stop news like this, reply with “stop”. Emails about your account and plan still come.' });
export const invite = ({ site, by, company, role, link }) => page({
  site, subject: `${by} invited you to ${company}`, peek: 'There is a seat for you in the boat.', picture: 'invite', alt: 'A staff badge for a new team member, beside a phone with an invitation to accept', tag: 'Invitation', title: `Join ${company} on Vallam`,
  paras: ['Hello,', `${by} has invited you to work in ${company}’s books.`], facts: [['Company', company], ['Your role', role], ['Invited by', by], ['Works', 'Once, for 7 days']], button: ['Accept the invitation', link], note: 'If you weren’t expecting this, you can ignore it.', why: `You get this because ${by} gave your address to Vallam.` });
/** Asks an owner to let support in. The code opens nothing until they pass it on. */
export const supportCode = ({ site, name, company, code, why, length, at, expires }) => page({
  site, subject: `${company}: Vallam support asks for access`, peek: 'Share the code only if you asked us for help.', picture: 'support', alt: 'A headset beside a phone asking whether to allow support access', tag: 'Support access', title: 'Let Vallam support in?',
  paras: [`Hello ${name},`, `Vallam support asks to open ${company}’s books to help you. If you agree, give them this support session code.`], code, facts: [['Company', company], ['Reason', why], ['Access lasts', `${length}, from when the code is typed in`], ['Asked for', at], ['Code works until', expires]],
  after: ['With this code, support can see, add, change and delete everything in this company, including staff pay, and can delete the company itself. All they change is kept in your History under “Vallam support”, you can end the session at any time from the bar at the top of Vallam, and we email you when it ends.'],
  note: 'Didn’t ask us for help? Don’t share the code, and nothing will be opened. Give it only to the Vallam support person you are already talking to.', why: OWNER });
export const supportOpen = ({ site, name, company, why, at, until }) => page({
  site, subject: `${company}: a support session has started`, peek: `Vallam support is in until ${until}.`, picture: 'support', alt: 'A headset beside a phone asking whether to allow support access', tag: 'Support session', title: 'Support is in your books',
  paras: [`Hello ${name},`, `Your support session code was used, and Vallam support now has full access to ${company}.`], facts: [['Company', company], ['Reason', why], ['Started', at], ['Ends by itself', until]], button: ['Open Vallam', `${site}/app`],
  note: 'Want it to stop now? Open Vallam and press “End support” in the bar at the top. If you didn’t give anybody the code, do that and write to us.', why: OWNER });
/** rows: what support changed. more: how many changes the list leaves out. gone: the company itself was deleted. */
export const supportDone = ({ site, name, company, why, from, to, by, rows, more = 0, gone = false }) => page({
  site, subject: `${company}: the support session has ended`, peek: rows.length ? 'Here is what support changed.' : 'Support changed nothing.', picture: 'supportdone', alt: 'A headset put down beside a phone showing that access is closed', tag: 'Session ended', title: 'Support has left your books',
  paras: [`Hello ${name},`, `Vallam support no longer has access to ${company}. The code can’t be used again.${rows.length ? ' What they changed is listed below.' : ''}`], facts: [['Company', company], ['Reason', why], ['From', from], ['To', to], ['Ended by', by]],
  points: rows.length ? rows.map((r) => [oneLine(r), '']) : null, after: [rows.length ? (more ? `And ${more} more.` : '') : 'They looked, but changed nothing.', gone ? '' : 'You can see every change under Settings, History.'].filter(Boolean), ...(gone ? {} : { button: ['Open Vallam', `${site}/app`] }), note: 'Something here you didn’t expect? Write to us straight away.', why: OWNER });

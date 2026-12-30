// Sends one email over SMTP. open(host, port, secure) gives a connection with write(bytes), read() (the next
// piece, or null at the end), upgrade() (start TLS on it) and close(). Node and Cloudflare each have their own.
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x6000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x6000)); return btoa(s); };
const fold = (s) => s.replace(/.{76}/g, '$&\r\n').replace(/\r\n$/, '');
const plain = (s) => /^[\x20-\x7e]*$/.test(s);
const clean = (s) => String(s).replace(/[\r\n]+/g, ' ');
/** A header value with other letters, cut so that no part splits a letter in two. */
export function word(s) {
  s = clean(s);
  if (plain(s)) return s;
  const out = []; let part = '';
  for (const ch of s) { if (enc.encode(part + ch).length > 45) { out.push(part); part = ''; } part += ch; }
  out.push(part);
  return out.map((p) => `=?UTF-8?B?${b64(enc.encode(p))}?=`).join('\r\n ');
}
const name = (s) => (plain(clean(s)) ? `"${clean(s).replace(/["\\]/g, '')}"` : word(s));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const web = (t) => `<!doctype html><html><body style="margin:0;padding:24px;font:15px/1.6 -apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#17252a"><div style="max-width:560px;border-top:4px solid #0f766e;padding-top:18px">${t.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#0f766e">${u}</a>`).replace(/\n/g, '<br>')}</p>`).join('')}</div></body></html>`;

/** The whole message, headers and files, ready to hand to a mail server. */
export function compose(server, l, now = new Date()) {
  const id = () => [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join(''), domain = server.from.split('@')[1], A = `a${id()}`, B = `b${id()}`, text = (type, s) => `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${fold(b64(enc.encode(s)))}\r\n`;
  const h = [`From: ${name(server.name)} <${server.from}>`, `To: ${l.to.join(', ')}`, ...(l.cc.length ? [`Cc: ${l.cc.join(', ')}`] : []), `Subject: ${word(l.subject)}`, `Date: ${now.toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${id()}@${domain}>`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${A}"`];
  const files = l.files.map((f) => `--${A}\r\nContent-Type: application/pdf; name="${f.name.replace(/[^\w.-]/g, '-')}"\r\nContent-Disposition: attachment; filename="${f.name.replace(/[^\w.-]/g, '-')}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${fold(f.data)}\r\n`).join('');
  return `${h.join('\r\n')}\r\n\r\n--${A}\r\nContent-Type: multipart/alternative; boundary="${B}"\r\n\r\n--${B}\r\n${text('text/plain', l.body.replace(/\r?\n/g, '\r\n'))}--${B}\r\n${text('text/html', l.html || web(l.body))}--${B}--\r\n${files}--${A}--\r\n`;
}
const problem = (message, final) => Object.assign(new Error(message), { final });
const said = (t) => clean(t.replace(/^\d{3}[ -]/gm, '')).trim().slice(0, 200);

export async function sendMail(open, server, password, l, { local = false } = {}) {
  const secure = server.port === 465, c = await open(server.host, server.port, secure);
  let buf = '';
  const answer = async () => { // one reply, which may run over several lines
    for (;;) {
      const m = /^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\r?\n/.exec(buf);
      if (m) { buf = buf.slice(m[0].length); return { code: +m[1], text: m[0] }; }
      if (buf.length > 60000) throw problem('The mail server’s answer made no sense.', true);
      const x = await c.read(); if (!x) throw problem('The mail server closed the connection.', false); buf += dec.decode(x, { stream: true });
    }
  };
  const say = async (line, ok, what) => { if (line !== null) await c.write(enc.encode(line + '\r\n')); const r = await answer(); if (!ok.includes(r.code)) throw problem(`${what}: ${said(r.text) || r.code}`, r.code >= 500); return r; };
  let step = 'connect';
  try {
    await say(null, [220], 'The mail server turned the connection away');
    const me = 'EHLO vallam.local'; let hello = await say(me, [250], 'The mail server didn’t answer the greeting');
    if (!secure) {
      if (/STARTTLS/i.test(hello.text)) { await say('STARTTLS', [220], 'The mail server wouldn’t start a secure connection'); buf = ''; await c.upgrade(); hello = await say(me, [250], 'The mail server didn’t answer the greeting'); } else if (!local) throw problem('The mail server offers no secure connection on this port, so nothing was sent.', true);
    }
    if (server.user) {
      const way = (/^250[ -]AUTH[ =](.*)$/im.exec(hello.text) || [])[1] || '', wrong = 'The mail server didn’t accept the sign-in name and password';
      if (/PLAIN/i.test(way) || !/LOGIN/i.test(way)) await say(`AUTH PLAIN ${b64(enc.encode(`\0${server.user}\0${password}`))}`, [235], wrong);
      else { await say('AUTH LOGIN', [334], wrong); await say(b64(enc.encode(server.user)), [334], wrong); await say(b64(enc.encode(password)), [235], wrong); }
    }
    await say(`MAIL FROM:<${server.from}>`, [250], 'The mail server didn’t accept the sender');
    for (const to of [...new Set([...l.to, ...l.cc, ...l.bcc])]) await say(`RCPT TO:<${to}>`, [250, 251], `The mail server didn’t accept ${to}`);
    await say('DATA', [354], 'The mail server didn’t take the message');
    await c.write(enc.encode(compose(server, l).replace(/^\./gm, '..')));
    step = 'data';
    await say('.', [250], 'The mail server turned the message down');
    step = 'done';
    await c.write(enc.encode('QUIT\r\n')).catch(() => {});
  } catch (e) {
    // Once the whole message is over there with no answer back, sending again could deliver it twice.
    if (step === 'data' && e.final === false) throw problem('The connection broke just after the message was handed over. Check whether it arrived before you send it again.', true);
    throw e;
  } finally { try { await c.close(); } catch { /* already gone */ } }
}

/** Takes letters from a company's outbox and sends them, one after another. */
export async function emptyOutbox({ company, unseal, open, local, most = 25 }) {
  const run = (op, args) => company('run', { user: { system: true, name: 'Vallam' }, op, args });
  let sent = 0;
  for (let i = 0; i < most; i++) {
    const t = await run('mail.take', {});
    if (t.none) break;
    if (t.skipped) continue;
    let r;
    try { await sendMail(open, t.server, t.server.pass ? await unseal(t.server.pass) : '', t.letter, { local }); r = { sent: true }; sent++; } catch (e) { r = { error: /ENOTFOUND|EAI_AGAIN/.test(e.code || '') ? `The mail server ${t.server.host} can’t be found.` : /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH/.test(e.code || '') || /cannot connect|proxy request failed|network connection lost/i.test(e.message || '') ? `The mail server ${t.server.host} doesn’t answer.` : e.message || 'It could not be sent.', final: e.final === true }; }
    await run('mail.result', { id: t.letter.id, ...r });
  }
  return sent;
}

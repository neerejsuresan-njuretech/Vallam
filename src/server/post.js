// The service's own letters: email codes, password links, plans and payments. src/core/letters.js has their words and looks. Off until a mailbox is given.
import { sendMail } from './smtp.js';

/** open: the host's way to connect. Settings: SMTP_USER, SMTP_PASS, and if it isn't Gmail, SMTP_HOST, SMTP_PORT and SMTP_FROM. */
export function poster(open, env) {
  const user = (env.SMTP_USER || '').trim(), pass = (env.SMTP_PASS || '').trim().replace(/^(\S{4}) (\S{4}) (\S{4}) (\S{4})$/, '$1$2$3$4'); // Google shows app passwords with spaces that aren't part of them
  if (!user || !pass) return null;
  const server = { host: env.SMTP_HOST || 'smtp.gmail.com', port: +env.SMTP_PORT || 465, user, from: (env.SMTP_FROM || user).trim(), name: 'Vallam' };
  return (to, subject, body, html) => sendMail(open, server, pass, { to: [to], cc: [], bcc: [], files: [], subject, body, html });
}

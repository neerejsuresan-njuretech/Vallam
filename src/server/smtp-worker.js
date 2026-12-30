// The connection part of sending email, on Cloudflare. Its sockets can't reach private networks.
import { connect } from 'cloudflare:sockets';

export const open = async (hostname, port, secure) => {
  let s = connect({ hostname, port }, { secureTransport: secure ? 'on' : 'starttls' }), r, w;
  const late = (p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error(`The mail server ${hostname} doesn’t answer.`), { code: 'ETIMEDOUT' })), 30e3); })]).finally(() => clearTimeout(t)); };
  const hold = () => { r = s.readable.getReader(); w = s.writable.getWriter(); };
  await late(s.opened); hold();
  return {
    write: (b) => late(w.write(b)),
    read: async () => { const { value, done } = await late(r.read()); return done ? null : value; },
    async upgrade() { r.releaseLock(); w.releaseLock(); s = s.startTls(); hold(); },
    close: () => s.close(),
  };
};

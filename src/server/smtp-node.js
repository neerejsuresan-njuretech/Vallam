// The connection part of sending email, on a computer.
import { connect } from 'node:net';
import { connect as secureConnect } from 'node:tls';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Addresses inside a private network. A company's mail settings must not be a way to reach those. */
export function inside(ip) {
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (isIP(ip) === 4) { const [a, b] = ip.split('.').map(Number); return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19)); }
  const x = ip.toLowerCase(); return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('64:ff9b') || x.startsWith('ff');
}
export const opener = ({ local = false, ca } = {}) => async (host, port, secure) => {
  const { address } = await lookup(host);
  if (inside(address) && !local) throw Object.assign(new Error('That mail server is inside a private network, so Vallam won’t connect to it.'), { final: true });
  const name = isIP(host) ? undefined : host; let sock = secure ? secureConnect({ host: address, port, servername: name, ca }) : connect({ host: address, port });
  let queue = [], wake = null, failed = null, ended = false;
  const poke = () => { wake?.(); wake = null; }, late = Object.assign(new Error(`The mail server ${host} doesn’t answer.`), { code: 'ETIMEDOUT' });
  const listen = (s) => { s.setTimeout(30e3); s.on('data', (d) => { queue.push(new Uint8Array(d)); poke(); }); s.on('error', (e) => { failed ??= e; poke(); }); s.on('close', () => { ended = true; poke(); }); s.on('timeout', () => { failed ??= late; s.destroy(); poke(); }); };
  const ready = (s, event) => new Promise((ok, no) => { s.once(event, ok); s.once('error', no); s.setTimeout(30e3, () => { s.destroy(); no(late); }); });
  await ready(sock, secure ? 'secureConnect' : 'connect'); listen(sock);
  return {
    write: (b) => new Promise((ok, no) => sock.write(b, (e) => (e ? no(e) : ok()))),
    async read() { for (;;) { if (queue.length) return queue.shift(); if (failed) throw failed; if (ended) return null; await new Promise((ok) => { wake = ok; }); } },
    async upgrade() { sock.removeAllListeners(); queue = []; sock = secureConnect({ socket: sock, servername: name, ca }); await ready(sock, 'secureConnect'); listen(sock); },
    close() { sock.destroy(); },
  };
};

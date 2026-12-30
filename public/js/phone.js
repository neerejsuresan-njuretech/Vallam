// What the Android app adds when these screens run inside it: saving and sharing files, printing, the Back
// button and the colour of the bars at the top and bottom of the phone. The other half is in android/.
import { host, stepBack } from './ui.js';

export const phone = globalThis.VallamApp || null;
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x6000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x6000)); return btoa(s); };
if (phone) {
  host.save = async (name, type, data) => phone.save(name.replace(/[/\\]/g, '-'), type, b64(typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)));
  host.print = () => phone.print(document.title);
  globalThis.vallamBack = stepBack;
}
/** Matches the phone's bars to the light or dark colours. */
export function bars(dark) {
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.content = dark ? '#0f2529' : '#ffffff'; });
  phone?.bars(dark);
}

// Puts the sample company at public/try, where it runs inside the visitor's own browser: node tools/site.mjs [folder with sql.js's dist files]
// Run it after every change to src/core or trial/. npm test says when it was forgotten.
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(root, 'public/try'), sql = process.argv[2];
export const start = () => readFileSync(join(root, 'trial/start.js'), 'utf8').replaceAll('../src/core/', './core/').replaceAll('../public/js/', '../js/');
/** The rules of Vallam, pointed at the site's own copies of what they share with the screens. */
export const core = () => Object.fromEntries(readdirSync(join(root, 'src/core')).filter((f) => !['cloud.js', 'directory.js'].includes(f)).map((f) => [f, readFileSync(join(root, 'src/core', f), 'utf8').replaceAll("'../../public/", "'../../")]));
export const page = () => readFileSync(join(root, 'trial/index.html'), 'utf8').replace(/<meta name="claude:search"[^>]*>\n/, '<meta name="description" content="Try Vallam with a made-up shop. No account needed.">\n<link rel="icon" href="/icon.svg" type="image/svg+xml">\n').replace('<html lang="en">', '<html lang="en" data-join="/app#/signup">').replace('public/app.css', '/app.css').replace('trial/sql.js', '/try/sql.js').replace('trial/start.js', '/try/start.js').replace('<title>Vallam trial</title>', '<title>Try Vallam</title>');
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(out, { recursive: true }); rmSync(join(out, 'core'), { recursive: true, force: true });
  mkdirSync(join(out, 'core')); for (const [f, text] of Object.entries(core())) writeFileSync(join(out, 'core', f), text);
  writeFileSync(join(out, 'start.js'), start()); writeFileSync(join(out, 'index.html'), page());
  if (sql) cpSync(join(sql, 'sql-wasm-inline.js'), join(out, 'sql.js'));
  if (!existsSync(join(out, 'sql.js'))) throw new Error('Give the folder with sql.js’s dist files once: npm pack sql.js');
}

// Puts the trial copy together in dist/trial: node tools/trial.mjs <folder that holds sql.js's dist files>
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = join(root, 'dist/trial'), sql = process.argv[2] || join(root, 'node_modules/sql.js/dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'trial'), { recursive: true }); mkdirSync(join(out, 'src'), { recursive: true }); mkdirSync(join(out, 'public'), { recursive: true });
cpSync(join(root, 'trial/index.html'), join(out, 'index.html')); cpSync(join(root, 'trial/start.js'), join(out, 'trial/start.js'));
cpSync(join(sql, 'sql-wasm-inline.js'), join(out, 'trial/sql.js')); cpSync(join(sql, 'sql-asm-memory-growth.js'), join(out, 'trial/sql-slow.js'));
cpSync(join(root, 'src/core'), join(out, 'src/core'), { recursive: true });
for (const d of ['js', 'vendor']) cpSync(join(root, 'public', d), join(out, 'public', d), { recursive: true });
// The fonts go inside the stylesheet, because a page inside Claude may only load them that way.
writeFileSync(join(out, 'public/app.css'), readFileSync(join(root, 'public/app.css'), 'utf8').replace(/url\(fonts\/([\w-]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${readFileSync(join(root, 'public/fonts', f)).toString('base64')})`));
for (const f of ['OFL-Inter.txt', 'OFL-Anek.txt']) cpSync(join(root, 'public/fonts', f), join(out, 'public/vendor', f));
// The licence texts travel in public/vendor.
console.log(readdirSync(out, { recursive: true }).length, 'files in', out);

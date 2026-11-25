// Prints Gargantua's action log in readable form.
//   npm run logs                 last 80 lines of the newest log
//   npm run logs -- 300          last 300 lines
//   npm run logs -- errors       only warnings and errors
//   npm run logs -- import       only lines containing "import"
//   npm run logs -- path         just print the log folder
// Uses GARGANTUA_USER_DATA when set (dev test data), else %APPDATA%\Gargantua.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const base = process.env.GARGANTUA_USER_DATA || path.join(process.env.APPDATA ?? '', 'Gargantua');
const dir = path.join(base, 'logs');
const args = process.argv.slice(2);

if (args.includes('path')) {
  console.log(dir);
  process.exit(0);
}
if (!existsSync(dir)) {
  console.log(`No logs yet in ${dir}. Start Gargantua once.`);
  process.exit(0);
}
const files = readdirSync(dir).filter((f) => /^gargantua-\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort();
if (!files.length) {
  console.log(`No log files in ${dir}.`);
  process.exit(0);
}
const file = path.join(dir, files.at(-1));
const count = Number(args.find((a) => /^\d+$/.test(a))) || 80;
const errorsOnly = args.includes('errors');
const term = args.find((a) => !/^\d+$/.test(a) && a !== 'errors')?.toLowerCase();

const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
const picked = lines.filter((l) => (!errorsOnly || /"level":"(warn|error)"/.test(l)) && (!term || l.toLowerCase().includes(term)));

console.log(`${file}  (${picked.length} of ${lines.length} lines match, showing last ${Math.min(count, picked.length)})\n`);
for (const l of picked.slice(-count)) {
  try {
    const j = JSON.parse(l);
    const mark = j.level === 'error' ? 'ERR ' : j.level === 'warn' ? 'WARN' : '    ';
    console.log(`${j.t.slice(11, 19)} ${mark} [${j.area}] ${j.msg}${j.data ? `  ${JSON.stringify(j.data)}` : ''}`);
  } catch {
    console.log(l);
  }
}

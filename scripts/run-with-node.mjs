import { existsSync, readdirSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.platform === 'win32' ? 'node.exe' : 'node';
const override = process.env.STAIRWAY_NODE;
const candidates = override ? [override] : [process.execPath,
  ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).map(path => join(path.replace(/^"|"$/g, ''), executable)),
  join(homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'bin', executable),
];
let selected;
for (const candidate of new Set(candidates)) {
  if (!existsSync(candidate)) continue;
  const probe = spawnSync(candidate, ['--input-type=module', '-e', 'import { DatabaseSync } from "node:sqlite"; const db = new DatabaseSync(":memory:"); db.close(); console.log(process.version);'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  const version = probe.stdout?.trim();
  const parts = /^v(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  if (probe.status === 0 && parts && (Number(parts[1]) > 22 || (Number(parts[1]) === 22 && Number(parts[2]) >= 13))) { selected = { path: candidate, version }; break; }
}
if (!selected) {
  console.error('Stairway needs Node 22.13+ with SQLite support. Install Node 24 LTS, reopen your terminal, and rerun this command. You can also set STAIRWAY_NODE to a compatible node executable. Cached candles are unchanged.');
  process.exit(1);
}
const [command, ...args] = process.argv.slice(2);
let target;
if (['dev', 'build', 'start'].includes(command)) target = [join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), command, ...args];
else if (command === 'local') target = [join(root, 'scripts', 'local-supervisor.mjs'), ...args];
else if (command === 'lint') target = [join(root, 'node_modules', 'eslint', 'bin', 'eslint.js'), ...args];
else if (['db:backup','db:check','db:schema','db:migrate'].includes(command)) target = [join(root, 'scripts', 'storage.mjs'), command.slice(3), ...args];
else if (command === 'test:postgres') target = ['--test', join(root, 'tests', 'postgres-runtime.integration.mjs'), ...args];
else if (command === 'test') target = ['--test', ...readdirSync(join(root, 'tests')).filter(name => name.endsWith('.test.mjs')).map(name => join(root, 'tests', name)), ...args];
else { console.error('Expected dev, build, start, local, lint or test.'); process.exit(1); }
console.log(`Stairway: using Node ${selected.version}`);
const child = spawn(selected.path, target, { cwd: root, stdio: 'inherit', windowsHide: true, env: { ...process.env, PATH: `${dirname(selected.path)}${delimiter}${process.env.PATH ?? ''}` } });
child.on('error', () => { console.error('Unable to launch Stairway using the selected Node runtime.'); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { if (!child.killed) child.kill(signal); });

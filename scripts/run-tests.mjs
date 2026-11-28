import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const units = readdirSync(new URL('../tests/', import.meta.url)).filter(name => name.endsWith('.test.mjs') && name !== 'e2e.test.mjs').sort().map(name => `tests/${name}`);
if (!units.length) throw new Error('No unit tests discovered');
for (const args of [['--test', ...units], ['tests/e2e.test.mjs']]) {
  const result = spawnSync(process.execPath, args, {cwd: new URL('../', import.meta.url), stdio: 'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

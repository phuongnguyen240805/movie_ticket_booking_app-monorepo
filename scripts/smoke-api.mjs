import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const child = spawn(process.execPath, ['--import', './scripts/demo-env.mjs', 'src/index.js'], {
  cwd: fileURLToPath(new URL('../apps/api/', import.meta.url)),
  env: { ...process.env, NODE_ENV: 'test', PORT: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const closed = once(child, 'close');

try {
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('API startup timed out')), 20_000);
    let output = '';
    const clear = () => clearTimeout(timer);
    child.once('error', error => { clear(); reject(error); });
    child.once('exit', code => { clear(); reject(new Error(`API exited before ready (${code})`)); });
    child.stdout.on('data', chunk => {
      output += chunk.toString();
      const match = output.match(/API listening on port (\d+); data source: demo/);
      if (match) { clear(); resolve(Number(match[1])); }
    });
    child.stderr.on('data', () => {});
  });
  const origin = `http://127.0.0.1:${port}`;
  const health = await (await fetch(`${origin}/api/health`)).json();
  const legacy = await (await fetch(`${origin}/api/show/all`)).json();
  const snapshot = await (await fetch(`${origin}/api/v2/catalog/snapshot`)).json();
  assert.equal(health.source, 'demo');
  assert.equal(legacy.success, true);
  assert.deepEqual(snapshot.movies, legacy.shows);
  assert.equal((await fetch(`${origin}/api/booking/create`, { method: 'POST' })).status, 503);
  console.log(`API entrypoint smoke passed: health, V1/V2 parity (${snapshot.movies.length} fixture movies), writes disabled.`);
} finally {
  child.kill();
  await closed;
}

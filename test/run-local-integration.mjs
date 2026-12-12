import 'dotenv/config';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const database = new URL(process.env.DATABASE_URL || '');
const direct = new URL(process.env.DIRECT_URL || '');
if (process.env.NODE_ENV !== 'development' || [database, direct].some(url => url.hostname !== '127.0.0.1' || url.pathname !== '/otavio_dev')) {
  throw new Error('Integration requires development and loopback database otavio_dev.');
}
const output = process.env.LOCAL_TEST_OUTPUT_DIR || join(tmpdir(), 'otavio-integration');
await mkdir(output, { recursive: true });
const port = await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const assignedPort = probe.address().port;
    probe.close(error => error ? reject(error) : resolve(assignedPort));
  });
});
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, PORT: String(port), JWT_SECRET: randomBytes(48).toString('hex'),
  STORAGE_DRIVER: 'local', LOCAL_UPLOAD_DIR: join(output, 'uploads'), LOCAL_UPLOAD_URL: `${base}/local-files`,
  LOCAL_TEST_API_URL: base, LOCAL_TEST_OUTPUT_DIR: output,
  LOCAL_ACCOUNTS_FILE: process.env.LOCAL_ACCOUNTS_FILE || join(output, 'accounts.json') };
async function run(script) {
  const status = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { env, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => signal ? reject(new Error(`${script}: ${signal}`)) : resolve(code));
  });
  if (status !== 0) throw new Error(`${script} failed with exit code ${status}`);
}
await run('scripts/seed-local.mjs');
const log = await open(join(output, 'integration-api.log'), 'a');
const api = spawn(process.execPath, ['dist/src/main.js'], { env, stdio: ['ignore', log.fd, log.fd], windowsHide: true });
let exit, startError;
api.once('exit', (code, signal) => { exit = { code, signal }; });
api.once('error', error => { startError = error; });
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (startError) throw startError;
    if (exit) throw new Error(`Integration API exited: ${JSON.stringify(exit)}. See integration-api.log.`);
    try { ready = (await fetch(`${base}/curso/all`, { signal: AbortSignal.timeout(2000) })).ok; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!ready) throw new Error('Integration API did not start. See integration-api.log.');
  await run('test/local-flow-check.mjs');
  await run('test/proposal-question-bank-check.mjs');
  await run('test/question-bank-audit-check.mjs');
  await run('test/local-migration-guards-check.mjs');
  await run('test/local-upload-recovery-check.mjs');
} finally {
  if (!exit && api.pid) {
    const stopped = new Promise(resolve => api.once('exit', resolve));
    api.kill();
    const timer = setTimeout(() => api.kill('SIGKILL'), 5000);
    timer.unref();
    await stopped;
    clearTimeout(timer);
  }
  await log.close();
}
console.log(`Integration completed. Reports: ${output}`);

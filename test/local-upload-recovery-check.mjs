import 'dotenv/config';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL || '');
if (process.env.NODE_ENV !== 'development' || url.hostname !== '127.0.0.1' || url.pathname !== '/otavio_dev') throw new Error('Local database only');
const output = process.env.LOCAL_TEST_OUTPUT_DIR || join(tmpdir(), 'otavio-integration');
await mkdir(output, { recursive: true });
const fixture = JSON.parse(await readFile(join(output, 'local-flow.json'), 'utf8'));
const accounts = JSON.parse(await readFile(process.env.LOCAL_ACCOUNTS_FILE || join(output, 'accounts.json'), 'utf8'));
const admin = accounts.find(a => a.profile === 'admin');
const blocker = join(output, 'upload-blocker.txt');
await writeFile(blocker, 'Intentional failure fixture.');
// Test the S3 error translation without credentials or a network request.
const { uploadFile } = await import('../dist/src/config/file-storage.js');
const { s3 } = await import('../dist/src/config/aws.js');
const originalSend = s3.send;
const storageVariables = ['STORAGE_DRIVER', 'AWS_BUCKET_NAME', 'AWS_REGION'];
const previous = Object.fromEntries(storageVariables.map(key => [key, process.env[key]]));
try {
  process.env.STORAGE_DRIVER = 's3'; process.env.AWS_BUCKET_NAME = 'test-only'; process.env.AWS_REGION = 'test-only';
  s3.send = async () => { throw new Error('Synthetic storage outage; no network'); };
  await assert.rejects(uploadFile('test/file.pdf', { buffer: Buffer.from('test'), mimetype: 'application/pdf' }), error => error.getStatus() === 503 && error.message.includes('arquivo'));
} finally {
  s3.send = originalSend;
  for (const key of storageVariables) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
}
const port = await new Promise((resolve, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const assigned = server.address().port; server.close(error => error ? reject(error) : resolve(assigned)); });
});
const base = `http://127.0.0.1:${port}`;
const db = new pg.Client({ connectionString: url.href });
await db.connect();
const title = `Upload recovery ${Date.now()}`;
const bytes = Buffer.from('Local upload recovery fixture');
const evidence = [];
async function runApi(directory, expected) {
  const log = await open(join(output, 'upload-recovery-api.log'), 'a');
  const api = spawn(process.execPath, ['dist/src/main.js'], { windowsHide: true,
    env: { ...process.env, PORT: String(port), STORAGE_DRIVER: 'local', LOCAL_UPLOAD_DIR: directory, LOCAL_UPLOAD_URL: `${base}/local-files` },
    stdio: ['ignore', log.fd, log.fd] });
  let exited = false; api.once('exit', () => { exited = true; });
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (exited) throw new Error('Upload test API exited. See upload-recovery-api.log');
      try { ready = (await fetch(`${base}/curso/all`, { signal: AbortSignal.timeout(1000) })).ok; } catch {}
      if (ready) break; await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(ready);
    const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usu_email: admin.email, usu_senha: admin.password }) });
    assert.equal(login.status, 201); const token = (await login.json()).access_token;
    const form = new FormData();
    for (const [key, value] of Object.entries({ mat_titulo: title, mat_ordem: '9', mod_id: String(fixture.moduleId), tim_id: '2' })) form.set(key, value);
    form.set('file', new Blob([bytes], { type: 'application/pdf' }), 'recovery.pdf');
    const response = await fetch(`${base}/material/register`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const body = await response.json(); assert.equal(response.status, expected, JSON.stringify(body));
    const count = Number((await db.query('SELECT count(*) FROM mat_material WHERE mat_titulo=$1', [title])).rows[0].count);
    assert.equal(count, expected === 201 ? 1 : 0);
    if (expected === 201) {
      const stored = await fetch(body.mat_url); assert.equal(stored.status, 200);
      assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes);
    } else if (expected === 503) {
      assert.match(body.message, /arquivo/); assert(!body.message.includes('EEXIST'));
    }
    evidence.push({ status: response.status, records: count, message: expected === 201 ? 'Stored bytes verified' : body.message });
  } finally {
    if (!exited && api.pid) { const stopped = new Promise(resolve => api.once('exit', resolve)); api.kill(); await stopped; }
    await log.close();
  }
}
try {
  await runApi(blocker, 503);
  await runApi(join(output, 'upload-recovery-files'), 201);
} finally { await db.end(); }
await writeFile(join(output, 'upload-recovery.json'), JSON.stringify(evidence, null, 2));
console.log('Upload failure: no record created; retry: one record and matching stored bytes. OK');

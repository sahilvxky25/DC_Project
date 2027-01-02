import test from 'node:test';
import assert from 'node:assert/strict';

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (iat = 2000) => `h.${b64({ iat })}.s`;

function setup({ user = {}, kv = null } = {}) {
  const counters = kv?.store || new Map();
  const calls = { xai: 0, kv: 0 };
  process.env.XAI_API_KEY = 'x';
  process.env.FIREBASE_WEB_API_KEY = 'f';
  if (kv) { process.env.KV_REST_API_URL = 'https://kv.example'; process.env.KV_REST_API_TOKEN = 't'; }
  else { delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN; delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.UPSTASH_REDIS_REST_TOKEN; }
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    if (url.includes('identitytoolkit')) {
      const body = JSON.parse(opts.body);
      const uid = body.idToken.startsWith('h.') ? (JSON.parse(Buffer.from(body.idToken.split('.')[1], 'base64url')).uid || 'u1') : 'u1';
      return Response.json({ users: [{ localId: uid, emailVerified: true, ...user }] });
    }
    if (url.startsWith('https://kv.example')) {
      calls.kv++;
      if (kv?.down) return new Response('no', { status: 500 });
      const cmds = JSON.parse(opts.body);
      const key = cmds[0][1];
      counters.set(key, (counters.get(key) || 0) + 1);
      return Response.json([{ result: counters.get(key) }, { result: 1 }]);
    }
    if (url.includes('api.x.ai')) { calls.xai++; return Response.json({ output_text: 'hi' }); }
    throw new Error('unexpected fetch ' + url);
  };
  return { calls, counters };
}
const load = async tag => (await import(`../api/chat.js?${tag}`)).default;
const req = (uid = 'u1', iat = 2000) => new Request('https://x/api/chat', {
  method: 'POST',
  headers: { authorization: 'Bearer ' + `h.${b64({ iat, uid })}.s`, 'content-type': 'application/json' },
  body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
});
const status = async (h, r) => (await h(r)).status;

test('per-instance fallback blocks the 13th request and isolates users', async () => {
  setup();
  const h = await load('local1');
  for (let i = 0; i < 12; i++) assert.equal(await status(h, req('a')), 200);
  assert.equal(await status(h, req('a')), 429);
  assert.equal(await status(h, req('b')), 200);
});

test('local counters reset after the window', async () => {
  setup();
  const h = await load('local2');
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    for (let i = 0; i < 12; i++) await h(req('c'));
    assert.equal(await status(h, req('c')), 429);
    now += 61_000;
    assert.equal(await status(h, req('c')), 200);
  } finally { Date.now = realNow; }
});

test('a shared store enforces one limit across separate instances', async () => {
  const kv = { store: new Map() };
  setup({ kv });
  const instanceA = await load('sharedA');
  const instanceB = await load('sharedB'); // separate module instance = separate in-memory state
  for (let i = 0; i < 6; i++) assert.equal(await status(instanceA, req('d')), 200);
  for (let i = 0; i < 6; i++) assert.equal(await status(instanceB, req('d')), 200);
  assert.equal(await status(instanceA, req('d')), 429);
  assert.equal(await status(instanceB, req('d')), 429);
});

test('if the shared store is down the request still goes through the local limiter', async () => {
  const kv = { store: new Map(), down: true };
  setup({ kv });
  const h = await load('down1');
  const realErr = console.error; console.error = () => {};
  try {
    for (let i = 0; i < 12; i++) assert.equal(await status(h, req('e')), 200);
    assert.equal(await status(h, req('e')), 429);
  } finally { console.error = realErr; }
});

test('disabled accounts are rejected', async () => {
  const { calls } = setup({ user: { disabled: true } });
  const h = await load('disabled1');
  assert.equal(await status(h, req('f')), 401);
  assert.equal(calls.xai, 0);
});

test('tokens issued before the refresh tokens were revoked are rejected', async () => {
  setup({ user: { validSince: '3000' } });
  const h = await load('revoked1');
  assert.equal(await status(h, req('g', 2000)), 401); // issued before revocation
  assert.equal(await status(h, req('g', 4000)), 200); // issued after
});

test('a non-JSON upstream error is reported as an AI service error, not a crash', async () => {
  setup();
  const base = globalThis.fetch;
  globalThis.fetch = async (url, o) => String(url).includes('api.x.ai') ? new Response('<html>bad gateway</html>', { status: 502 }) : base(url, o);
  const h = await load('html1');
  const realErr = console.error; console.error = () => {};
  try {
    const r = await h(req('h'));
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /AI service could not complete/);
  } finally { console.error = realErr; }
});

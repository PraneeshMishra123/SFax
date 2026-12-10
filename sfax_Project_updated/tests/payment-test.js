// Run: node tests/payment-test.js   (starts its own servers; nothing external is touched)
// Checks the payment step: a message is only accepted after a payment, each payment pays for one message, UPI references are unique, the admin can review them.
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '..'), sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, x) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + (x || ''))); };
const call = async (base, method, p, body, token) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
function start(port, env) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sfaxe-')); const p = spawn('node', ['server.js'], { cwd: root, env: { ...process.env, PORT: port, DATA_FILE: path.join(dir, 'd.json'), UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '', SESSION_SECRET: 's'.repeat(32), ...env }, stdio: 'ignore' }); return { p, base: 'http://localhost:' + port }; }
(async () => {
  // ---------- server-level checks ----------
  const S = start(4931, { UPI_ID: 'sfax@okhdfcbank', UPI_NAME: 'SFAX', PRICE_INR: '25', PAYMENT_TEST: '1' });
  const N = start(4932, {});   // payments not configured
  await sleep(1800);
  const B = S.base;
  const info = await call(B, 'GET', '/api/site-info'); ok('site-info advertises payment (₹25, UPI, test)', info.j.pay && info.j.pay.amount === 25 && info.j.pay.upi && info.j.pay.test && !info.j.pay.rzp, JSON.stringify(info.j.pay));
  ok('site-info has no payment when not configured', (await call(N.base, 'GET', '/api/site-info')).j.pay === null);
  await call(B, 'POST', '/api/po/register', { code: '500016', password: 'po-password-1' });
  const su = await call(B, 'POST', '/api/sender/register', { name: 'Asha', email: 'asha@example.com', password: 'sender-pass-1' }); const tok = su.j.token; ok('sender signs up', !!tok, JSON.stringify(su));
  const key = await call(B, 'GET', '/api/po/key/500016', null, tok); ok('relay key available for waiting post office', !!key.j.relayKey || !!key.j.publicKey, JSON.stringify(key.j));
  // build a real encrypted payload in node using the relay key
  const FAKE = { iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0g=', rk: { epk: 'QUJDREVGR0g=', iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0hJSktMTU5PUA==' } };
  let r = await call(B, 'POST', '/api/messages', { to: 'Amma', code: '500016', rid: 'r1', enc: FAKE }, tok); ok('sending WITHOUT payment is refused (402)', r.s === 402, r.s + JSON.stringify(r.j));
  r = await call(B, 'POST', '/api/messages', { to: 'Amma', code: '500016', rid: 'r1', enc: FAKE, payId: 'nope' }, tok); ok('sending with a made-up payment id is refused', r.s === 402);
  const st = await call(B, 'POST', '/api/pay/start', {}, tok); ok('pay/start returns id, amount and a UPI link', st.s === 200 && st.j.amount === 25 && /^upi:\/\/pay\?pa=sfax%40okhdfcbank&pn=SFAX&am=25\.00&cu=INR&tn=SFAX%20SF/.test(st.j.upiUrl), JSON.stringify(st.j));
  r = await call(B, 'POST', '/api/messages', { to: 'Amma', code: '500016', rid: 'r1', enc: FAKE, payId: st.j.payId }, tok); ok('created-but-unpaid payment does not unlock sending', r.s === 402);
  r = await call(B, 'POST', '/api/pay/confirm', { payId: st.j.payId, method: 'upi', utr: '12345' }, tok); ok('UTR must be 12 digits', r.s === 400);
  const su2 = await call(B, 'POST', '/api/sender/register', { name: 'Ravi', email: 'ravi@example.com', password: 'sender-pass-2' }); const tok2 = su2.j.token;
  r = await call(B, 'POST', '/api/pay/confirm', { payId: st.j.payId, method: 'upi', utr: '412345678901' }, tok2); ok("another sender cannot confirm someone else's payment", r.s === 404);
  r = await call(B, 'POST', '/api/pay/confirm', { payId: st.j.payId, method: 'upi', utr: '412345678901' }, tok); ok('valid UTR is accepted as claimed', r.s === 200 && r.j.status === 'claimed', JSON.stringify(r.j));
  const st2 = await call(B, 'POST', '/api/pay/start', {}, tok); r = await call(B, 'POST', '/api/pay/confirm', { payId: st2.j.payId, method: 'upi', utr: '412345678901' }, tok); ok('same UTR cannot be reused', r.s === 409);
  r = await call(B, 'POST', '/api/pay/confirm', { payId: st2.j.payId, method: 'razorpay', razorpay_payment_id: 'pay_x', razorpay_signature: 'bad' }, tok); ok('razorpay method refused when gateway is off', r.s === 400);
  r = await call(B, 'POST', '/api/messages', { to: 'Amma', code: '500016', rid: 'r1', enc: FAKE, payId: st.j.payId }, tok); ok('paid (claimed) payment lets the message through', r.s === 200 && r.j.id, JSON.stringify(r.j));
  r = await call(B, 'POST', '/api/messages', { to: 'Amma', code: '500016', rid: 'r2', enc: FAKE, payId: st.j.payId }, tok); ok('the same payment cannot pay for a second message (409)', r.s === 409);
  r = await call(B, 'POST', '/api/messages', { to: 'Amma', code: '500016', rid: 'r1', enc: FAKE }, tok); ok('retrying the same request id is still accepted once (duplicate, no second charge)', r.s === 200 && r.j.duplicate);
  r = await call(B, 'POST', '/api/pay/confirm', { payId: st2.j.payId, method: 'test' }, tok); ok('test payment works in test mode', r.s === 200 && r.j.status === 'paid');
  // admin: needs ADMIN_TOKEN, skip login; use x-admin-token on a server with it
  const A = start(4933, { UPI_ID: 'sfax@okhdfcbank', ADMIN_TOKEN: 'adm-token-123456' }); await sleep(1500);
  const a1 = await call(A.base, 'POST', '/api/sender/register', { name: 'Asha', email: 'a2@example.com', password: 'sender-pass-1' }); await call(A.base, 'POST', '/api/po/register', { code: '500016', password: 'po-password-1' });
  const s3 = await call(A.base, 'POST', '/api/pay/start', {}, a1.j.token); await call(A.base, 'POST', '/api/pay/confirm', { payId: s3.j.payId, method: 'upi', utr: '999999999999' }, a1.j.token);
  const hdr = async (m, p, b) => { const x = await fetch(A.base + p, { method: m, headers: { 'Content-Type': 'application/json', 'x-admin-token': 'adm-token-123456' }, body: b ? JSON.stringify(b) : undefined }); return { s: x.status, j: await x.json().catch(() => ({})) }; };
  const L = await hdr('GET', '/api/admin/payments'); ok('admin sees the claimed UPI payment with its UTR', L.s === 200 && L.j.rows.length === 1 && L.j.rows[0].status === 'claimed' && L.j.rows[0].txn === '999999999999', JSON.stringify(L.j));
  const V = await hdr('POST', '/api/admin/payment-review', { id: s3.j.payId, ok: true }); const L2 = await hdr('GET', '/api/admin/payments'); ok('admin can mark it received', V.s === 200 && L2.j.rows[0].status === 'paid');
  const stt = await hdr('GET', '/api/admin/stats'); ok('admin stats show payment mode', stt.j.config && stt.j.config.pay === 'upi', JSON.stringify(stt.j.config && stt.j.config.pay));
  // no payments configured: old behaviour unchanged
  await call(N.base, 'POST', '/api/po/register', { code: '500016', password: 'po-password-1' }); const nt = (await call(N.base, 'POST', '/api/sender/register', { name: 'Asha', email: 'n@example.com', password: 'sender-pass-1' })).j.token;
  r = await call(N.base, 'POST', '/api/messages', { to: 'Amma', code: '500016', rid: 'z1', enc: FAKE }, nt); ok('with payments off, sending works as before', r.s === 200);
  r = await call(N.base, 'POST', '/api/pay/start', {}, nt); ok('with payments off, pay/start is refused', r.s === 400);
  const csp = (await fetch(B + '/')).headers.get('content-security-policy'); ok('CSP has no razorpay hosts when gateway is off', !/razorpay/.test(csp));
  const R = start(4934, { RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'sec' }); await sleep(1500);
  const csp2 = (await fetch(R.base + '/')).headers.get('content-security-policy'); ok('CSP allows only razorpay hosts when gateway is on', /script-src 'self' 'unsafe-inline' https:\/\/checkout\.razorpay\.com/.test(csp2) && /frame-src https:\/\/api\.razorpay\.com/.test(csp2), csp2);
  // razorpay signature verification (order creation needs the internet, so inject an order straight into the data file path is not possible: check the failure path)
  const rt = (await call(R.base, 'POST', '/api/sender/register', { name: 'Asha', email: 'r@example.com', password: 'sender-pass-1' })).j.token; const rs = await call(R.base, 'POST', '/api/pay/start', {}, rt); ok('gateway unreachable gives a clear 502 (no network here)', rs.s === 502, rs.s + JSON.stringify(rs.j));

  [S, N, A, R].forEach(x => x.p.kill());
  console.log(fails ? '\n' + fails + ' FAILED' : '\nAll checks passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });

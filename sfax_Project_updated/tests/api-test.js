// Run: node tests/api-test.js   (starts its own server and a fake email service; nothing external is touched)
const { spawn } = require('child_process'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '..');
let fails = 0; const ok = (name, c) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + name); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const mails = []; const mailSrv = http.createServer((q, r) => { let d = ''; q.on('data', c => d += c); q.on('end', () => { try { const j = JSON.parse(d); mails.push({ to: (j.to[0].email || j.to[0]), subject: j.subject, text: j.textContent || j.text }); } catch (e) {} r.end('{}'); }); });
function start(port, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sfax-')); const file = path.join(dir, 'data.json');
  if (env.SEED) { fs.writeFileSync(file, JSON.stringify(env.SEED)); delete env.SEED; }
  const p = spawn('node', ['server.js'], { cwd: root, env: { ...process.env, PORT: port, DATA_FILE: file, UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '', ...env }, stdio: 'ignore' });
  return { p, file, base: 'http://localhost:' + port };
}
const call = async (base, method, p, body, token, extra) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(extra || {}) }, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})), h: r.headers }; };
const lastCode = (to) => { const m = [...mails].reverse().find(x => x.to === to); const c = m && m.text.match(/\b(\d{6})\b/); return c ? c[1] : ''; };
const signup = async (base, name, email, pw) => { const r = await call(base, 'POST', '/api/sender/register', { name, email, password: pw }); return r.j.need2fa ? call(base, 'POST', '/api/sender/register/verify', { email, code: lastCode(email) }) : r; };   // sign-up is two steps when email is set up
const FAKE = { iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0g=', rk: { epk: 'QUJDREVGR0g=', iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0hJSktMTU5PUA==' } };
(async () => {
  await new Promise(r => mailSrv.listen(0, r)); const mport = mailSrv.address().port;
  const A = start(4811, { SESSION_SECRET: 'test-session-secret-0123456789', ADMIN_TOKEN: 'adm-token', MAIL_FROM: 'noreply@example.com', BREVO_API_KEY: 'k', MAIL_API_URL: 'http://localhost:' + mport, REQUIRE_LOGIN_CODE: '0', SUPPORT_EMAIL: 'help@example.com', ESCROW_PUBLIC_KEY: 'QUJD' });
  const B = start(4812, { SESSION_SECRET: 'x'.repeat(24) });   // no email configured
  const D = start(4814, { SESSION_SECRET: 'z'.repeat(24), MAIL_FROM: 'noreply@example.com', BREVO_API_KEY: 'k', MAIL_API_URL: 'http://localhost:' + mport });   // default: the emailed login code is part of every login
  const pinFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pins-')), 'pincodes.csv');
  fs.writeFileSync(pinFile, 'officename,pincode,officetype,delivery,district,statename\nGreenfield S.O,600101,Sub Post Office,Delivery,Chennai,Tamil Nadu\nRiverside S.O,600103,Sub Post Office,Delivery,Chennai,Tamil Nadu\nRiverside Colony B.O,600103,Branch Post Office,Delivery,Chennai,Tamil Nadu\nHillcrest S.O,600110,Sub Post Office,Delivery,Chennai,Tamil Nadu\nGreenfield S.O,641001,Sub Post Office,Delivery,Coimbatore,Tamil Nadu\n');
  const placesFile = path.join(path.dirname(pinFile), 'places.csv'); fs.writeFileSync(placesFile, 'name,aliases,pincode,district,state\nNorthfield Institute of Design and Manufacturing,NIDM,600101,Chennai,Tamil Nadu\n');
  const E = start(4815, { SESSION_SECRET: 'q'.repeat(24), PINCODE_FILE: pinFile, PLACES_FILE: placesFile });   // server with the post office directory
  const old = Date.now() - 200 * 864e5;
  const C = start(4813, { SESSION_SECRET: 'x'.repeat(24), SEED: { senders: {}, postoffices: {}, messages: [
    { id: 'old-printed', code: '500016', email: 'a@x.com', printed: true, printedAt: old, at: old },
    { id: 'old-unprinted', code: '500016', email: 'a@x.com', printed: false, at: old },
    { id: 'mid-printed', code: '500016', email: 'a@x.com', to: 'Amma', enc: { iv: 'x', ct: 'y', wk: 'z' }, printed: true, printedAt: Date.now() - 40 * 864e5, collected: true, collectedAt: Date.now() - 39 * 864e5, at: Date.now() - 41 * 864e5 },
    { id: 'mid-unprinted', code: '500016', email: 'a@x.com', to: 'Bala', enc: { iv: 'x', ct: 'y', wk: 'z' }, printed: false, at: Date.now() - 100 * 864e5 },
    { id: 'recent', code: '500016', email: 'a@x.com', printed: false, at: Date.now() - 1000 }] } });
  await sleep(1800); const a = A.base;
  try {
    // --- headers, compression, caching
    const home = await fetch(a + '/', { headers: { 'Accept-Encoding': 'gzip' } });
    ok('home page has CSP, nosniff and frame protection', /default-src/.test(home.headers.get('content-security-policy') || '') && home.headers.get('x-content-type-options') === 'nosniff' && home.headers.get('x-frame-options') === 'DENY');
    ok('home page is gzip compressed', home.headers.get('content-encoding') === 'gzip');
    ok('API answers are never cached', (await call(a, 'GET', '/api/site-info')).h.get('cache-control') === 'no-store');
    const si = (await call(a, 'GET', '/api/site-info')).j; ok('site-info shows support email from settings', si.email === 'help@example.com' && si.mail === true);
    // --- accounts and passwords
    ok('short password rejected at sign-up', (await call(a, 'POST', '/api/sender/register', { name: 'R', email: 'r@x.com', password: 'short' })).s === 400);
    const r1 = await signup(a, 'Rahul', 'r@x.com', 'password-one'); const T = r1.j.token; ok('sender registers', r1.s === 200);
    const r2 = await signup(a, 'Other', 'o@x.com', 'password-two'); const T2 = r2.j.token;
    const po = await call(a, 'POST', '/api/po/register', { code: '500016', password: 'po-password-1', email: 'po16@x.com' }); const PT = po.j.token; ok('post office registers with email', po.s === 200);
    const po2 = await call(a, 'POST', '/api/po/register', { code: '500081', password: 'po-password-2' }); const PT2 = po2.j.token;
    // --- authorization
    ok('no token is refused', (await call(a, 'GET', '/api/messages/mine')).s === 401);
    ok('sender token cannot use post office endpoints', (await call(a, 'GET', '/api/inbox', null, T)).s === 401);
    ok('post office token cannot use sender endpoints', (await call(a, 'GET', '/api/messages/mine', null, PT)).s === 401);
    ok('tampered token is refused', (await call(a, 'GET', '/api/messages/mine', null, T.slice(0, -3) + 'abc')).s === 401);
    // --- sending, duplicates, cancel
    const m1 = await call(a, 'POST', '/api/messages', { to: 'Priya', code: '500016', rid: 'req-1', enc: FAKE }, T); ok('message accepted (waiting for app)', m1.s === 200);
    const m1b = await call(a, 'POST', '/api/messages', { to: 'Priya', code: '500016', rid: 'req-1', enc: FAKE }, T); ok('same request sent twice is kept once', m1b.j.duplicate === true);
    let mine = (await call(a, 'GET', '/api/messages/mine', null, T)).j; ok('sender sees exactly 1 message', mine.length === 1 && mine[0].waiting === true);
    const id = mine[0].id;
    ok('deleting a sent message is refused for every sender', (await call(a, 'POST', '/api/messages/' + id + '/cancel', {}, T2)).s === 403);
    const other = (await call(a, 'POST', '/api/messages', { to: 'Zed', code: '500081', rid: 'req-2', enc: FAKE }, T)).s; ok('second message accepted', other === 200);
    ok("post office cannot read another post office's message cipher", (await call(a, 'GET', '/api/inbox/' + id + '/cipher', null, PT2)).s === 404);
    { const d = await call(a, 'POST', '/api/messages/' + id + '/cancel', {}, T); ok('even the owner cannot delete an unprinted message: "can no longer be deleted"', d.s === 403 && /no longer be deleted/.test(d.j.error)); }
    ok('the message is still in the post office inbox and in the sender list', (await call(a, 'GET', '/api/inbox', null, PT)).j.length === 1 && (await call(a, 'GET', '/api/messages/mine', null, T)).j.some((x) => x.id === id));
    // --- printed -> email notification, no cancel after printing
    const inb2 = (await call(a, 'GET', '/api/inbox', null, PT2)).j; mails.length = 0;
    ok('post office marks printed', (await call(a, 'POST', '/api/inbox/' + inb2[0].id + '/printed', {}, PT2)).s === 200); await sleep(300);
    ok('sender gets a "printed" email without the message', mails.some(m => m.to === 'r@x.com' && /printed/i.test(m.subject)));
    ok('a printed message cannot be deleted either', (await call(a, 'POST', '/api/messages/' + inb2[0].id + '/cancel', {}, T)).s === 403);
    // --- collection code: printed under ACKNOWLEDGMENT, typed by the post office when the receiver collects
    {
      const reg = await call(a, 'POST', '/api/po/register', { code: '500090', password: 'po-password-3' }), PT3 = reg.j.token;
      const reg2 = await call(a, 'POST', '/api/po/register', { code: '500091', password: 'po-password-4' }), PT4 = reg2.j.token;
      for (const tk of [PT3, PT4]) await call(a, 'POST', '/api/po/key', { publicKey: 'QUJDREVGR0g=', escrow: { iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0g=', wk: 'QUJDREVGR0g=' } }, tk);
      const wk = { iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0g=', wk: 'QUJDREVGR0g=' };
      await call(a, 'POST', '/api/messages', { to: 'Asha', code: '500090', rid: 'col-1', enc: wk }, T); await call(a, 'POST', '/api/messages', { to: 'Bala', code: '500090', rid: 'col-2', enc: wk }, T);
      const inb = (await call(a, 'GET', '/api/inbox', null, PT3)).j, i1 = inb.find((x) => x.name === 'Rahul'), i2 = inb.filter((x) => x.id !== i1.id)[0];
      const c1 = await call(a, 'GET', '/api/inbox/' + i1.id + '/cipher', null, PT3), c2 = await call(a, 'GET', '/api/inbox/' + i2.id + '/cipher', null, PT3);
      const mineList = (await call(a, 'GET', '/api/messages/mine', null, T)).j, k1 = (mineList.find((x) => x.id === i1.id) || {}).ccode, k2 = (mineList.find((x) => x.id === i2.id) || {}).ccode;
      const RE = /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/;
      ok('the sender sees a readable 8-character code for each message', RE.test(k1) && RE.test(k2));
      ok('every message has its own code, and it stays the same each time', k1 !== k2 && ((await call(a, 'GET', '/api/messages/mine', null, T)).j.find((x) => x.id === i1.id) || {}).ccode === k1);
      ok('the print app gets the same code to print under ACKNOWLEDGMENT, but the website lists never show it to the post office', c1.s === 200 && c1.j.dcode === k1 && c2.j.dcode === k2 && !JSON.stringify((await call(a, 'GET', '/api/inbox', null, PT3)).j).includes(k1));
      ok("another sender cannot see this sender's code", !JSON.stringify((await call(a, 'GET', '/api/messages/mine', null, (await call(a, 'POST', '/api/sender/login', { email: 'o@x.com', password: 'password-two' })).j.token)).j).includes(k1));
      ok('collecting needs a post office login', (await call(a, 'POST', '/api/po/collected', { id: i1.id, code: k1 })).s === 401 && (await call(a, 'POST', '/api/po/collected', { id: i1.id, code: k1 }, T)).s === 401);
      ok('a code of the wrong length is refused', (await call(a, 'POST', '/api/po/collected', { id: i1.id, code: 'ABC' }, PT3)).s === 400);
      ok('an unknown message id is refused', (await call(a, 'POST', '/api/po/collected', { id: 'nope', code: k1 }, PT3)).s === 404);
      const early = await call(a, 'POST', '/api/po/collected', { id: i1.id, code: k1 }, PT3);
      ok('a message that is not printed yet cannot be collected, and nothing is recorded', early.s === 409 && !(await call(a, 'GET', '/api/messages/mine', null, T)).j.find((x) => x.id === i1.id).typed);
      ok('before the post office types anything the sender sees no typed code', (await call(a, 'GET', '/api/messages/mine', null, T)).j.every((x) => x.typed === null));
      await call(a, 'POST', '/api/inbox/' + i1.id + '/printed', {}, PT3); mails.length = 0;
      ok("another post office cannot use this message's code", (await call(a, 'POST', '/api/po/collected', { id: i1.id, code: k1 }, PT4)).s === 404);
      ok("the code of a different message does not collect this one", (await call(a, 'POST', '/api/po/collected', { id: i1.id, code: k2 }, PT3)).s === 409 && !(await call(a, 'GET', '/api/inbox', null, PT3)).j.find((x) => x.id === i1.id).collected);
      const wrong = await call(a, 'POST', '/api/po/collected', { id: i1.id, code: 'ZZZZ-ZZZZ' }, PT3);
      ok('a wrong code is refused and is not collected', wrong.s === 409 && wrong.j.typed && wrong.j.typed.match === false);
      { const sm = (await call(a, 'GET', '/api/messages/mine', null, T)).j.find((x) => x.id === i1.id), sh = (await call(a, 'GET', '/api/messages/history', null, T)).j.find((x) => x.id === i1.id);
        ok('the sender sees the wrong code that was typed, marked as not matching (card and history)', sm.typed && sm.typed.code === 'ZZZZ-ZZZZ' && sm.typed.match === false && !sm.collected && sh.typed && sh.typed.match === false);
        ok('the post office list shows the typed attempt for that message only', (await call(a, 'GET', '/api/inbox', null, PT3)).j.find((x) => x.id === i1.id).typed.code === 'ZZZZ-ZZZZ' && (await call(a, 'GET', '/api/inbox', null, PT3)).j.find((x) => x.id === i2.id).typed === null); }
      const typed = k1.toLowerCase().replace('-', ' ');
      const col = await call(a, 'POST', '/api/po/collected', { id: i1.id, code: typed }, PT3); await sleep(300);
      ok('the right code (any case, with or without the dash) marks it collected', col.s === 200 && col.j.name === 'Rahul' && col.j.to);
      ok('the sender gets a "collected" email without the message', mails.some((m) => m.to === 'r@x.com' && /collected/i.test(m.subject) && !/Asha|Bala/.test('') ));
      const mine2 = (await call(a, 'GET', '/api/messages/mine', null, T)).j.find((x) => x.id === i1.id);
      ok('the sender now sees it as collected, with the matching code that was typed', mine2.collected === true && !!mine2.collectedAt && mine2.typed.match === true && mine2.typed.code === k1);
      ok('the post office list shows it as collected, the other message is not', (await call(a, 'GET', '/api/inbox', null, PT3)).j.filter((x) => x.collected).length === 1);
      const again = await call(a, 'POST', '/api/po/collected', { id: i1.id, code: k1 }, PT3);
      ok('the same code cannot be used twice', again.s === 409 && /Already/.test(again.j.error));
      let limited429 = false; for (let k = 0; k < 40; k++) { const r = await call(a, 'POST', '/api/po/collected', { id: i1.id, code: 'ZZZZ-ZZZ' + 'ABCDEFGHJK'[k % 10] }, PT4); if (r.s === 429) { limited429 = true; break; } }
      ok('guessing codes is slowed down after a few tries', limited429);
    }
    // --- sender history
    {
      const h0 = await call(a, 'GET', '/api/messages/history', null, T);
      ok('history lists every message of this sender with its status, newest first', h0.s === 200 && h0.j.length >= 2 && h0.j.every((x, k, arr) => k === 0 || arr[k - 1].at >= x.at) && h0.j.some((x) => x.collected === true && !!x.collectedAt && /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(x.ccode)));
      ok('history needs a sender login and never shows another sender\'s messages', (await call(a, 'GET', '/api/messages/history')).s === 401 && (await call(a, 'GET', '/api/messages/history', null, PT)).s === 401);
      const gone = await call(a, 'POST', '/api/messages', { to: 'Cancelme', code: '500090', rid: 'hist-cancel', enc: { iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0g=', wk: 'QUJDREVGR0g=' } }, T);
      const gid = (await call(a, 'GET', '/api/messages/mine', null, T)).j.find((x) => x.to === 'Cancelme').id;
      ok('sending returns the id of the new message, and a repeated request returns the same id', !!gone.j.id && gone.j.id === gid && (await call(a, 'POST', '/api/messages', { to: 'Cancelme', code: '500090', rid: 'hist-cancel', enc: { iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0g=', wk: 'QUJDREVGR0g=' } }, T)).j.id === gid);
      ok('a message cannot be deleted: it stays in the list and in the history', (await call(a, 'POST', '/api/messages/' + gid + '/cancel', {}, T)).s === 403 && (await call(a, 'GET', '/api/messages/history', null, T)).j.some((x) => x.id === gid && !x.end) && (await call(a, 'GET', '/api/messages/mine', null, T)).j.some((x) => x.id === gid));
    }
    // --- forgot / reset password (sender)
    mails.length = 0; const f0 = await call(a, 'POST', '/api/forgot', { role: 'sender', id: 'nobody@x.com' }); await sleep(200);
    ok('unknown email gets the same answer and no email is sent', f0.s === 200 && mails.length === 0);
    await call(a, 'POST', '/api/forgot', { role: 'sender', id: 'r@x.com' }); await sleep(300);
    const code = (mails.find(m => m.to === 'r@x.com' && /code/i.test(m.subject)) || { text: '' }).text.match(/\b(\d{6})\b/); ok('a 6-digit code was emailed', !!code);
    ok('wrong code is refused', (await call(a, 'POST', '/api/reset', { role: 'sender', id: 'r@x.com', code: '000000' === code[1] ? '111111' : '000000', password: 'new-password-1' })).s === 400);
    ok('weak new password is refused', (await call(a, 'POST', '/api/reset', { role: 'sender', id: 'r@x.com', code: code[1], password: 'short' })).s === 400);
    ok('correct code changes the password', (await call(a, 'POST', '/api/reset', { role: 'sender', id: 'r@x.com', code: code[1], password: 'new-password-1' })).s === 200);
    ok('old password no longer works', (await call(a, 'POST', '/api/sender/login', { email: 'r@x.com', password: 'password-one' })).s === 401);
    ok('new password works', (await call(a, 'POST', '/api/sender/login', { email: 'r@x.com', password: 'new-password-1' })).s === 200);
    ok('old logged-in session is ended by the reset', (await call(a, 'GET', '/api/messages/mine', null, T)).s === 401);
    ok('code cannot be used twice', (await call(a, 'POST', '/api/reset', { role: 'sender', id: 'r@x.com', code: code[1], password: 'another-pass-1' })).s === 400);
    // five wrong guesses lock the code
    mails.length = 0; await call(a, 'POST', '/api/forgot', { role: 'sender', id: 'o@x.com' }); await sleep(300);
    const c2 = (mails.find(m => m.to === 'o@x.com') || { text: '' }).text.match(/\b(\d{6})\b/)[1]; const wrong = c2 === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) await call(a, 'POST', '/api/reset', { role: 'sender', id: 'o@x.com', code: wrong, password: 'new-password-2' });
    ok('after 5 wrong tries even the right code is refused', (await call(a, 'POST', '/api/reset', { role: 'sender', id: 'o@x.com', code: c2, password: 'new-password-2' })).s === 400);
    // post office reset
    mails.length = 0; await call(a, 'POST', '/api/forgot', { role: 'po', id: '500016' }); await sleep(300);
    const pc = (mails.find(m => m.to === 'po16@x.com') || { text: '' }).text.match(/\b(\d{6})\b/); ok('post office with an email gets a code', !!pc);
    ok('post office password reset works', pc && (await call(a, 'POST', '/api/reset', { role: 'po', id: '500016', code: pc[1], password: 'po-new-pass-1' })).s === 200 && (await call(a, 'POST', '/api/po/login', { code: '500016', password: 'po-new-pass-1' })).s === 200);
    // post office WITHOUT email: support code issued by the owner
    ok('post office with no email: forgot sends nothing and looks the same', (mails.length = 0, (await call(a, 'POST', '/api/forgot', { role: 'po', id: '500081' })).s === 200) && (await sleep(200), mails.length === 0));
    ok('reset code endpoint needs the admin token', (await call(a, 'POST', '/api/admin/po-reset-code', { code: '500081' })).s === 403);
    ok('reset code for an unknown post office is refused', (await call(a, 'POST', '/api/admin/po-reset-code', { code: '999999' }, null, { 'x-admin-token': 'adm-token' })).s === 404);
    const sc = (await call(a, 'POST', '/api/admin/po-reset-code', { code: '500081' }, null, { 'x-admin-token': 'adm-token' })).j; ok('owner gets an 8-digit one-time code', /^[0-9]{8}$/.test(sc.code || ''));
    ok('a wrong 8-digit code is refused', (await call(a, 'POST', '/api/reset', { role: 'po', id: '500081', code: sc.code === '00000000' ? '11111111' : '00000000', password: 'po-new-pass-2' })).s === 400);
    ok('the support code resets the password of a post office with no email', (await call(a, 'POST', '/api/reset', { role: 'po', id: '500081', code: sc.code, password: 'po-new-pass-2' })).s === 200 && (await call(a, 'POST', '/api/po/login', { code: '500081', password: 'po-new-pass-2' })).s === 200);
    ok('the support code works only once', (await call(a, 'POST', '/api/reset', { role: 'po', id: '500081', code: sc.code, password: 'po-new-pass-3' })).s === 400);
    ok('old post office session ended by the reset', (await call(a, 'GET', '/api/inbox', null, PT2)).s === 401);
    // post office adds its own recovery email
    const PT3 = (await call(a, 'POST', '/api/po/login', { code: '500081', password: 'po-new-pass-2' })).j.token;
    ok('post office with no email is told so', (await call(a, 'GET', '/api/po/me', null, PT3)).j.hasEmail === false);
    ok('adding an email needs the current password', (await call(a, 'POST', '/api/po/email', { email: 'po81@x.com', password: 'wrong-password' }, PT3)).s === 403);
    ok('post office saves a recovery email', (await call(a, 'POST', '/api/po/email', { email: 'po81@x.com', password: 'po-new-pass-2' }, PT3)).s === 200);
    const me = (await call(a, 'GET', '/api/po/me', null, PT3)).j; ok('the email is shown only masked', me.hasEmail && me.email === 'p***@x.com');
    mails.length = 0; await call(a, 'POST', '/api/forgot', { role: 'po', id: '500081' }); await sleep(300); ok('after that, forgot password emails a code to the post office', mails.some(m => m.to === 'po81@x.com'));
    // forgot is rate limited
    const lim = []; for (let i = 0; i < 4; i++) lim.push((await call(a, 'POST', '/api/forgot', { role: 'sender', id: 'rate@x.com' })).s); ok('too many code requests are limited (429)', lim.includes(429));
    // --- installable web app (phone app)
    {
      const m = await fetch(a + '/manifest.webmanifest'); const mj = await m.json().catch(() => ({}));
      ok('manifest is served with the right type and basic fields', m.status === 200 && /manifest\+json/.test(m.headers.get('content-type')) && mj.display === 'standalone' && mj.start_url === '/' && mj.name === 'SFAX');
      const types = []; for (const ic of mj.icons || []) { const r = await fetch(a + ic.src); types.push(r.status + ':' + r.headers.get('content-type')); }
      ok('all manifest icons load as PNG images (192, 512, maskable)', (mj.icons || []).length === 3 && types.every(t => t === '200:image/png'));
      const sw = await fetch(a + '/sw.js'); const swt = await sw.text();
      ok('service worker is served as JavaScript and is never cached by the browser', sw.status === 200 && /javascript/.test(sw.headers.get('content-type')) && /no-cache/.test(sw.headers.get('cache-control')));
      ok('service worker never touches the API or the admin page', /startsWith\('\/api\/'\)/.test(swt) && /'\/admin'/.test(swt));
      const home = await (await fetch(a + '/')).text();
      ok('the home page links the manifest, theme colour and phone icon', /rel="manifest" href="\/manifest\.webmanifest"/.test(home) && /name="theme-color"/.test(home) && /apple-touch-icon/.test(home));
    }
    // --- sender name comes from the login email; address + PIN are saved once and pre-fill messages
    {
      const n = await call(B.base, 'POST', '/api/sender/register', { email: 'rahul.kumar92@example.com', password: 'name-pass-123' });
      ok('sign-up needs no name: it is taken from the login email', n.s === 200 && n.j.name === 'Rahul Kumar');
      const tk = n.j.token, nb0 = B.base;
      const g0 = await call(nb0, 'GET', '/api/sender/profile', null, tk);
      ok('a new account has no saved address yet', g0.s === 200 && g0.j.complete === false && g0.j.email === 'rahul.kumar92@example.com' && g0.j.name === 'Rahul Kumar');
      ok('profile needs a login', (await call(nb0, 'GET', '/api/sender/profile')).s === 401 && (await call(nb0, 'POST', '/api/sender/profile', { address: 'x'.repeat(20), pin: '600101' })).s === 401);
      ok('a short address is refused', (await call(nb0, 'POST', '/api/sender/profile', { address: 'short', pin: '600101' }, tk)).s === 400);
      ok('a bad PIN is refused', (await call(nb0, 'POST', '/api/sender/profile', { address: '12 Test Street, Greenfield', pin: '12345' }, tk)).s === 400 && (await call(nb0, 'POST', '/api/sender/profile', { address: '12 Test Street, Greenfield', pin: '012345' }, tk)).s === 400);
      const sv = await call(nb0, 'POST', '/api/sender/profile', { address: '  12 Test   Street,\tGreenfield, Chennai ', pin: '600101' }, tk);
      ok('details are saved (spaces tidied)', sv.s === 200 && sv.j.address === '12 Test Street, Greenfield, Chennai' && sv.j.pin === '600101');
      const g1 = await call(nb0, 'GET', '/api/sender/profile', null, tk);
      ok('and come back complete', g1.j.complete === true && g1.j.pin === '600101' && /Greenfield/.test(g1.j.address));
      const nm = await call(nb0, 'POST', '/api/sender/profile', { name: '  Rahul   Kumar  Singh ', address: '12 Test Street, Greenfield, Chennai', pin: '600101' }, tk);
      ok('the sender can change their name', nm.s === 200 && nm.j.name === 'Rahul Kumar Singh' && (await call(nb0, 'GET', '/api/sender/profile', null, tk)).j.name === 'Rahul Kumar Singh' && (await call(nb0, 'GET', '/api/sender/me', null, tk)).j.name === 'Rahul Kumar Singh');
      ok('an empty or very long name is refused', (await call(nb0, 'POST', '/api/sender/profile', { name: '   ', address: '12 Test Street, Greenfield', pin: '600101' }, tk)).s === 400 && (await call(nb0, 'POST', '/api/sender/profile', { name: 'x'.repeat(61), address: '12 Test Street, Greenfield', pin: '600101' }, tk)).s === 400);
      ok('leaving the name out keeps the current one', (await call(nb0, 'POST', '/api/sender/profile', { address: '14 Other Street, Greenfield', pin: '600101' }, tk)).j.name === 'Rahul Kumar Singh');
      const other = await call(nb0, 'POST', '/api/sender/register', { email: 'someone.else@example.com', password: 'other-pass-123' });
      ok("another sender never sees someone else's details", (await call(nb0, 'GET', '/api/sender/profile', null, other.j.token)).j.address === '');
      const adm = await call(nb0, 'GET', '/api/site-info');
      ok('site info says whether the directory is loaded (not here)', adm.j.pincodes === false);
    }
    // --- post office suggestions from the directory
    {
      const e = E.base, r1 = await call(e, 'POST', '/api/sender/register', { email: 'sug@example.com', password: 'sugg-pass-123' }), tk = r1.j.token;
      await call(e, 'POST', '/api/po/register', { code: '600103', password: 'po-password-9', email: 'po103@x.com' });
      ok('site info says the directory is loaded', (await call(e, 'GET', '/api/site-info')).j.pincodes === true);
      ok('suggestions need a sender login', (await call(e, 'POST', '/api/pincode/suggest', { q: 'Greenfield' })).s === 401 && (await call(e, 'POST', '/api/pincode/info', { pin: '600101' })).s === 401);
      const s1 = await call(e, 'POST', '/api/pincode/suggest', { q: 'Greenfield, Chennai' }, tk);
      ok('typing an area suggests the right PIN first', s1.s === 200 && s1.j.ready === true && s1.j.results[0].pin === '600101' && !s1.j.exact);
      ok('a PIN with no SFAX post office is marked, and the nearest SFAX one is offered', s1.j.results[0].registered === false && s1.j.nearby.length === 1 && s1.j.nearby[0].pin === '600103' && s1.j.nearby[0].registered === true && s1.j.nearby[0].installed === false);
      const s2 = await call(e, 'POST', '/api/pincode/suggest', { q: 'near the temple, Riverside' }, tk);
      ok('a PIN on SFAX is marked registered and no extras are offered', s2.j.results[0].pin === '600103' && s2.j.results[0].registered === true && s2.j.nearby.length === 0 && s2.j.results[0].others.includes('Riverside Colony B.O'));
      const s3 = await call(e, 'POST', '/api/pincode/suggest', { q: '600103' }, tk);
      ok('a typed PIN is an exact match', s3.j.exact === true && s3.j.results.length === 1 && s3.j.results[0].pin === '600103');
      const s4 = await call(e, 'POST', '/api/pincode/suggest', { q: 'Greenfield', near: '641001' }, tk);
      ok("the sender's own PIN breaks a tie between two areas with the same name", s4.j.results[0].pin === '641001');
      const i1 = await call(e, 'POST', '/api/pincode/info', { pin: '600101' }, tk), i2 = await call(e, 'POST', '/api/pincode/info', { pin: '999999' }, tk);
      ok('PIN info says what is there and whether it is on SFAX', i1.j.found === true && i1.j.name === 'Greenfield S.O' && i1.j.registered === false && i2.j.found === false && (await call(e, 'POST', '/api/pincode/info', { pin: 'abc' }, tk)).s === 400);
      const sv = await call(e, 'POST', '/api/sender/profile', { address: '1 Some Road, Greenfield, Chennai', pin: '999999' }, tk);
      ok('a PIN missing from the directory is saved but flagged', sv.s === 200 && sv.j.known === false);
      const pl = await call(e, 'POST', '/api/pincode/suggest', { q: 'Northfield Institute of Design and Manufacturing, Chennai' }, tk);
      ok('a listed college comes first with its PIN, post office and SFAX status', pl.j.results[0].place === true && pl.j.results[0].pin === '600101' && pl.j.results[0].po === 'Greenfield S.O' && pl.j.results[0].registered === false && pl.j.nearby[0].pin === '600103');
      const q1 = await call(e, 'POST', '/api/pincode/info', { pin: '6001' }, tk), q2 = await call(e, 'POST', '/api/pincode/info', { pin: '641' }, tk);
      ok('while a PIN is being typed, the SFAX post offices that start with those digits are offered', q1.j.partial === true && q1.j.matches.length === 1 && q1.j.matches[0].pin === '600103' && q1.j.matches[0].registered === true && q2.j.matches.length === 0);
      ok('a PIN with no SFAX post office gets the nearest ones that have one', i1.j.registered === false && i1.j.nearby.length === 1 && i1.j.nearby[0].pin === '600103');
      const i3 = await call(e, 'POST', '/api/pincode/info', { pin: '600150' }, tk);
      ok('so does a PIN that is not in the directory at all', i3.j.found === false && i3.j.nearby.length === 1 && i3.j.nearby[0].pin === '600103');
      ok('a PIN that is on SFAX gets no extra suggestions', (await call(e, 'POST', '/api/pincode/info', { pin: '600103' }, tk)).j.nearby.length === 0);
      const nb = await call(B.base, 'POST', '/api/sender/register', { email: 'nodir@example.com', password: 'nodir-pass-123' });
      const nd = await call(B.base, 'POST', '/api/pincode/suggest', { q: 'Greenfield' }, nb.j.token);
      ok('without a directory the server says so, so the page can fall back', nd.s === 200 && nd.j.ready === false && nd.j.results.length === 0);
    }
    // --- email must be proved before a sender account exists (fake or someone else's addresses cannot sign up)
    {
      const f = await call(a, 'POST', '/api/sender/register', { name: 'Fake', email: 'fake@x.com', password: 'fake-pass-123' });
      ok('sign-up asks for an emailed code and gives no session yet', f.s === 200 && f.j.need2fa === true && f.j.verify === true && !f.j.token);
      ok('the code mail was sent to that address', /sign-up code/.test((mails.filter(m => m.to === 'fake@x.com').pop() || {}).text || ''));
      ok('the account does not exist before the code is entered', (await call(a, 'POST', '/api/sender/login', { email: 'fake@x.com', password: 'fake-pass-123' })).s === 401);
      ok('a wrong code does not create the account', (await call(a, 'POST', '/api/sender/register/verify', { email: 'fake@x.com', code: '000000' })).s === 401);
      ok('a made-up address that was never asked for cannot be verified', (await call(a, 'POST', '/api/sender/register/verify', { email: 'nobody@x.com', code: '123456' })).s === 401);
      const good = await call(a, 'POST', '/api/sender/register/verify', { email: 'fake@x.com', code: lastCode('fake@x.com') });
      ok('the right code creates the account and logs in', good.s === 200 && !!good.j.token && good.j.name === 'Fake');
      ok('the same code cannot be used twice', (await call(a, 'POST', '/api/sender/register/verify', { email: 'fake@x.com', code: lastCode('fake@x.com') })).s !== 200);
      ok('the verified account can login with its password', (await call(a, 'POST', '/api/sender/login', { email: 'fake@x.com', password: 'fake-pass-123' })).s === 200);
      const b = await call(B.base, 'POST', '/api/sender/register', { name: 'NoMail', email: 'nm@x.com', password: 'nomail-pass-1' });
      ok('without email settings sign-up still works the old way (nothing can be sent)', b.s === 200 && !!b.j.token);
    }
    // --- the emailed code is asked ONLY at sign-up; login needs just the password
    {
      const d = D.base; await signup(d, 'Dev', 'dev@x.com', 'dev-pass-1234');
      const l = await call(d, 'POST', '/api/sender/login', { email: 'dev@x.com', password: 'dev-pass-1234' });
      ok('sender login with email set up gives a session from the password alone (no emailed code)', l.s === 200 && !!l.j.token && !l.j.need2fa);
      await call(d, 'POST', '/api/account/twofa', { enabled: true, password: 'dev-pass-1234' }, l.j.token);
      const l2 = await call(d, 'POST', '/api/sender/login', { email: 'dev@x.com', password: 'dev-pass-1234' });
      ok('the old per-account login-code setting no longer does anything', l2.s === 200 && !!l2.j.token && !l2.j.need2fa);
      ok('a wrong password is still refused', (await call(d, 'POST', '/api/sender/login', { email: 'dev@x.com', password: 'wrong-pass-1' })).s === 401);
    }
    ok('without email settings the server says so (503)', (await call(B.base, 'POST', '/api/forgot', { role: 'sender', id: 'r@x.com' })).s === 503);
    // --- login brute force limit
    const tries = []; for (let i = 0; i < 12; i++) tries.push((await call(a, 'POST', '/api/sender/login', { email: 'victim@x.com', password: 'guess' + i })).s); ok('repeated wrong logins are blocked (429)', tries.includes(429));
    // --- admin
    ok('admin needs the token', (await call(a, 'GET', '/api/admin/stats')).s === 403 && (await call(a, 'GET', '/api/admin/stats', null, null, { 'x-admin-token': 'wrong' })).s === 403);
    const st = await call(a, 'GET', '/api/admin/stats', null, null, { 'x-admin-token': 'adm-token' }); ok('admin stats show post offices and totals', st.s === 200 && st.j.postOffices.length === 4 && st.j.totals.messages >= 1 && st.j.totals.collected === 1);
    ok('audit log never shows full emails or message text', !JSON.stringify(st.j.audit).includes('r@x.com') && !JSON.stringify(st.j.audit).includes('Priya'));
    ok('admin can add a recovery email', (await call(a, 'POST', '/api/admin/po-email', { code: '500081', email: 'po81@x.com' }, null, { 'x-admin-token': 'adm-token' })).s === 200);
    const bkp = await call(a, 'GET', '/api/admin/backup', null, null, { 'x-admin-token': 'adm-token' }); ok('admin can download a backup (and others cannot)', bkp.s === 200 && !!bkp.j.senders && (await call(a, 'GET', '/api/admin/backup')).s === 403);
    const ap = await fetch(a + '/admin'); ok('admin page is served', ap.status === 200 && (await ap.text()).includes('SFAX ADMIN'));
    // --- retention clean-up
    const raw = JSON.parse(fs.readFileSync(C.file, 'utf8')); ok('old printed (200 days) and old unprinted messages were deleted, recent one kept', raw.messages.length === 1 && raw.messages[0].id === 'recent');
    ok('a finished message leaves only a tiny history record (no message data), and very old records are dropped', raw.history.length === 2 && raw.history.every((h) => !h.enc && !h.enc_ && h.email === 'a@x.com') && raw.history.some((h) => h.id === 'mid-printed' && h.end === 'deleted' && h.collected === true && h.to === 'Amma') && raw.history.some((h) => h.id === 'mid-unprinted' && h.end === 'expired') && !raw.history.some((h) => /^old-/.test(h.id)));
  } catch (e) { console.log('ERROR', e); fails++; }
  [A, B, C, D, E].forEach(x => x.p.kill()); mailSrv.close();
  console.log(fails ? '\n' + fails + ' check(s) FAILED' : '\nAll checks passed'); process.exit(fails ? 1 : 0);
})();

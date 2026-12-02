// Run: node tests/page-test.js
// Runs the website's real JavaScript against the real server, with stand-ins for the page elements.
const { spawn } = require('child_process'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '..'); let fails = 0;
const ok = (n, c) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const mails = []; const mailSrv = http.createServer((q, r) => { let d = ''; q.on('data', c => d += c); q.on('end', () => { try { const j = JSON.parse(d); mails.push({ to: j.to[0].email, subject: j.subject, text: j.textContent }); } catch (e) {} r.end('{}'); }); });
(async () => {
  await new Promise(r => mailSrv.listen(0, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sfax-')), PORT = 4821, BASE = 'http://localhost:' + PORT;
  const srv = spawn('node', ['server.js'], { cwd: root, stdio: 'ignore', env: { ...process.env, PORT, DATA_FILE: path.join(dir, 'd.json'), UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '', SESSION_SECRET: 'page-test-secret-0123456789', MAIL_FROM: 'n@example.com', BREVO_API_KEY: 'k', REQUIRE_LOGIN_CODE: '0', MAIL_API_URL: 'http://localhost:' + mailSrv.address().port } });
  await sleep(1500);
  // ---- stand-ins for the browser
  const els = {}; const initialHidden = ['fgBox', 'profPop', 'fPin', 'fPoMail', 'contact', 'ftContact', 'toast', 'dlLink', 'appPop', 'tfBox', 'hpBox', 'gBtn', 'siteBanner', 'secPop', 'hisLay', 'hDet'];
  const mk = (id) => { const cl = new Set(initialHidden.includes(id) ? ['hide'] : []); const attrs = {}; return { id, dataset: {}, value: '', textContent: '', innerHTML: '', disabled: false, style: {}, autocomplete: '', classList: { add: (x) => cl.add(x), remove: (x) => cl.delete(x), contains: (x) => cl.has(x), toggle: (x, f) => (f === undefined ? !cl.has(x) : f) ? cl.add(x) : cl.delete(x) }, setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; }, getAttribute: (k) => attrs[k], focus() { this.focused = true; }, append() {}, appendChild() {}, addEventListener() {}, insertAdjacentHTML() {} }; };
  const store = {}; const ss = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const lstore = {}; const ls = { getItem: (k) => (k in lstore ? lstore[k] : null), setItem: (k, v) => { lstore[k] = String(v); }, removeItem: (k) => { delete lstore[k]; } };
  Object.assign(globalThis, { location: { hash: '', pathname: '/' }, document: { getElementById: (id) => (els[id] = els[id] || mk(id)), querySelectorAll: () => [], createElement: () => mk('x'), addEventListener() {}, body: mk('body'), documentElement: mk('html') }, IntersectionObserver: class { observe() {} unobserve() {} }, sessionStorage: ss, localStorage: ls, history: { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; } }, scrollTo() {}, addEventListener() {}, confirm: () => true, scrollY: 0 });
  globalThis.window = globalThis;
  const realFetch = fetch; globalThis.fetch = (p, o) => realFetch(String(p).startsWith('/') ? BASE + p : p, o);
  const src = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8'); const js = src.slice(src.indexOf('<script>') + 8, src.indexOf('</script>', src.indexOf('<script>')));
  (0, eval)(js + `;globalThis.__t={st:()=>({token,role,user,tab,sendRid,msgs,poMe}),set:(k,v)=>{if(k==='role')role=v;if(k==='reg')reg=v;if(k==='sendRid')sendRid=v;if(k==='msgs')msgs=v;if(k==='tab')tab=v;if(k==='sel')sel=v},go:()=>doLogin()};`);
  const $ = (id) => document.getElementById(id), T = globalThis.__t;
  const val = (o) => Object.entries(o).forEach(([k, v]) => { $(k).value = v; });
  try {
    // ---- a post office registers on the website (no app yet)
    T.set('role', 'p'); T.set('reg', true); setMode();
    val({ lp: '500016', lpe: 'po16@x.com', lw: 'short' }); await doLogin(); ok('post office sign-up: short password is explained', /at least 8/.test($('lerr').textContent));
    val({ lw: 'po-password-1' }); await doLogin(); ok('post office registers with a recovery email and enters the app', !!T.st().token && !document.getElementById('app').classList.contains('hide'));
    logout(); ok('logout clears the saved session', sessionStorage.getItem('sfax-s') === null && T.st().token === null);
    // ---- a sender signs up
    T.set('role', 's'); T.set('reg', true); setMode();
    val({ le: 'r@x.com', lw: 'password-one' }); await doLogin();   // no name is asked for
    ok('sign-up first asks for the emailed code (no session yet)', !T.st().token && !$('tfBox').classList.contains('hide') && $('lmain').classList.contains('hide') && /finish creating your account/.test($('tfInfo').textContent));
    val({ tcode: (([...mails].reverse().find(m => m.to === 'r@x.com') || { text: '' }).text.match(/\b(\d{6})\b/) || [, ''])[1] }); await doTf();
    ok('sender signs up and the session is saved for refresh', !!T.st().token && !!sessionStorage.getItem('sfax-s'));
    renderMain(); await sleep(500);
    ok('the sender name is taken from the login email, not typed', T.st().user && T.st().user.name === 'R' && /Hello, R/.test($('lt').textContent));
    ok('first login asks for address and PIN before anything else', !$('profPop').classList.contains('hide') && $('profPop').dataset.force === '1');
    await sendMsg(); ok('sending is blocked until the details are saved', !$('profPop').classList.contains('hide'));
    val({ pfa: '12 Test Street, Greenfield, Chennai', pfp: '12' }); await saveProf(); ok('a bad PIN in the details is refused', /6-digit/.test($('pfErr').textContent) && !$('profPop').classList.contains('hide'));
    val({ pfa: 'short', pfp: '600101' }); await saveProf(); ok('a too-short address is refused', /full address/.test($('pfErr').textContent));
    val({ pfa: '12 Test Street, Greenfield, Chennai', pfp: '600101' }); await saveProf(); ok('details are saved and the window closes', $('profPop').classList.contains('hide'));
    openProf(); ok('the details window opens filled in and can be closed once saved', $('pfn').value === 'R' && $('pfp').value === '600101' && $('profPop').dataset.force === '');
    val({ pfn: 'Rahul Kumar', pfa: '14 New Street, Riverside, Chennai', pfp: '600103' }); await saveProf();
    ok('name, address and PIN can all be changed later', $('profPop').classList.contains('hide') && /Hello, Rahul Kumar/.test($('lt').textContent));
    val({ pfn: '   ' }); openProf(); val({ pfn: '' }); await saveProf(); ok('an empty name is refused in the window', /Enter your name/.test($('pfErr').textContent)); closeProf();
    $('dsa').value = ''; val({ pfn: 'Rahul Kumar', pfa: '12 Test Street, Greenfield, Chennai', pfp: '600101' }); openProf(); val({ pfn: 'Rahul Kumar', pfa: '12 Test Street, Greenfield, Chennai', pfp: '600101' }); await saveProf();
    renderMain(); prefill(); ok('sender email and address are filled in from the saved details', $('dse').value === 'r@x.com' && /Greenfield/.test($('dsa').value) && /600101/.test($('dsa').value));
    goHome(); ok('Home shows the public page but keeps the sender signed in', !$('home').classList.contains('hide') && $('app').classList.contains('hide') && !!T.st().token && !!sessionStorage.getItem('sfax-s') && document.documentElement.classList.contains('signed'));
    toApp(); ok('My account takes them straight back, still signed in', !$('app').classList.contains('hide') && $('home').classList.contains('hide'));
    // ---- validation
    await sendMsg(); ok('empty form is stopped with a clear message', /who the message is for/i.test($('serr').textContent) && $('to').getAttribute('aria-invalid') === 'true' && $('to').focused === true);
    val({ to: 'Priya', dse: 'bad', dsa: 'A', dre: 'p@x.com', dra: 'B', c: '500016', m: 'Hello' }); await sendMsg(); ok('bad sender email is pointed out', /sender email/i.test($('serr').textContent) && $('dse').getAttribute('aria-invalid') === 'true');
    val({ dse: 'r@x.com', c: '12' }); await sendMsg(); ok('bad PIN is explained with a hint', /6 digits/.test($('serr').textContent));
    val({ c: '500016', m: 'x'.repeat(10001) }); await sendMsg(); ok('over-long message (10,000 limit) is refused', /10,000/.test($('serr').textContent));
    val({ m: 'y'.repeat(9000) }); countM(); ok('a 9,000-character message is accepted by the counter', /9000 \/ 10000/.test($('mc').textContent));
    // ---- draft + counter + language warning
    val({ m: 'Telugu: \u0c24\u0c46' }); saveDraft(); ok('draft is kept in the tab', /Telugu/.test(JSON.parse(sessionStorage.getItem('sfax-d')).m)); ok('non-English letters trigger the print warning', /print as \?/.test($('mw').textContent));
    // ---- send (post office has no app yet -> waiting)
    val({ m: 'Hello Priya, thank you for everything.' }); await sendMsg();
    ok('success message is shown and says the message is waiting', /Sent for Priya/.test($('sok').textContent) && /waiting/.test($('sok').textContent));
    ok('form and draft are cleared after sending', $('m').value === '' && sessionStorage.getItem('sfax-d') === null && $('sendBtn').disabled === false);
    await refresh(); ok('message appears in the sender list as waiting', T.st().msgs.length === 1 && T.st().msgs[0].waiting === true);
    // ---- history layers
    await openHis(); const hl = $('hList').innerHTML, did = (hl.match(/openDet\('([^']+)'/) || [])[1];
    ok('the History layer opens with the numbers and the message in it', !$('hisLay').classList.contains('hide') && /<b>1<\/b><small>Sent/.test($('hStats').innerHTML) && /<b>1<\/b><small>Waiting/.test($('hStats').innerHTML) && /Priya/.test(hl) && /WAITING/.test(hl) && /PIN 500016/.test(hl));
    openDet(did); const dh = $('hDet').innerHTML;
    ok('the detail layer shows the timeline, order ID and the collection code', !$('hDet').classList.contains('hide') && /To Priya/.test(dh) && /Sealed and sent/.test(dh) && /Waiting for the post office to print it/.test(dh) && /Not collected yet/.test(dh) && /[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}/.test(dh) && /#SFAX-/.test(dh));
    ok('the detail shows what the sender wrote, from the copy kept on this device only', /Your message/.test(dh) && /Hello Priya, thank you for everything\./.test(dh) && /p@x\.com/.test(dh) && /Remove my copy from this device/.test(dh) && /Code typed by the post office/.test(dh) && /Not entered yet/.test(dh) && !/Delete this message/.test(dh));
    sentDel(did); openDet(did); ok('removing the copy from this device removes it from the detail', !/Your message/.test($('hDet').innerHTML) && /only on the device you sent it from/.test($('hDet').innerHTML));
    val({ hQ: 'nobody' }); drawHis(); ok('search with no match says so', /No messages match/.test($('hList').innerHTML)); val({ hQ: '500016' }); drawHis(); ok('search by post office PIN finds it', /Priya/.test($('hList').innerHTML)); val({ hQ: '' });
    setHF('collected'); ok('the Collected filter hides messages that are not collected', /No messages match/.test($('hList').innerHTML)); setHF('all');
    // sent messages are locked: no delete button, and the copy on this device is kept
    closeDet(); closeHis(); val({ to: 'Temp', dse: 'r@x.com', dsa: 'A', dre: 'p@x.com', dra: 'B', c: '500016', m: 'Please keep me' }); await sendMsg(); await openHis();
    const tid = ($('hList').innerHTML.match(/openDet\('([^']+)'/) || [])[1]; ok('a sent message keeps a copy on this device', !!sentGet()[tid] && sentGet()[tid].m === 'Please keep me');
    openDet(tid); ok('the detail has no delete button and shows the message', !/Delete this message/.test($('hDet').innerHTML) && /Please keep me/.test($('hDet').innerHTML) && typeof delMsg === 'undefined' && typeof cancelMsg === 'undefined');
    ok('the server refuses a delete request from outside the page', (await fetch('/api/messages/' + tid + '/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + T.st().token }, body: '{}' })).status === 403);
    await refresh(); ok('the message card on the sender list shows what was sent and the code box', (() => { T.set('sel', tid); renderList(); const h = $('lb').innerHTML; return /Message you sent/.test(h) && /Please keep me/.test(h) && /Code typed by the post office/.test(h) && /Not entered yet/.test(h); })());
    openProf(); $('pfKeep').checked = false; await saveProf(); ok('turning off "keep a copy" clears the copies on this device', localStorage.getItem('sfax-keep') === '0' && Object.keys(sentGet()).length === 0);
    val({ to: 'Temp2', dse: 'r@x.com', dsa: 'A', dre: 'p@x.com', dra: 'B', c: '500016', m: 'No copy please' }); await sendMsg(); ok('and nothing is kept while it is off', Object.keys(sentGet()).length === 0);
    await openHis();
    openProf(); $('pfKeep').checked = true; await saveProf(); ok('it can be turned back on', localStorage.getItem('sfax-keep') === '1'); closeProf(true);
    await openHis();
    closeDet(); ok('closing the detail goes back to the list', $('hDet').classList.contains('hide') && !$('hisLay').classList.contains('hide')); closeHis(); ok('closing the list returns to the app', $('hisLay').classList.contains('hide'));
    // ---- duplicate protection: same request id sent twice
    val({ to: 'Priya', dse: 'r@x.com', dsa: 'A', dre: 'p@x.com', dra: 'B', c: '500016', m: 'Second' }); T.set('sendRid', 'fixed-id'); await sendMsg(); T.set('sendRid', 'fixed-id'); val({ to: 'Priya', dse: 'r@x.com', dsa: 'A', dre: 'p@x.com', dra: 'B', c: '500016', m: 'Second' }); await sendMsg();
    await refresh(); ok('the same request sent twice creates one message', T.st().msgs.length === 4 && T.st().msgs.filter(x => x.id).length === 4);
    // ---- the sender card with a wrong / right code typed by the post office
    {
      const m0 = T.st().msgs[0]; T.set('sel', m0.id);
      T.set('msgs', T.st().msgs.map(x => x.id === m0.id ? { ...x, typed: { code: 'ZZZZ-ZZZZ', match: false, at: Date.now() } } : x)); renderList(); let h = $('lb').innerHTML;
      ok('wrong code typed by the post office: shown in red as not matching, with a contact Admin note quoting the order ID', /ctyped bad/.test(h) && /ZZZZ-ZZZZ/.test(h) && /Does not match the printed code/.test(h) && /contact Admin/.test(h) && /#SFAX-/.test(h.slice(h.indexOf('contact Admin'))));
      T.set('msgs', T.st().msgs.map(x => x.id === m0.id ? { ...x, typed: { code: 'ABCD-EFGH', match: true, at: Date.now() }, col: true, ct: Date.now() } : x)); renderList(); h = $('lb').innerHTML;
      ok('right code typed: shown as matching, no Admin note', /ctyped ok/.test(h) && /Matches the printed code/.test(h) && !/contact Admin/.test(h));
    }
    // ---- post office panel: names on the left, the code for the selected name on the right
    {
      const pm = [{ id: 'aaaaaaaa-1', name: 'Dev', st: 'printed', tp: '500016', at: 1, typed: null }, { id: 'bbbbbbbb-2', name: 'Priya', st: 'printed', tp: '500016', at: 2, typed: { code: 'ZZZZ-ZZZZ', match: false, at: 3 } }, { id: 'cccccccc-3', name: 'Ravi', st: 'sealed', tp: '500016', at: 4, typed: null }, { id: 'dddddddd-4', name: 'Mala', st: 'printed', tp: '500016', at: 5, col: true, ct: 6, typed: { code: 'ABCD-EFGH', match: true, at: 6 } }];
      T.set('msgs', pm); T.set('tab', 'printed');
      let h = poPanel(pm[0]); ok('post office: a printed message gets its own code box named after the sender and order ID', /Code on the slip for Dev \(#SFAX-AAAAA\)/.test(h) && /id="cc"/.test(h) && /1 of 3/.test(h) && !/Encrypted/.test(h));
      h = poPanel(pm[1]); ok('post office: a wrong code typed earlier is shown on that message only', /did not match/.test(h) && /ZZZZ-ZZZZ/.test(h) && !/did not match/.test(poPanel(pm[0])));
      h = poPanel(pm[2]); ok('post office: an unprinted message has no code box', !/id="cc"/.test(h) && /Not printed yet/.test(h));
      h = poPanel(pm[3]); ok('post office: a collected message shows Collected and the code entered', /Collected/.test(h) && /ABCD-EFGH/.test(h) && !/id="cc"/.test(h));
      T.set('role', 'p'); const lh = pm.map(x => card(x)).join(''); T.set('role', 's'); ok('post office: the sender names are listed on the left', /Dev/.test(lh) && /Priya/.test(lh) && /Ravi/.test(lh));
    }
    // ---- forgot / reset password through the page
    logout(); T.set('role', 's'); T.set('reg', false); setMode(); val({ le: 'r@x.com', lw: '' }); mails.length = 0;
    await showForgot(); await sleep(300); const code = (mails.find(m => m.to === 'r@x.com') || { text: '' }).text.match(/\b(\d{6})\b/);
    ok('forgot password shows the code screen and emails a code', !$('fgBox').classList.contains('hide') && $('lmain').classList.contains('hide') && !!code);
    val({ fcode: '12', fpw: 'new-password-1' }); await doReset(); ok('a short code is explained', /6 digits/.test($('ferr').textContent) && /8 digits/.test($('ferr').textContent));
    val({ fcode: code[1], fpw: 'abc' }); await doReset(); ok('a weak new password is explained', /at least 8/.test($('ferr').textContent));
    val({ fcode: code[1], fpw: 'new-password-1' }); await doReset(); ok('password changed and the login form returns', !$('lmain').classList.contains('hide') && /Password changed/.test($('toast').textContent));
    val({ lw: 'password-one' }); await doLogin(); ok('old password is refused with a hint', /Wrong email or password/.test($('lerr').textContent) && /Forgot password/.test($('lerr').textContent));
    val({ lw: 'new-password-1' }); await doLogin(); ok('new password logs in', !!T.st().token);
    // ---- session restore after a page refresh
    const saved = sessionStorage.getItem('sfax-s'); ok('session survives a refresh (saved in the tab)', !!saved && JSON.parse(saved).token === T.st().token);
    // ---- post office: no email on file -> support code, and adding an email
    logout(); T.set('role', 'p'); T.set('reg', false); setMode(); ok('post office login explains the support code', !$('fgHelp').classList.contains('hide'));
    val({ lp: '500016', lw: 'po-password-1' }); await doLogin(); await loadMe(); ok('post office sees the (masked) recovery email it registered with', !!T.st().poMe && T.st().poMe.hasEmail === true && /^p\*\*\*@x\.com$/.test(T.st().poMe.email));
    val({ pe: 'new@x.com', ppw: 'wrong-pass-123' }); await saveEmail(); ok('changing the email needs the right password', /not correct/.test($('perr').textContent));
    val({ pe: 'new@x.com', ppw: 'po-password-1' }); await saveEmail(); ok('recovery email saved', T.st().poMe.hasEmail === true && /n\*\*\*@x\.com/.test(T.st().poMe.email));
    logout(); T.set('role', 'p'); setMode(); val({ lp: '500016' }); await showForgot(); ok('post office forgot screen mentions the support code', /8-digit/.test($('fgInfo').textContent));
    // ---- site info fills the contact section
    loadSite({ org: 'SFAX Team', email: 'help@x.com', phone: '+91 99999 99999', mail: true }); ok('contact section appears when support details are set', !$('contact').classList.contains('hide') && $('ftOrg').textContent === 'SFAX Team');
    // ---- unreachable server gives a clear message
    const sf = globalThis.fetch; globalThis.fetch = () => Promise.reject(new TypeError('failed')); let msg = ''; try { await api('/api/site-info'); } catch (e) { msg = e.message; } globalThis.fetch = sf; ok('server down: friendly message with wake-up hint', /Cannot reach SFAX/.test(msg) && /wake up/.test(msg));
  } catch (e) { console.log('ERROR', e); fails++; }
  logout(); srv.kill(); mailSrv.close(); console.log(fails ? '\n' + fails + ' check(s) FAILED' : '\nAll checks passed'); process.exit(fails ? 1 : 0);
})();

/* Controlled Darkroom publishing test, against the real GitHub test branch.
 * Serves the test copy (Formless-User-Prompt-Studies, branch darkroom-publish-test) locally and drives it in Chromium.
 * Every GitHub API request the page makes is forwarded through `gh api` ONLY if it is addressed to
 * obscuraexmachina999/formless-user-prompt-studies and, for branch refs, only to darkroom-publish-test.
 * Anything else is refused and recorded as a violation. The page holds a dummy token; it never sees a real one.
 * Usage: node live-test.js <test-copy-dir> <playwright-dir> <inputs-dir> <out-dir> */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), { execFileSync, spawnSync } = require('child_process');
const [ROOT, PW, IN, OUT] = process.argv.slice(2);
const { chromium } = require(path.join(PW, 'node_modules/playwright'));
const OWNER_REPO = 'obscuraexmachina999/formless-user-prompt-studies', BRANCH = 'darkroom-publish-test';
const ALLOWED = `/repos/${OWNER_REPO}`;
const log = [], violations = [], results = [];
let failNextBlob = 0, raceOnPatch = null;
const note = (ok, name, detail = '') => { results.push({ ok, name, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const check = (cond, name, detail) => { note(!!cond, name, detail); if (!cond) throw new Error(`check failed: ${name}`); };

/* ---------- GitHub, through gh (the session's own access) ---------- */
function ghRaw(method, p, body) {
  const args = ['api', '-i', '-X', method, p];
  if (body != null) args.push('--input', '-');
  const r = spawnSync('gh', args, { input: body != null ? body : undefined, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
  const out = r.stdout || '';
  const split = out.search(/\r?\n\r?\n/);
  const head = split >= 0 ? out.slice(0, split) : out, text = split >= 0 ? out.slice(split).replace(/^\r?\n\r?\n/, '') : '';
  const status = +((head.match(/^HTTP\/[\d.]+ (\d{3})/) || [])[1] || 0);
  return { status: status || (r.status === 0 ? 200 : 502), text };
}
const ghJson = (method, p, body) => { const r = ghRaw(method, p, body == null ? null : JSON.stringify(body)); if (r.status >= 300) throw new Error(`${method} ${p}: ${r.status} ${r.text.slice(0, 200)}`); return r.text ? JSON.parse(r.text) : null; };
const headSha = () => ghJson('GET', `/repos/${OWNER_REPO}/git/ref/heads/${BRANCH}`).object.sha;
const fileAt = (f, ref) => { const r = ghJson('GET', `/repos/${OWNER_REPO}/contents/${f}?ref=${ref}`); return { sha: r.sha, text: Buffer.from(r.content, 'base64').toString('utf8') }; };
const blobBytes = (f, ref) => { const r = ghJson('GET', `/repos/${OWNER_REPO}/contents/${f}?ref=${ref}`); const b = ghJson('GET', `/repos/${OWNER_REPO}/git/blobs/${r.sha}`); return Buffer.from(b.content, 'base64'); };
/** Someone else commits to the test branch (the "live site" changes during a review). */
function externalCommit(f, edit, message, wait = true) {
  const head = headSha(); ensure(head);
  const next = edit(fileAt(f, head).text);
  const idx = path.join(OUT, `index-ext-${Date.now()}`), env = { ...process.env, GIT_INDEX_FILE: idx };
  git(['read-tree', head], { env });
  git(['update-index', '--add', '--cacheinfo', `100644,${git(['hash-object', '-w', '--stdin'], { input: next })},${f}`], { env });
  const tree = git(['write-tree'], { env }); fs.rmSync(idx, { force: true });
  const sha = git(['commit-tree', tree, '-p', head, '-m', message], { env: { ...process.env, ...ID } });
  git(['push', '-q', 'origin', `${sha}:refs/heads/${BRANCH}`]);
  if (wait) for (let i = 0; i < 60 && headSha() !== sha; i++) execFileSync('sleep', ['1']);   // until GitHub's REST API shows it
  return sha;
}
/* ---------- writes: this environment's GitHub connection refuses REST writes to git data (blobs, trees, commits, refs)
 * and allows only `git push`. So the four write calls are carried out with git here, one to one, and the branch is
 * updated with a real, never-forced `git push`: GitHub itself refuses a push that is not a fast-forward, which is
 * answered with the same 422 the REST API gives. Reads still come from GitHub's REST API. ---------- */
const git = (args, opts = {}) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts }).trim();
const ensure = sha => { try { git(['cat-file', '-e', sha]); } catch (e) { git(['fetch', '-q', 'origin', BRANCH]); } };
const ID = { GIT_AUTHOR_NAME: 'Darkroom publishing test', GIT_AUTHOR_EMAIL: 'noreply@anthropic.com', GIT_COMMITTER_NAME: 'Darkroom publishing test', GIT_COMMITTER_EMAIL: 'noreply@anthropic.com' };
function emulate(m, p, body) {
  const j = body ? JSON.parse(body) : {};
  if (m === 'POST' && p.endsWith('/git/blobs')) {
    const sha = git(['hash-object', '-w', '--stdin'], { input: Buffer.from(j.content, j.encoding === 'base64' ? 'base64' : 'utf8') });
    return { status: 201, text: JSON.stringify({ sha }) };
  }
  if (m === 'POST' && p.endsWith('/git/trees')) {
    const idx = path.join(OUT, `index-${Date.now()}`), env = { ...process.env, GIT_INDEX_FILE: idx };
    const baseCommit = j.base_tree; ensure(baseCommit);
    git(['read-tree', j.base_tree], { env });
    for (const e of j.tree) {
      const sha = e.content != null ? git(['hash-object', '-w', '--stdin'], { input: e.content }) : e.sha;
      git(['update-index', '--add', '--cacheinfo', `${e.mode},${sha},${e.path}`], { env });
    }
    const sha = git(['write-tree'], { env }); fs.rmSync(idx, { force: true });
    return { status: 201, text: JSON.stringify({ sha }) };
  }
  if (m === 'POST' && p.endsWith('/git/commits')) {
    j.parents.forEach(ensure);
    const sha = git(['commit-tree', j.tree, ...j.parents.flatMap(x => ['-p', x]), '-m', j.message], { env: { ...process.env, ...ID } });
    return { status: 201, text: JSON.stringify({ sha }) };
  }
  if (m === 'PATCH' && p.endsWith(`/git/refs/heads/${BRANCH}`)) {
    if (j.force) return { status: 400, text: '{"message":"the test harness never forces"}' };
    if (raceOnPatch) { const f = raceOnPatch; raceOnPatch = null; f(); }   // another commit lands at the last moment
    const r = spawnSync('git', ['-C', ROOT, 'push', '-q', 'origin', `${j.sha}:refs/heads/${BRANCH}`], { encoding: 'utf8' });
    if (r.status !== 0) return /non-fast-forward|fetch first|rejected/.test(r.stderr) ? { status: 422, text: '{"message":"Update is not a fast forward"}' } : { status: 502, text: JSON.stringify({ message: r.stderr.slice(0, 300) }) };
    return { status: 200, text: JSON.stringify({ object: { sha: j.sha } }) };
  }
  return null;
}

/** The served copy follows the branch, as GitHub Pages would after a deploy. */
function syncCheckout() { execFileSync('git', ['-C', ROOT, 'pull', '-q', '--ff-only', 'origin', BRANCH]); }

async function forward(route) {
  const req = route.request(), u = new URL(req.url()), p = u.pathname + u.search, m = req.method();
  const allowed = u.hostname === 'api.github.com' && (u.pathname === ALLOWED || u.pathname.startsWith(`${ALLOWED}/`))
    && !(/\/git\/refs?\/heads\//.test(u.pathname) && !u.pathname.endsWith(`/heads/${BRANCH}`));
  if (!allowed) { violations.push(`${m} ${u.href}`); return route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"blocked by test harness"}' }); }
  if (m === 'POST' && u.pathname.endsWith('/git/blobs') && failNextBlob) { failNextBlob--; log.push(`${m} ${p} -> 500 (injected)`); return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"injected failure"}' }); }
  const r = m === 'GET' ? ghRaw(m, p, null) : (emulate(m, u.pathname, req.postData()) || { status: 405, text: '{"message":"write not handled by the test harness"}' });
  log.push(`${m} ${p} -> ${r.status}${m === 'GET' ? '' : ' (git)'}`);
  return route.fulfill({ status: r.status, contentType: 'application/json', body: r.text || '' });
}

/* ---------- the local copy of the site ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
function serve() {
  return new Promise(res => {
    const s = http.createServer((q, r) => {
      let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, path.normalize(p));
      if (!f.startsWith(ROOT) || /[\\/]\.git/.test(f)) { r.writeHead(403); return r.end(); }
      fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); r.end(b); });
    });
    s.listen(0, '127.0.0.1', () => res(s));
  });
}

/* ---------- page helpers ---------- */
const PATH = 'data/darkroom.json', EXT_ID = `synthetic-external-edit-${Date.now().toString(36)}`;
const draft = page => page.evaluate(p => (PageEdit.draftOf(p) || { data: null }).data, PATH);
async function openWorkspace(page, base) {
  await page.goto(`${base}#darkroom`); await page.click('#darkroomManage');
  await page.waitForSelector('#darkroomEditor .pe-form', { timeout: 60000 });
}
async function importFiles(page, category, names) {
  await page.evaluate(() => { document.querySelector('#darkroomImportStatus').textContent = ''; });
  await page.selectOption('#darkroomCategory', category);
  await page.setInputFiles('#darkroomFiles', names.map(n => path.join(IN, n)));
  await page.click('#darkroomImport');
  await page.waitForFunction(() => /imported privately|Not saved/.test(document.querySelector('#darkroomImportStatus').textContent), null, { timeout: 60000 });
  return page.textContent('#darkroomImportStatus');
}
async function openReview(page, base) {
  await page.goto(`${base}#import`); await page.click('#ownerPublishBtn');
  await page.waitForSelector('#publishReview[open]', { timeout: 120000 });
  for (const x of await page.$$('#prBody input[data-pr-file]')) {
    const name = await x.evaluate(n => n.closest('li').querySelector('strong').textContent);
    if (name === 'darkroom.json') { if (!(await x.isChecked())) await x.check(); } else if (await x.isChecked()) await x.uncheck();
  }
  for (const x of await page.$$('#prBody input[data-pr-entry]')) if (await x.isChecked()) await x.uncheck();
}
async function go(page) {
  await page.evaluate(() => { document.querySelector('#ownerStatus').textContent = ''; });
  await page.click('#prGo');
  await page.waitForFunction(() => /Published|Nothing was published|Could not publish/.test(document.querySelector('#ownerStatus').textContent), null, { timeout: 180000 });
  return page.textContent('#ownerStatus');
}
const metaLeaks = file => {
  const t = execFileSync('exiftool', ['-a', '-G1', '-s', file], { encoding: 'utf8' });
  return { all: t, leaks: /PLANTED|TESTMAKE|TESTMODEL|GPS|DateTimeOriginal/i.test(t), exifGroups: t.split('\n').filter(l => /^\[(IFD0|ExifIFD|GPS|XMP[-\w]*|IPTC|Photoshop)\]/.test(l)) };
};

(async () => {
  const server = await serve(), base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('https://api.github.com/**', forward);
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|api\.github\.com)/, r => r.fulfill({ status: 204, body: '' }));   // nothing else leaves
  await ctx.addInitScript(() => { if (top !== window) return; localStorage.setItem('fitm.owner.on', '1'); sessionStorage.setItem('fitm.owner.token', `github_pat_TESTHARNESS${'x'.repeat(30)}`); });
  const page = await ctx.newPage(); page.on('dialog', d => d.accept());
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  let ok = true;
  try {
    check(fs.readFileSync(path.join(ROOT, 'js/owner.js'), 'utf8').includes(`REPO = '${OWNER_REPO}', BRANCH = '${BRANCH}'`), 'test copy: the owner module points only at the test repository and branch');
    syncCheckout();
    const start = headSha(); note(true, 'test branch head at start', start.slice(0, 7));
    check(git(['rev-parse', 'HEAD']) === start, 'the served copy matches the test branch head');
    const liveBefore = JSON.parse(fs.readFileSync(path.join(ROOT, PATH), 'utf8')).records.length;

    /* 1. photo publishing, metadata removal, draft preservation during the review */
    await openWorkspace(page, base);
    check(await page.evaluate(() => Darkroom.photoUploads === true), 'photo uploads are on in the cleared code');
    const st1 = await importFiles(page, 'gallery', ['synthetic-test-photo-1.jpg', 'synthetic-test-photo-2.png', 'synthetic-test-note-a.md']);
    check(/3 record\(s\) imported privately/.test(st1), 'import: two photographs and a note become three private draft records', st1.trim());
    let d = await draft(page);
    const added = d.records.slice(liveBefore);
    check(added.filter(r => /^data:image\/jpeg;base64,/.test(r.image)).length === 2, 'import: both photographs re-encoded to JPEG in the draft (PNG included)');
    check(added.filter(r => r.asset).every(r => /^assets\/darkroom\/[0-9a-f-]{36}\.jpg$/.test(r.asset)), 'import: asset paths are random names, not the file names');
    check(headSha() === start, 'import: nothing was sent to GitHub by importing');
    const noteRec = added.find(r => !r.image);
    await openReview(page, base);
    check(await page.$$eval('.pr-photos li', l => l.length) === 2, 'review: lists the two photographs to be sent');
    // Another tab renames the note while the review is open.
    const page2 = await ctx.newPage(); page2.on('dialog', x => x.accept());
    await openWorkspace(page2, base);
    const idx = (await draft(page2)).records.findIndex(r => r.id === noteRec.id);
    await page2.click(`#darkroomEditor details[data-pe-item="records.${idx}"] > summary`);
    await page2.fill(`#darkroomEditor [data-pe-f="records.${idx}.title"]`, 'Synthetic test note A (renamed in another tab)');
    await page2.locator(`#darkroomEditor [data-pe-f="records.${idx}.title"]`).dispatchEvent('change');
    await page2.waitForFunction(([p, id]) => PageEdit.draftOf(p).data.records.find(r => r.id === id).title.includes('renamed'), [PATH, noteRec.id]);
    await page2.close();
    const s1 = await go(page);
    check(/^Published \(/.test(s1), 'publish 1: published to the test branch', s1.trim());
    const c1 = headSha();
    check(c1 !== start, 'publish 1: the test branch moved', `${start.slice(0, 7)} → ${c1.slice(0, 7)}`);
    const commit1 = ghJson('GET', `/repos/${OWNER_REPO}/commits/${c1}`);
    check(commit1.parents.length === 1 && commit1.parents[0].sha === start, 'publish 1: one commit, built on the branch head');
    const files1 = commit1.files.map(f => f.filename).sort();
    check(files1.length === 3 && files1.includes(PATH) && files1.filter(f => /^assets\/darkroom\/[0-9a-f-]{36}\.jpg$/.test(f)).length === 2, 'publish 1: the commit holds darkroom.json and exactly the two photographs', files1.join(', '));
    const pub1 = JSON.parse(fileAt(PATH, c1).text);
    const pubAdded = pub1.records.slice(liveBefore);
    check(pub1.records.length === liveBefore + 3, 'publish 1: three records added, the existing ones kept');
    check(pubAdded.filter(r => r.image).every(r => files1.includes(r.image)) && pubAdded.every(r => !('asset' in r) && !/^data:/.test(r.image)), 'publish 1: records point at their committed photographs; no inline copies or draft fields');
    check(pubAdded.find(r => r.id === noteRec.id).title === noteRec.title, 'draft preservation: the published note has the title that was reviewed');
    d = await draft(page);
    check(d && d.records.find(r => r.id === noteRec.id).title.includes('renamed'), 'draft preservation: the rename made in another tab during the review is kept as an unpublished draft change');
    check(d.records.every(r => !/^data:/.test(r.image || '')), 'draft preservation: published photographs are referenced, not kept inline, in the draft');
    // metadata removal: inspect the files exactly as committed
    for (const f of files1.filter(x => x.startsWith('assets/'))) {
      const local = path.join(OUT, path.basename(f));
      fs.writeFileSync(local, blobBytes(f, c1));
      const m = metaLeaks(local);
      const size = execFileSync('identify', ['-format', '%wx%h %m', local], { encoding: 'utf8' });
      check(!m.leaks && !m.exifGroups.length, `metadata removal: ${path.basename(f)} carries no camera, GPS, date, artist, XMP or comment data`, size);
      check(/JPEG$/.test(size) && Math.max(...size.split(' ')[0].split('x').map(Number)) <= 1600, `photo: ${path.basename(f)} is a JPEG of at most 1600 px`, size);
    }
    syncCheckout();

    /* 2. failed upload, then recovery */
    await openWorkspace(page, base);
    const st2 = await importFiles(page, 'studies', ['synthetic-test-photo-3.jpg']);
    check(/1 record\(s\) imported privately/.test(st2), 'import: a third photograph', st2.trim());
    await openReview(page, base);
    failNextBlob = 1;
    const s2 = await go(page);
    check(/Could not publish/.test(s2), 'failed upload: the photo upload fails and the owner is told', s2.trim());
    check(headSha() === c1, 'failed upload: the test branch did not move (no partial commit)');
    d = await draft(page);
    check(d.records.some(r => /^data:image\/jpeg/.test(r.image || '') && r.asset), 'failed upload: the photograph is still in the draft, ready to retry');
    check(d.records.some(r => (r.title || '').includes('renamed')), 'failed upload: earlier unpublished work is still in the draft');
    check(await page.locator('#publishReview[open]').count() === 1, 'failed upload: the review stays open to try again');
    const s2b = await go(page);
    check(/^Published \(/.test(s2b), 'recovery: pressing publish again succeeds', s2b.trim());
    const c2 = headSha();
    const commit2 = ghJson('GET', `/repos/${OWNER_REPO}/commits/${c2}`);
    check(commit2.parents[0].sha === c1 && commit2.files.filter(f => f.filename.startsWith('assets/darkroom/')).length === 1, 'recovery: one commit on top, with the one new photograph');
    const pub2 = JSON.parse(fileAt(PATH, c2).text);
    check(pub2.records.some(r => (r.title || '').includes('renamed')), 'recovery: the earlier rename went out with it');
    const p3 = commit2.files.find(f => f.filename.startsWith('assets/darkroom/')).filename;
    fs.writeFileSync(path.join(OUT, path.basename(p3)), blobBytes(p3, c2));
    check(!metaLeaks(path.join(OUT, path.basename(p3))).leaks, 'metadata removal: the third photograph carries no planted metadata');
    syncCheckout();

    /* 3. conflict: the archive changes on the branch while the review is open */
    await openWorkspace(page, base);
    await page.selectOption('#darkroomCategory', 'field');
    await page.evaluate(() => { document.querySelector('#darkroomImportStatus').textContent = ''; });
    await page.fill('#darkroomPaste', '# Synthetic test note B\n\nPlaceholder for the conflict check.');
    await page.click('#darkroomImport'); await page.waitForFunction(() => /imported privately/.test(document.querySelector('#darkroomImportStatus').textContent));
    await openReview(page, base);
    const ext = externalCommit(PATH, t => { const j = JSON.parse(t); j.records.push({ id: EXT_ID, category: 'experiments', collaborator: '', title: 'Synthetic external edit (made during the review)', body: 'Placeholder.', date: '', source: '', series: '', image: '' }); return JSON.stringify(j, null, 2) + '\n'; }, 'Test harness: a change to the archive made elsewhere during the review (synthetic)');
    const s3 = await go(page);
    check(/Nothing was published: darkroom\.json changed/.test(s3), 'conflict: publishing is refused when the archive changed after the review started', s3.trim());
    check(headSha() === ext, 'conflict: the other change was not overwritten (branch still at it)');
    d = await draft(page);
    check(d.records.some(r => r.title === 'Synthetic test note B'), 'conflict: the unpublished note is still in the draft');
    await openReview(page, base);
    const s3b = await go(page);
    check(/^Published \(/.test(s3b), 'conflict: reviewing again against the newer version and publishing succeeds', s3b.trim());
    const c3 = headSha();
    const pub3 = JSON.parse(fileAt(PATH, c3).text);
    check(pub3.records.some(r => r.id === EXT_ID) && pub3.records.some(r => r.title === 'Synthetic test note B'), 'conflict: both the other change and this browser\'s note are in the result');
    check(ghJson('GET', `/repos/${OWNER_REPO}/commits/${c3}`).parents[0].sha === ext, 'conflict: the new commit builds on the other change');
    syncCheckout();

    /* 4. a change to a different file during the review: published on top of it, nothing lost */
    await openWorkspace(page, base);
    await page.selectOption('#darkroomCategory', 'field');
    await page.evaluate(() => { document.querySelector('#darkroomImportStatus').textContent = ''; });
    await page.fill('#darkroomPaste', '# Synthetic test note C\n\nPlaceholder for the concurrent-change check.');
    await page.click('#darkroomImport'); await page.waitForFunction(() => /imported privately/.test(document.querySelector('#darkroomImportStatus').textContent));
    await openReview(page, base);
    const ext2 = externalCommit('TEST-README.md', t => t + '\n<!-- synthetic concurrent change made during the review -->\n', 'Test harness: an unrelated change made elsewhere during the review (synthetic)');
    const s4 = await go(page);
    check(/^Published \(/.test(s4), 'concurrent change to another file: publishing goes ahead', s4.trim());
    const c4 = headSha();
    check(ghJson('GET', `/repos/${OWNER_REPO}/commits/${c4}`).parents[0].sha === ext2, 'concurrent change: built on top of it');
    check(fileAt('TEST-README.md', c4).text.includes('synthetic concurrent change'), 'concurrent change: the other change is kept');
    syncCheckout();

    /* 5. last-moment race: another commit lands between the checks and the branch update */
    const before5 = headSha();
    await openWorkspace(page, base);
    await page.evaluate(() => { document.querySelector('#darkroomImportStatus').textContent = ''; });
    await page.selectOption('#darkroomCategory', 'field');
    await page.fill('#darkroomPaste', '# Synthetic test note D\n\nPlaceholder for the last-moment race check.');
    await page.click('#darkroomImport'); await page.waitForFunction(() => /imported privately/.test(document.querySelector('#darkroomImportStatus').textContent));
    await openReview(page, base);
    let raced = '';
    raceOnPatch = () => { raced = externalCommit('TEST-README.md', t => t + '<!-- synthetic last-moment change -->\n', 'Test harness: a change landing at the last moment (synthetic)', false); };
    const s5 = await go(page);
    check(/Nothing was published: the live site changed while you were publishing/.test(s5), 'race: GitHub refuses the branch update (not a fast-forward) and nothing is published', s5.trim());
    check(raced && headSha() === raced && raced !== before5, 'race: the branch holds the other change, not an overwrite');
    check((await draft(page)).records.some(r => r.title === 'Synthetic test note D'), 'race: the unpublished note is still in the draft');
    await openReview(page, base);
    const s5b = await go(page);
    check(/^Published \(/.test(s5b), 'race: publishing again succeeds', s5b.trim());
    const c5 = headSha();
    check(ghJson('GET', `/repos/${OWNER_REPO}/commits/${c5}`).parents[0].sha === raced && JSON.parse(fileAt(PATH, c5).text).records.some(r => r.title === 'Synthetic test note D') && fileAt('TEST-README.md', c5).text.includes('last-moment'), 'race: the result has both changes');
    syncCheckout();

    check(!errors.length, 'no script errors on the page', errors.join(' | '));
  } catch (e) { ok = false; console.log(`STOPPED: ${e.message}`); }
  note(!violations.length, 'isolation: no request went anywhere but the test repository and branch', violations.join(' | ') || 'none');
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ ok: ok && results.every(r => r.ok), results, violations, requests: log }, null, 2));
  await browser.close(); server.close();
  console.log(`\n${results.filter(r => r.ok).length} passed, ${results.filter(r => !r.ok).length} failed; ${log.length} GitHub requests forwarded, ${violations.length} blocked`);
  process.exit(ok && results.every(r => r.ok) ? 0 : 1);
})();

// Runs the real omnisearch.js in jsdom against a fake server. JQUERY=<path> tests another jQuery build,
// for example Unraid's own: /usr/local/emhttp/webGui/javascript/dynamix.js
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const JQ = process.env.JQUERY || require.resolve('jquery/dist/jquery.js');
const PLUGIN = path.join(__dirname, '../src');
const OMNI = path.join(PLUGIN, 'javascript/omnisearch.js');
const EN = JSON.parse(fs.readFileSync(path.join(__dirname, '../translations/en_US.json'), 'utf8'));
const STRINGS = Object.assign({}, ...Object.entries(EN).filter(([section]) => section !== 'help').map(([, keys]) => keys));

let pass = 0, fail = 0;
const ok = (cond, msg) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)}`);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

function boot({ cache, recent, cfg = {} } = {}) {
  const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'http://tower.local/Dashboard', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  if (cache) w.localStorage.setItem('omnisearch.index.v1', JSON.stringify(cache));
  if (recent) w.localStorage.setItem('omnisearch.recent', JSON.stringify(recent));
  w.requestIdleCallback = fn => w.setTimeout(fn, 0);
  w.eval(fs.readFileSync(JQ, 'utf8'));
  const $ = w.jQuery;
  // Every request waits until the test answers it.
  const server = { index: [], favGets: [], posts: [] };
  $.getJSON = url => { const d = $.Deferred(); (url === '/idx' ? server.index : server.favGets).push(d); return d.promise(); };
  $.post = (url, data) => { const d = $.Deferred(); server.posts.push({ url, data, d }); return d.promise(); };
  w.opened = []; w.open = url => w.opened.push(url);
  w.confirmAnswer = true; w.confirm = () => w.confirmAnswer;
  w.omnisearchConfig = Object.assign({ hotkey: 'ctrl+space', index: '/idx', favorites: true, recent: true, order: ['favorites', 'recent'], strings: STRINGS }, cfg);
  w.eval(fs.readFileSync(OMNI, 'utf8'));
  const q = sel => w.document.querySelector(sel);
  const t = {
    w, $, server,
    titles: () => [...w.document.querySelectorAll('#omnisearch .omni-item .omni-title')].map(e => e.textContent),
    selected: () => (q('#omnisearch .omni-item.omni-selected .omni-title') || {}).textContent,
    status: () => q('#omnisearch .omni-status').textContent,
    cached: () => JSON.parse(w.localStorage.getItem('omnisearch.index.v1') || 'null'),
    key: (k, extra = {}) => q('#omnisearch .omni-input').dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true }, extra))),
    type: text => { const i = q('#omnisearch .omni-input'); i.value = text; i.dispatchEvent(new w.Event('input', { bubbles: true })); },
    star: i => w.document.querySelectorAll('#omnisearch .omni-star')[i].dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true })),
    // jQuery 3 runs .then() callbacks asynchronously.
    settle: () => new Promise(r => w.setTimeout(() => w.setTimeout(r, 0), 0)),
  };
  t.answer = async (d, body) => { d.resolve(body); await t.settle(); };
  t.refuse = async (d, status, body) => { d.reject({ status, responseText: body ? JSON.stringify(body) : '' }); await t.settle(); };
  return t;
}
const item = (id, title, extra = {}) => Object.assign({ type: id.split(':')[0], id, title, subtitle: '', icon: 'fa-file-o', url: '/x', actions: [{ id: 'open', label: 'Open' }] }, extra);
const CT_ACTIONS = [{ id: 'webui', label: 'Open WebUI' }, { id: 'logs', label: 'Logs' }, { id: 'restart', label: 'Restart' }, { id: 'stop', label: 'Stop' }];
const ITEMS = [item('container:plex', 'plex', { state: 'running', cid: 'abc123', url: 'http://p', actions: CT_ACTIONS }),
               item('container:sonarr', 'sonarr'), item('page:SMB', 'SMB'), item('page:Shares', 'Shares')];
const index = (favorites, extra = {}) => Object.assign({ items: ITEMS, favorites, failed: [], unavailable: [] }, extra);

/* cache and refresh */

test('open draws from the cache at once and refreshes in the background', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex', 'page:SMB'] } });
  t.w.omnisearch.open();
  eq(t.titles(), ['plex', 'SMB'], 'favorites from the cache');
  ok(!/Wait/.test(t.status()), 'no Wait message');
  ok(t.server.index.length === 1, 'one background refresh');
});

test('refresh redraws changes and keeps the selection on the same item', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex', 'page:SMB'] } });
  t.w.omnisearch.open();
  t.key('ArrowDown');
  const fresh = ITEMS.map(i => i.id === 'container:plex' ? Object.assign({}, i, { state: 'stopped' }) : i);
  await t.answer(t.server.index[0], index(['container:sonarr', 'container:plex', 'page:SMB'], { items: fresh }));
  eq(t.titles(), ['sonarr', 'plex', 'SMB'], 'list after refresh');
  eq(t.selected(), 'SMB', 'selection');
  ok(!!t.w.document.querySelector('#omnisearch .omni-state.omni-state-stopped'), 'state class updated');
  eq(t.cached().favorites.length, 3, 'cache updated');
});

test('no cache: Wait message, then the list', async () => {
  const t = boot();
  t.w.omnisearch.open();
  ok(/Wait/.test(t.status()), 'Wait message');
  await t.answer(t.server.index[0], index(['page:Shares']));
  eq(t.titles(), ['Shares'], 'list');
  ok(!/Wait/.test(t.status()), 'Wait cleared');
});

test('a failed source keeps its cached items', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  await t.answer(t.server.index[0], index([], { items: ITEMS.filter(i => i.type === 'page'), failed: ['container'] }));
  ok(/cannot update some items/.test(t.status()), 'message: ' + t.status());
  t.type('plex');
  eq(t.titles(), ['plex'], 'cached container still found');
  eq(t.cached().items.length, 4, 'cache keeps it');
});

test('Docker stopped: a container favorite says so', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex'] } });
  t.w.omnisearch.open();
  await t.answer(t.server.index[0], index(['container:plex'], { items: ITEMS.filter(i => i.type === 'page'), unavailable: ['container'] }));
  eq(t.w.document.querySelector('#omnisearch .omni-sub').textContent, 'Docker is not running.', 'subtitle');
});

test('an unreadable favorites file keeps the shown favorites and reports the error', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] } });
  t.w.omnisearch.open();
  await t.answer(t.server.index[0], index(null, { favoritesError: 'Omnisearch cannot read the favorites file X.' }));
  eq(t.titles(), ['SMB'], 'favorites kept');
  ok(/cannot read the favorites/.test(t.status()), 'error shown');
});

test('a failed refresh with a cache says the list is the saved one', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] } });
  const warn = console.warn; console.warn = () => {};
  t.w.omnisearch.open();
  await t.refuse(t.server.index[0], 502);
  console.warn = warn;
  eq(t.titles(), ['SMB'], 'list kept');
  ok(/saved list/.test(t.status()), 'message: ' + t.status());
});

test('no cache and a failed request: says the list cannot load', async () => {
  const t = boot();
  await t.settle();   // the page-load prefill starts the request; open shares it
  const warn = console.warn; console.warn = () => {};
  t.w.omnisearch.open();
  await t.refuse(t.server.index[0], 502);
  console.warn = warn;
  ok(/cannot load the search list/.test(t.status()), 'message: ' + t.status());
});

/* first-load prefill */

test('prefill: no cache fills it once after page load, then the first open is instant', async () => {
  const t = boot();
  ok(t.server.index.length === 0, 'waits until idle');
  await t.settle();
  ok(t.server.index.length === 1, 'one prefill request');
  await t.answer(t.server.index[0], index(['page:SMB']));
  ok(t.cached() && t.cached().items.length === 4, 'cache written');
  t.w.omnisearch.open();
  ok(t.titles()[0] === 'SMB' && !/Wait/.test(t.status()), 'first open instant');
  ok(t.server.index.length === 2, 'open still refreshes');
});

test('prefill: nothing is fetched on page load with a cache', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  await t.settle();
  ok(t.server.index.length === 0, 'no request');
});

test('prefill: open during the prefill shares the request', async () => {
  const t = boot();
  await t.settle();
  t.w.omnisearch.open();
  ok(t.server.index.length === 1, 'one request');
  ok(/Wait/.test(t.status()), 'Wait message');
  await t.answer(t.server.index[0], index(['page:Shares']));
  eq(t.titles(), ['Shares'], 'list drawn');
});

/* favorites */

test('star: optimistic, then the server list', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] } });
  t.w.omnisearch.open();
  t.type('plex'); t.star(0);
  ok(t.w.document.querySelector('#omnisearch .omni-star').classList.contains('omni-star-on'), 'on at once');
  eq(t.server.posts[0].data, { action: 'add', id: 'container:plex' }, 'request');
  await t.answer(t.server.posts[0].d, { favorites: ['page:SMB', 'container:plex'] });
  eq(t.cached().favorites, ['page:SMB', 'container:plex'], 'saved');
});

test('star: an {error} reply resyncs from the server and shows the message', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] } });
  t.w.omnisearch.open();
  t.star(0);
  eq(t.titles(), [], 'removed at once');
  await t.refuse(t.server.posts[0].d, 400, { error: 'The item is not valid.' });
  eq(t.status(), 'The item is not valid.', 'server message shown');
  ok(t.server.favGets.length === 1, 'resync request');
  await t.answer(t.server.favGets[0], { favorites: ['page:SMB'] });
  eq(t.titles(), ['SMB'], 'server list restored');
});

test('star: with two changes in flight, a failure of the first ends on the server list', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  t.type('s');
  const [a, b] = t.titles().map(title => ITEMS.find(i => i.title === title).id);
  t.star(0); t.star(1);
  eq(t.server.posts.map(p => p.data.id), [a, b], 'two requests');
  await t.refuse(t.server.posts[0].d, 500, { error: 'Omnisearch cannot save the favorites.' });
  ok(t.server.favGets.length === 0, 'no resync while a change is in flight');
  await t.answer(t.server.posts[1].d, { favorites: [b] });
  ok(t.server.favGets.length === 1, 'resync after the last change');
  await t.answer(t.server.favGets[0], { favorites: [b] });
  eq(t.cached().favorites, [b], 'final list is the server list');
});

test('star: if the save and the resync fail, the last confirmed list is shown and saved', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] } });
  const warn = console.warn; console.warn = () => {};
  t.w.omnisearch.open();
  t.star(0);
  eq(t.cached().favorites, [], 'the refused change was in the cache meanwhile');
  await t.refuse(t.server.posts[0].d, 500, { error: 'Omnisearch cannot save the favorites.' });
  await t.refuse(t.server.favGets[0], 502);
  console.warn = warn;
  eq(t.titles(), ['SMB'], 'shown list is the confirmed one');
  eq(t.cached().favorites, ['page:SMB'], 'and so is the cache');
  ok(/cannot save/.test(t.status()), 'the save error stays shown');
});

test('Alt+Down moves a favorite at once and keeps it selected', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:sonarr', 'container:plex'] } });
  t.w.omnisearch.open();
  t.key('ArrowDown', { altKey: true });
  eq(t.titles(), ['plex', 'sonarr'], 'moved');
  eq(t.selected(), 'sonarr', 'selection');
  eq(t.server.posts[0].data, { action: 'move', id: 'container:sonarr', dir: 'down' }, 'request');
});

test('a refresh during an unconfirmed change keeps the change', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex'] } });
  t.w.omnisearch.open();
  t.star(0);
  await t.answer(t.server.index[0], index(['container:plex']));
  ok(!t.cached().favorites.includes('container:plex'), 'local change kept');
});

test('Recent first: a moved favorite stays selected', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex', 'container:sonarr'] }, recent: ['page:SMB'], cfg: { order: ['recent', 'favorites'] } });
  t.w.omnisearch.open();
  eq(t.titles(), ['SMB', 'plex', 'sonarr'], 'order');
  t.key('ArrowDown'); t.key('ArrowDown', { altKey: true });
  eq(t.titles(), ['SMB', 'sonarr', 'plex'], 'moved');
  eq(t.selected(), 'plex', 'selection');
});

/* search, keys, actions, recent */

test('ranking: prefix, then substring, then fuzzy; containers first on ties', async () => {
  const many = [item('page:Shares', 'Shares'), item('page:UserShares', 'User Shares'), item('page:SysHealth', 'System Health Ares'),
                item('container:sharesync', 'sharesync'), ...Array.from({ length: 20 }, (_, i) => item('page:Share' + i, 'Share ' + i))];
  const t = boot({ cache: { items: many, favorites: [] } });
  t.w.omnisearch.open();
  t.type('shares');
  const r = t.titles();
  eq(r.slice(0, 2), ['sharesync', 'Shares'], 'container prefix boosted, then page prefix');
  ok(r.indexOf('User Shares') > r.indexOf('Shares'), 'substring after prefix');
  t.type('share');
  ok(t.titles().length === 12, 'capped at 12 results');
  t.type('shh');
  eq(t.titles(), ['System Health Ares'], 'fuzzy match on word starts');
});

test('hotkey: parse, format, record and trigger', async () => {
  const t = boot({ cfg: { hotkey: 'ctrl+shift+k' } });
  const os = t.w.omnisearch;
  eq(os.parseHotkey('Ctrl+Shift+K'), { code: 'keyk', ctrl: true, alt: false, shift: true, meta: false }, 'parse');
  eq(os.parseHotkey('cmd+slash').meta, true, 'cmd is meta');
  eq(os.formatHotkey('ctrl+space'), os.isMac ? '⌃ Ctrl + Space' : 'Ctrl + Space', 'format');
  eq(os.hotkeyFromEvent({ code: 'Digit5', altKey: true }), 'alt+5', 'record digit');
  eq(os.hotkeyFromEvent({ code: 'ShiftLeft', shiftKey: true }), null, 'modifier alone ignored');
  const press = extra => t.w.dispatchEvent(new t.w.KeyboardEvent('keydown', Object.assign({ code: 'KeyK', bubbles: true, cancelable: true }, extra)));
  press({ ctrlKey: true });
  ok(!t.w.document.getElementById('omnisearch'), 'Ctrl+K alone does not open');
  press({ ctrlKey: true, shiftKey: true });
  ok(t.w.document.getElementById('omnisearch').style.display !== 'none', 'Ctrl+Shift+K opens');
  press({ ctrlKey: true, shiftKey: true });
  ok(t.w.document.getElementById('omnisearch').style.display === 'none', 'pressed again closes');
});

test('container actions: restart posts the container id and refreshes; stop asks first', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  t.type('plex');
  t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  eq(t.server.posts[0].data, { action: 'restart', container: 'abc123' }, 'restart request');
  await t.answer(t.server.posts[0].d, { success: true });
  eq(t.status(), 'plex: The restart is complete.', 'status');
  await t.answer(t.server.index[0], index([]));
  ok(t.server.index.length === 2, 'a new refresh after the action, not the one from before it');
  await t.answer(t.server.index[1], index([]));
  t.w.confirmAnswer = false;
  t.key('ArrowRight'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  ok(t.server.posts.length === 1, 'stop not sent without confirmation');
});

test('container actions: a failed request says so', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  t.type('plex'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  await t.refuse(t.server.posts[0].d, 500);
  eq(t.status(), 'plex: The restart failed.', 'message');
});

test('container actions: an error message in "success" is shown', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  t.type('plex'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  await t.answer(t.server.posts[0].d, JSON.stringify({ success: 'Container is busy' }));
  eq(t.status(), 'plex: Container is busy', 'message');
});

test('recent: records opened items, leaves out favorites, Clear empties it', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] } });
  t.w.omnisearch.open();
  t.type('plex'); t.key('Enter');
  eq(t.w.opened, ['http://p'], 'WebUI opened');
  eq(JSON.parse(t.w.localStorage.getItem('omnisearch.recent')), ['container:plex'], 'recorded');
  t.w.omnisearch.open();
  eq(t.titles(), ['SMB', 'plex'], 'favorites, then recent');
  t.w.document.querySelector('#omnisearch .omni-clear').dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true }));
  eq(t.titles(), ['SMB'], 'cleared');
});

test('recent: a hidden list records nothing', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] }, cfg: { recent: false } });
  t.w.omnisearch.open();
  t.type('plex'); t.key('Enter');
  ok(t.w.localStorage.getItem('omnisearch.recent') === null, 'nothing stored');
});

test('ArrowRight on a row without actions keeps a valid action', async () => {
  const t = boot({ cache: { items: ITEMS.filter(i => i.id !== 'container:plex'), favorites: ['container:plex'] } });
  t.w.omnisearch.open();
  t.key('ArrowRight');
  await t.answer(t.server.index[0], index(['container:plex']));
  t.key('Enter');
  eq(t.w.opened, ['http://p'], 'Enter runs the first action once the item is back');
});

/* translation */

test('translated strings are used, with placeholders filled', async () => {
  const strings = Object.assign({}, STRINGS, { noResults: 'Keine Ergebnisse.', stopConfirm: 'Container %1 stoppen?', favorites: 'Favoriten' });
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] }, cfg: { strings } });
  t.w.omnisearch.open();
  eq(t.w.document.querySelector('#omnisearch .omni-section span').textContent, 'Favoriten', 'heading');
  t.type('zzzz');
  eq(t.status(), 'Keine Ergebnisse.', 'status');
  let asked; t.w.confirm = q => { asked = q; return false; };
  t.type('plex'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  eq(asked, 'Container plex stoppen?', 'confirm with placeholder');
});

test('a translated page title is also found by its English name', async () => {
  const t = boot({ cache: { items: [item('page:Shares', 'Freigaben', { en: 'Shares' })], favorites: [] } });
  t.w.omnisearch.open();
  t.type('shares');
  eq(t.titles(), ['Freigaben'], 'found');
});

test('every string key the script uses exists in en_US.json', async () => {
  const src = fs.readFileSync(OMNI, 'utf8');
  // Every whole-key literal in a t(...) call, also in a ternary; not the parts of a built key ('Wait' in action + 'Wait').
  // The arguments of each t( ... ) call, to its matching parenthesis.
  const calls = [...src.matchAll(/\bt\(/g)].map(m => {
    let depth = 1, i = m.index + m[0].length;
    for (; i < src.length && depth; i++) depth += src[i] === '(' ? 1 : src[i] === ')' ? -1 : 0;
    return src.slice(m.index + m[0].length, i - 1);
  });
  const used = calls.flatMap(args => [...args.matchAll(/(?<![+]\s*)'([A-Za-z]+)'(?!\s*\+)/g)].map(m => m[1]))
    .concat(...['start', 'stop', 'restart'].map(a => [a + 'Wait', a + 'Done', a + 'Failed']), 'running', 'stopped');
  eq(used.filter(k => !(k in STRINGS)), [], 'missing keys');
});

(async () => {
  for (const [name, fn] of tests) {
    console.log(`\n# ${name}`);
    try { await fn(); } catch (e) { fail++; console.log('FAIL threw: ' + e.stack); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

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
  if (cache) w.localStorage.setItem('omnisearch.index.v2', JSON.stringify(cache));
  if (recent) w.localStorage.setItem('omnisearch.recent', JSON.stringify(recent));
  w.requestIdleCallback = fn => w.setTimeout(fn, 0);
  w.eval(fs.readFileSync(JQ, 'utf8'));
  const $ = w.jQuery;
  // Every request waits until the test answers it.
  const server = { index: [], favGets: [], posts: [] };
  $.getJSON = url => { const d = $.Deferred(); (url === '/idx' ? server.index : server.favGets).push(d); return d.promise(); };
  $.post = (url, data) => { const d = $.Deferred(); server.posts.push({ url, data, d }); return d.promise(); };
  w.opened = []; w.open = url => { w.opened.push(url); return w.popupBlocked ? null : (w.popup = { location: {}, closed: false, close() { this.closed = true; } }); };
  w.terminals = []; w.openTerminal = (...args) => w.terminals.push(args);
  w.confirm = () => { throw new Error('the browser confirm() dialog was used'); };
  w.omnisearchConfig = Object.assign({ hotkey: 'ctrl+space', index: '/idx', favorites: true, recent: true, order: ['favorites', 'recent'], strings: STRINGS }, cfg);
  w.eval(fs.readFileSync(OMNI, 'utf8'));
  const q = sel => w.document.querySelector(sel);
  const t = {
    w, $, server,
    titles: () => [...w.document.querySelectorAll('#omni-overlay .omni-item .omni-title')].map(e => e.textContent),
    selected: () => (q('#omni-overlay .omni-item.omni-selected .omni-title') || {}).textContent,
    q,
    status: () => q('#omni-overlay .omni-status').textContent,
    // The confirm question in its row: [title line, subtitle line], or null.
    question: () => { const r = q('#omni-overlay .omni-asking'); return r && [...r.querySelectorAll('.omni-title, .omni-sub')].map(e => e.textContent); },
    cached: () => JSON.parse(w.localStorage.getItem('omnisearch.index.v2') || 'null'),
    key: (k, extra = {}) => q('#omni-overlay .omni-input').dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true }, extra))),
    type: text => { const i = q('#omni-overlay .omni-input'); i.value = text; i.dispatchEvent(new w.Event('input', { bubbles: true })); },
    star: i => w.document.querySelectorAll('#omni-overlay .omni-star')[i].dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true })),
    // jQuery 3 runs .then() callbacks asynchronously.
    settle: () => new Promise(r => w.setTimeout(() => w.setTimeout(r, 0), 0)),
  };
  t.answer = async (d, body) => { d.resolve(body); await t.settle(); };
  t.refuse = async (d, status, body) => { d.reject({ status, responseText: body ? JSON.stringify(body) : '' }); await t.settle(); };
  return t;
}
const item = (id, title, extra = {}) => Object.assign({ type: id.split(':')[0], id, title, subtitle: '', icon: 'fa-file-o', url: '/x', actions: [{ id: 'open', label: 'Open' }] }, extra);
const CT_ACTIONS = [{ id: 'webui', label: 'Open WebUI', url: 'http://p', newTab: true }, { id: 'logs', label: 'Logs', terminal: ['docker', 'plex', '.log'] },
                    { id: 'stop', label: 'Stop', docker: 'stop', confirm: 'stopConfirm' }];
const VM = (state, actions) => item('vm:Win 11', 'Win 11', { state, uuid: 'u-1', actions });
const VM_RUNNING = VM('running', [{ id: 'vmConsole', label: 'Console', url: '/vnc.html', newTab: true },
  { id: 'vmStop', label: 'Stop', vm: 'domain-stop', confirm: 'vmStopConfirm' }, { id: 'vmForceStop', label: 'Force stop', vm: 'domain-destroy', confirm: 'vmForceStopConfirm' }]);
const VM_STOPPED = VM('stopped', [{ id: 'vmStart', label: 'Start', vm: 'domain-start' }, { id: 'vmStartConsole', label: 'Start with console', vm: 'domain-start-console', msg: 'vmStart' }]);
const ITEMS = [item('container:plex', 'plex', { state: 'running', cid: 'abc123', url: 'http://p', actions: CT_ACTIONS }),
               item('container:sonarr', 'sonarr'), item('page:SMB', 'SMB'), item('page:Shares', 'Shares')];
const index = (favorites, extra = {}) => Object.assign({ items: ITEMS, favorites, failed: [], unavailable: [] }, extra);

/* cache and refresh */

test('the cache in the format before v2 is deleted', async () => {
  const dom = boot();
  dom.w.localStorage.setItem('omnisearch.index.v1', '{}');
  dom.w.eval(fs.readFileSync(OMNI, 'utf8'));
  ok(dom.w.localStorage.getItem('omnisearch.index.v1') === null, 'removed');
});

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
  ok(!!t.w.document.querySelector('#omni-overlay .omni-state.omni-state-stopped'), 'state class updated');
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
  eq(t.w.document.querySelector('#omni-overlay .omni-sub').textContent, 'Docker is not running.', 'subtitle');
});

test('VM service stopped: a VM favorite says so', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['vm:Win 11'] } });
  t.w.omnisearch.open();
  await t.answer(t.server.index[0], index(['vm:Win 11'], { unavailable: ['vm'] }));
  eq(t.w.document.querySelector('#omni-overlay .omni-sub').textContent, 'The VM service is not running.', 'subtitle');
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
  ok(t.w.document.querySelector('#omni-overlay .omni-star').classList.contains('omni-star-on'), 'on at once');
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
  ok(!t.w.document.getElementById('omni-overlay'), 'Ctrl+K alone does not open');
  press({ ctrlKey: true, shiftKey: true });
  ok(t.w.document.getElementById('omni-overlay').style.display !== 'none', 'Ctrl+Shift+K opens');
  press({ ctrlKey: true, shiftKey: true });
  ok(t.w.document.getElementById('omni-overlay').style.display === 'none', 'pressed again closes');
});

test('container actions: stop asks first, posts the container id and refreshes', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  t.type('plex');
  t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  eq(t.question(), ['Stop the plex container?', 'Push Enter to continue, or Esc to cancel.'], 'the row turns into the question');
  ok(t.q('#omni-overlay .omni-asking.omni-asking-enter .omni-ask-ghost'), 'it animates in, from the old title');
  ok(t.server.posts.length === 0, 'stop not sent without confirmation');
  t.key('Escape');
  ok(t.q('#omni-overlay .omni-asking-leave'), 'Esc animates it back');
  t.q('#omni-overlay .omni-ask-text').dispatchEvent(new t.w.Event('animationend'));
  ok(t.w.document.getElementById('omni-overlay').style.display !== 'none' && !t.question() && t.server.posts.length === 0, 'Esc cancels and keeps the search box open');
  eq(JSON.parse(t.w.localStorage.getItem('omnisearch.recent') || '[]').length, 0, 'a cancelled action is not added to Recent');
  t.key('Enter');
  ok(t.server.posts.length === 0 && /Stop the plex/.test((t.question() || [])[0]), 'asked again');
  t.key('Enter');
  eq(t.server.posts[0].data, { action: 'stop', container: 'abc123' }, 'stop request');
  await t.answer(t.server.posts[0].d, { success: true });
  eq(t.status(), 'plex: The stop is complete.', 'status');
  await t.answer(t.server.index[0], index([]));
  ok(t.server.index.length === 2, 'a new refresh after the action, not the one from before it');
});

test('container actions: a failed request says so', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  t.type('plex'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter'); t.key('Enter');
  await t.refuse(t.server.posts[0].d, 500);
  eq(t.status(), 'plex: The stop failed.', 'message');
});

test('container actions: an error message in "success" is shown', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  t.type('plex'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter'); t.key('Enter');
  await t.answer(t.server.posts[0].d, JSON.stringify({ success: 'Container is busy' }));
  eq(t.status(), 'plex: Container is busy', 'message');
});

test('container actions: Logs opens a terminal', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  t.type('plex'); t.key('ArrowRight'); t.key('Enter');
  eq(t.w.terminals, [['docker', 'plex', '.log']], 'terminal');
});

test('VM actions: start posts the uuid to VMajax and reports the result', async () => {
  const t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  t.w.omnisearch.open();
  t.type('win'); t.key('Enter');
  eq({ url: t.server.posts[0].url, data: t.server.posts[0].data }, { url: '/plugins/dynamix.vm.manager/include/VMajax.php', data: { action: 'domain-start', uuid: 'u-1' } }, 'request');
  eq(t.status(), 'Win 11: Omnisearch starts the VM. Wait.', 'wait message');
  await t.answer(t.server.posts[0].d, { success: true, state: 'running' });
  eq(t.status(), 'Win 11: The VM started.', 'done message');
  ok(t.server.index.length === 1, 'refresh after the action');
});

test('VM actions: a stop that the guest ignored is reported', async () => {
  const t = boot({ cache: { items: [VM_RUNNING], favorites: [] } });
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter'); t.key('Enter');
  await t.answer(t.server.posts[0].d, { success: true, state: 'running' });
  eq(t.status(), 'Win 11: The VM stopped.', 'Unraid says done');
  await t.answer(t.server.index[0], index([], { items: [VM_RUNNING] }));
  await t.answer(t.server.index[1], index([], { items: [VM_RUNNING] }));
  await t.settle();   // the refresh promise is chained behind the one from opening
  ok(/still running.*Force stop/.test(t.status()), 'the refreshed state corrects it: ' + t.status());
  eq(t.q('#omni-overlay .omni-status').className, 'omni-status omni-status-warn', 'as a warning, which stays');
});

test('VM actions: a stop that worked keeps its message', async () => {
  const t = boot({ cache: { items: [VM_RUNNING], favorites: [] } });
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter'); t.key('Enter');
  await t.answer(t.server.posts[0].d, { success: true, state: 'running' });
  const stopped = Object.assign({}, VM_RUNNING, { state: 'stopped' });
  await t.answer(t.server.index[0], index([], { items: [stopped] }));
  await t.answer(t.server.index[1], index([], { items: [stopped] }));
  await t.settle();
  eq(t.status(), 'Win 11: The VM stopped.', 'message kept');
});

test('VM actions: Force stop works while a stop that the VM ignores is still waiting', async () => {
  const t = boot({ cache: { items: [VM_RUNNING], favorites: [] } });
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter'); t.key('Enter');   // Stop: Unraid holds the request for up to 30 s
  eq(t.server.posts[0].data.action, 'domain-stop', 'stop sent');
  t.type('wi'); t.type('win');
  ok(/Wait/.test(t.status()), 'the Wait message stays while the list redraws: ' + t.status());
  t.key('ArrowRight'); t.key('Enter');
  eq(t.server.posts.length, 1, 'Stop again: ignored while it waits');
  t.key('ArrowRight'); t.key('Enter'); t.key('Enter');
  eq(t.server.posts.length === 2 && t.server.posts[1].data.action, 'domain-destroy', 'Force stop sent at once');
  await t.answer(t.server.posts[1].d, { success: true });
  eq(t.status(), 'Win 11: The VM is off.', 'force stop result');
  await t.answer(t.server.posts[0].d, { success: true, state: 'shutoff' });
  eq(t.status(), 'Win 11: The VM is off.', 'the late stop answer does not replace it');
  for (let round = 0; round < 3; round++) {   // every refresh says the VM still runs
    for (const d of t.server.index) await t.answer(d, index([], { items: [VM_RUNNING] }));
    await t.settle();
  }
  eq(t.status(), 'Win 11: The VM is off.', 'nor does its "still running" check after the refresh');
});

/* confirm: every way out of the question, and what it runs */

// The plex row asks "Stop the plex container?" after ArrowRight, ArrowRight, Enter.
function askStop(t) { t.type('plex'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter'); }

test('confirm: a held Enter does not answer the question it opened', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  askStop(t);
  t.key('Enter', { repeat: true }); t.key('Enter', { repeat: true });
  ok(t.question() && t.server.posts.length === 0, 'still asking, nothing sent');
  t.key('Enter');
  ok(t.server.posts.length === 1, 'a new press answers');
});

test('confirm: keys that do not change the search or the selection keep the question', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  askStop(t);
  for (const k of ['Tab', 'CapsLock', 'F5', 'Shift']) t.key(k);
  t.key('c', { ctrlKey: true });
  ok(t.question(), 'still asking');
  t.key('Enter');
  eq(t.server.posts.length === 1 && t.server.posts[0].data.action, 'stop', 'Enter still answers it');
});

test('confirm: typing cancels the question', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  askStop(t);
  t.type('ple');
  ok(!t.question(), 'gone');
  t.key('Enter');
  ok(t.server.posts.length === 0, 'Enter runs the selected action, not the old question');
});

test('confirm: the × cancels, with the leave animation; Enter during it sends nothing', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  askStop(t);
  t.q('#omni-overlay .omni-ask-cancel').dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true }));
  ok(t.q('#omni-overlay .omni-asking-leave'), 'animates out');
  t.key('Enter');
  ok(t.server.posts.length === 0, 'Enter while it animates out sends nothing');
  t.q('#omni-overlay .omni-ask-text').dispatchEvent(new t.w.Event('animationend'));
  ok(!t.question() && t.server.posts.length === 0, 'gone, nothing sent');
});

test('confirm: with reduced motion, Esc drops the question at once', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.matchMedia = q => ({ matches: /reduce/.test(q) });
  t.w.omnisearch.open();
  askStop(t);
  t.key('Escape');
  ok(!t.question(), 'gone without waiting');
});

test('confirm: closing the search box drops the question', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex'] } });
  t.w.omnisearch.open();
  t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');   // plex is the first favorite
  ok(t.question(), 'asked');
  t.w.omnisearch.close(); t.w.omnisearch.open();   // no typing: typing would cancel it anyway
  ok(!t.question(), 'not shown again');
  t.key('Enter');
  ok(t.server.posts.length === 0, 'and Enter does not answer it');
});

test('confirm: a refresh that turns a favorite into "not found" drops the question', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex'] } });
  t.w.omnisearch.open();
  t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  await t.answer(t.server.index[0], index(['container:plex'], { items: ITEMS.filter(it => it.id !== 'container:plex') }));
  await t.settle();
  ok(!t.question() && /Not found/.test(t.q('#omni-overlay .omni-item .omni-sub').textContent), 'the row says not found, with no question');
});

test('confirm: a refresh that removes the item drops the question', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  askStop(t);
  await t.answer(t.server.index[0], index([], { items: ITEMS.filter(it => it.id !== 'container:plex') }));
  await t.settle();
  ok(!t.question(), 'gone with its row');
  t.key('Enter');
  ok(t.server.posts.length === 0, 'Enter sends nothing for the removed item');
});

test('confirm: the answer uses the item as the last refresh gave it', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  askStop(t);
  const recreated = ITEMS.map(it => it.id === 'container:plex' ? Object.assign({}, it, { cid: 'new456' }) : it);
  await t.answer(t.server.index[0], index([], { items: recreated }));
  await t.settle();
  t.key('Enter');
  eq(t.server.posts[0].data, { action: 'stop', container: 'new456' }, 'the current container id');
});

test('confirm: the second line is its own string, so a "?" in a name or a translation does not split it', async () => {
  const odd = Object.assign({}, VM_RUNNING, { id: 'vm:what?', title: 'what? (test)' });
  const t = boot({ cache: { items: [odd], favorites: [] } });
  t.w.omnisearch.open();
  t.type('what'); t.key('ArrowRight'); t.key('Enter');
  eq(t.question(), ['Stop the what? (test) VM?', 'Push Enter to continue, or Esc to cancel.'], 'no detail string: how to answer');
  t.key('ArrowRight'); t.key('Enter');
  eq(t.question(), ['Force stop the what? (test) VM?', 'The VM stops immediately, without a shutdown. Data that is not saved is lost.'], 'with its detail string');
});

/* status: which message may replace which */

test('status: a search with no results does not replace an error', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  askStop(t); t.key('Enter');
  await t.refuse(t.server.posts[0].d, 500);
  eq(t.status(), 'plex: The stop failed.', 'error');
  t.type('zzzz');
  eq(t.status(), 'plex: The stop failed.', 'kept');
});

test('status: a refresh does not replace an action that is still running', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  t.w.omnisearch.open();
  askStop(t); t.key('Enter');
  await t.answer(t.server.index[0], index([], { failed: ['page'] }));
  await t.settle();
  ok(/Wait/.test(t.status()), 'the Wait message stays: ' + t.status());
});

test('status: the 5 s timer of a done message does not clear a later error', async () => {
  const stopped = item('container:radarr', 'radarr', { state: 'stopped', cid: 'def789', actions: [{ id: 'start', label: 'Start', docker: 'start' }] });
  const t = boot({ cache: { items: ITEMS.concat(stopped), favorites: [] } });
  const queued = new Map(); let next = 1;
  const realSet = t.w.setTimeout, realClear = t.w.clearTimeout;
  t.w.setTimeout = (fn, ms, ...rest) => ms === 5000 ? (queued.set(next, fn), next++) : realSet(fn, ms, ...rest);
  t.w.clearTimeout = id => { queued.delete(id); realClear(id); };
  t.w.omnisearch.open();
  t.type('radarr'); t.key('Enter');
  await t.answer(t.server.posts[0].d, { success: true });
  ok(/complete/.test(t.status()) && queued.size === 1, 'done, with its timer queued');
  askStop(t); t.key('Enter');
  await t.refuse(t.server.posts[1].d, 500);
  for (const fn of queued.values()) fn();
  eq(t.status(), 'plex: The stop failed.', 'the error stays');
  t.w.setTimeout = realSet; t.w.clearTimeout = realClear;
});

test('status: a done message has its style and clears after 5 s; an error stays', async () => {
  const t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  const timers = [], real = t.w.setTimeout;
  t.w.setTimeout = (fn, ms, ...rest) => ms === 5000 ? timers.push(fn) : real(fn, ms, ...rest);
  const bar = () => t.w.document.querySelector('#omni-overlay .omni-status');
  t.w.omnisearch.open();
  t.type('win'); t.key('Enter');
  eq([bar().className, !!bar().querySelector('.fa-spin')], ['omni-status omni-status-busy', true], 'busy: spinner');
  await t.answer(t.server.posts[0].d, { success: true });
  eq([bar().className, !!bar().querySelector('.fa-check'), t.status()], ['omni-status omni-status-done', true, 'Win 11: The VM started.'], 'done: check mark');
  eq(bar().getAttribute('role'), 'status', 'screen readers hear it');
  await t.answer(t.server.index[0], index([], { items: [VM_STOPPED] }));
  await t.answer(t.server.index[1], index([], { items: [VM_STOPPED] }));
  await t.settle();
  eq(t.status(), 'Win 11: The VM started.', 'the refresh does not clear it');
  eq(timers.length, 1, 'one 5 s timer');
  timers.shift()();
  eq([t.status(), bar().className], ['', 'omni-status'], 'cleared after 5 s');
  t.key('Enter');
  await t.answer(t.server.posts[1].d, { success: false, error: 'Requested operation is not valid' });
  eq([bar().className, !!bar().querySelector('.fa-times-circle')], ['omni-status omni-status-error', true], 'error: its own style');
  eq(timers.length, 0, 'an error has no timer');
  t.w.setTimeout = real;
});

test('VM actions: a failed request says so, closes the console window and refreshes', async () => {
  const t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  const warn = console.warn; let warned; console.warn = (...a) => { warned = a; };
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter');
  await t.refuse(t.server.posts[0].d, 504);
  console.warn = warn;
  eq(t.status(), 'Win 11: The VM did not start.', 'message');
  ok(t.w.popup.closed, 'empty window closed');
  ok(warned && warned.includes(504), 'status logged: ' + JSON.stringify(warned));
  await t.answer(t.server.index[0], index([], { items: [VM_STOPPED] }));   // the refresh from opening
  ok(t.server.index.length === 2, 'a new refresh follows, as the command can have run');
});

test('VM actions: a second Enter while the command runs sends nothing', async () => {
  const t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter');
  t.key('Enter');
  ok(t.server.posts.length === 1 && t.w.opened.length === 1, 'one request, one window');
  await t.answer(t.server.posts[0].d, { success: true, vmrcurl: '/x' });
  await t.answer(t.server.index[0], index([], { items: [VM_STOPPED] }));
  await t.answer(t.server.index[1], index([], { items: [VM_STOPPED] }));
  await t.settle();
  t.key('Enter');
  ok(t.server.posts.length === 2, 'possible again once the list is refreshed');
});

test('VM actions: a refresh that throws still frees the item for the next command', async () => {
  const t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  const warn = console.warn; console.warn = () => {};
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter');
  await t.answer(t.server.posts[0].d, { success: true, vmrcurl: '/x' });
  await t.answer(t.server.index[0], index([], { items: [VM_STOPPED] }));
  await t.answer(t.server.index[1], null);
  await t.settle();
  console.warn = warn;
  t.w.omnisearch.open(); t.type('win'); t.key('ArrowRight'); t.key('Enter');
  ok(t.server.posts.length === 2, 'the next command is sent');
});

test('VM actions: libvirt error is shown', async () => {
  const t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  t.w.omnisearch.open();
  t.type('win'); t.key('Enter');
  await t.answer(t.server.posts[0].d, { error: 'Requested operation is not valid: PCI device in use' });
  eq(t.status(), 'Win 11: Requested operation is not valid: PCI device in use', 'message');
});

test('VM actions: start with console opens the window at once, then points it to the console', async () => {
  const t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter');
  eq(t.w.opened, [''], 'window opened during the key press');
  eq(t.server.posts[0].data.action, 'domain-start-console', 'request');
  await t.answer(t.server.posts[0].d, { success: true, vmrcurl: '/plugins/dynamix.vm.manager/vnc.html?x' });
  eq(t.w.popup.location.href, '/plugins/dynamix.vm.manager/vnc.html?x', 'console loaded');
  eq(t.status(), 'Win 11: The VM started.', 'status uses the start strings');
  await t.answer(t.server.index[0], index([], { items: [VM_STOPPED] }));
  await t.answer(t.server.index[1], index([], { items: [VM_STOPPED] }));
  await t.settle();
  t.w.omnisearch.open(); t.type('win'); t.key('ArrowRight'); t.key('Enter');
  await t.answer(t.server.posts[1].d, { success: true, vmrcurl: 'javascript:alert(1)' });
  ok(t.w.popup.closed, 'a reply that is not a console link closes the window');
});

test('VM actions: a failed start with console closes the empty window; a blocked one is reported', async () => {
  let t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter');
  await t.answer(t.server.posts[0].d, { error: 'no' });
  ok(t.w.popup.closed, 'window closed');
  t = boot({ cache: { items: [VM_STOPPED], favorites: [] } });
  t.w.popupBlocked = true;
  t.w.omnisearch.open();
  t.type('win'); t.key('ArrowRight'); t.key('Enter');
  await t.answer(t.server.posts[0].d, { success: true, vmrcurl: '/x' });
  ok(/blocked the console window/.test(t.status()), 'message: ' + t.status());
});

test('confirm: the pointer crossing another row keeps the question and the selection', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex', 'page:SMB'] } });
  t.w.omnisearch.open();
  t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  ok(/Stop the plex/.test((t.question() || [])[0]), 'asked');
  const other = [...t.w.document.querySelectorAll('#omni-overlay .omni-item')].find(li => !li.classList.contains('omni-asking'));
  other.dispatchEvent(new t.w.MouseEvent('mousemove', { bubbles: true }));
  eq([t.selected(), (t.question() || [])[0]], ['Stop the plex container?', 'Stop the plex container?'], 'the pointer does not move the selection; the question stays');
  t.key('Enter');
  eq(t.server.posts.length === 1 && t.server.posts[0].data, { action: 'stop', container: 'abc123' }, 'Enter answers it');
});

test('VM actions: Console opens a new tab; stop and force stop ask first', async () => {
  const t = boot({ cache: { items: [VM_RUNNING], favorites: [] } });
  const asked = [];
  t.w.omnisearch.open();
  t.type('win'); t.key('Enter');
  eq(t.w.opened, ['/vnc.html'], 'console');
  t.w.omnisearch.open(); t.type('win'); t.key('ArrowRight'); t.key('Enter');
  asked.push(t.question());
  t.key('ArrowRight');   // moving on cancels the question
  ok(!t.question(), 'moving to another action cancels at once');
  t.key('Enter');
  asked.push(t.question());
  ok(t.server.posts.length === 0, 'nothing sent without confirmation');
  eq(asked, [['Stop the Win 11 VM?', 'Push Enter to continue, or Esc to cancel.'],
             ['Force stop the Win 11 VM?', 'The VM stops immediately, without a shutdown. Data that is not saved is lost.']],
     'questions: the first sentence, then the rest or how to answer');
  eq([t.q('#omni-overlay .omni-ask-yes').textContent, t.q('#omni-overlay .omni-ask-cancel').getAttribute('aria-label')],
     ['Force stop Enter', 'Cancel'], 'buttons: the action with its key, and the cancel ×');
  t.q('#omni-overlay .omni-ask-yes').dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true }));
  eq(t.server.posts.length === 1 && t.server.posts[0].data.action, 'domain-destroy', 'a click on the button runs it');
});

test('recent: records opened items, leaves out favorites, Clear empties it', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] } });
  t.w.omnisearch.open();
  t.type('plex'); t.key('Enter');
  eq(t.w.opened, ['http://p'], 'WebUI opened');
  eq(JSON.parse(t.w.localStorage.getItem('omnisearch.recent')), ['container:plex'], 'recorded');
  t.w.omnisearch.open();
  eq(t.titles(), ['SMB', 'plex'], 'favorites, then recent');
  t.w.document.querySelector('#omni-overlay .omni-clear').dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true }));
  eq(t.titles(), ['SMB'], 'cleared');
});

test('the selected row shows its actions in place of the subtitle, with the subtitle as a tooltip', async () => {
  const t = boot({ cache: { items: [item('container:a', 'a', { subtitle: 'img-a', actions: CT_ACTIONS }), item('container:b', 'b', { subtitle: 'img-b', actions: CT_ACTIONS })], favorites: [] } });
  t.w.omnisearch.open();
  t.type('a');
  const row = t.w.document.querySelector('#omni-overlay .omni-item.omni-selected');
  ok(row.querySelector('.omni-actions') && !row.querySelector('.omni-sub') && row.getAttribute('title') === 'img-a', 'selected row');
});

test('the pointer selects a row, which shows its actions', async () => {
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] }, recent: ['container:plex'] });
  t.w.omnisearch.open();
  eq(t.titles(), ['SMB', 'plex'], 'favorite, then recent');
  const rows = () => t.w.document.querySelectorAll('#omni-overlay .omni-item');
  rows()[1].dispatchEvent(new t.w.MouseEvent('mousemove', { bubbles: true }));
  eq(t.selected(), 'plex', 'selected');
  const logs = [...rows()[1].querySelectorAll('.omni-action')].find(b => b.textContent === 'Logs');
  logs.dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true }));
  eq(t.w.terminals, [['docker', 'plex', '.log']], 'the clicked action runs');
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

/* names, links and icons from containers, VMs and plugins */

test('a hostile name or description is shown as text, not markup', async () => {
  const evil = '<img src=x onerror="window.pwned=1">';
  const t = boot({ cache: { items: [item('vm:' + evil, evil, { subtitle: evil })], favorites: [] } });
  t.w.omnisearch.open();
  t.type('img');
  eq(t.titles(), [evil], 'title as text');
  ok(!t.w.document.querySelector('#omni-overlay .omni-text img') && !t.w.pwned, 'no element created');
});

test('links that are not http(s) or a path on this server are refused', async () => {
  const urls = ['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,<script>1</script>', '//evil.example/x', '/\\evil.example'];
  const t = boot({ cache: { items: urls.map((url, i) => item('container:c' + i, 'c' + i, { actions: [{ id: 'webui', label: 'Open WebUI', url, newTab: true }] })), favorites: [] } });
  const warn = console.warn; console.warn = () => {};
  t.w.omnisearch.open();
  urls.forEach((u, i) => { t.type('c' + i); t.key('Enter'); });
  console.warn = warn;
  eq(t.w.opened, [], 'nothing opened');
});

test('icons: only images and plain icon classes', async () => {
  const icons = ['javascript:alert(1)', 'fa-x" onmouseover="x', 'fa-a fa-spin evil', 'data:image/svg+xml,<svg onload=alert(1)>', 'fa-windows', '/plugins/x.png'];
  const t = boot({ cache: { items: icons.map((icon, i) => item('vm:v' + i, 'v' + i, { icon })), favorites: [] } });
  t.w.omnisearch.open();
  t.type('v');
  const shown = [...t.w.document.querySelectorAll('#omni-overlay .omni-icon')].map(e => e.innerHTML);
  eq(shown, ['', '', '', '', '<i class="fa fa-windows"></i>', '<img alt="" src="/plugins/x.png">'], 'icons');
});

test('only the Docker terminal can be opened', async () => {
  const t = boot({ cache: { items: [item('container:x', 'x', { actions: [{ id: 'logs', label: 'Logs', terminal: ['ttyd', 'x', '/'] }] })], favorites: [] } });
  t.w.omnisearch.open();
  t.type('x'); t.key('Enter');
  eq(t.w.terminals, [], 'refused');
});

/* translation */

test('translated strings are used, with placeholders filled', async () => {
  const strings = Object.assign({}, STRINGS, { noResults: 'Keine Ergebnisse.', stopConfirm: 'Container %1 stoppen?', favorites: 'Favoriten' });
  const t = boot({ cache: { items: ITEMS, favorites: ['page:SMB'] }, cfg: { strings } });
  t.w.omnisearch.open();
  eq(t.w.document.querySelector('#omni-overlay .omni-section span').textContent, 'Favoriten', 'heading');
  t.type('zzzz');
  eq(t.status(), 'Keine Ergebnisse.', 'status');
  t.type('plex'); t.key('ArrowRight'); t.key('ArrowRight'); t.key('Enter');
  eq((t.question() || [])[0], 'Container plex stoppen?', 'confirm with placeholder');
});

test('a translated page title is also found by its English name', async () => {
  const t = boot({ cache: { items: [item('page:Shares', 'Freigaben', { en: 'Shares' })], favorites: [] } });
  t.w.omnisearch.open();
  t.type('shares');
  eq(t.titles(), ['Freigaben'], 'found');
});

test('no id or class that Unraid gives its own elements: the Plugins page row of this plugin has id "omnisearch"', async () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles', 'omnisearch.css'), 'utf8');
  const js = fs.readFileSync(OMNI, 'utf8');
  eq([...css.matchAll(/#omnisearch(?![-\w])/g)].length, 0, 'the stylesheet does not select #omnisearch');
  eq([...js.matchAll(/id=["']omnisearch["']/g)].length, 0, 'the script makes no element with id "omnisearch"');
});

test('every string key the script uses exists in en_US.json', async () => {
  const src = fs.readFileSync(OMNI, 'utf8');
  // Keys built at run time (states, Unavailable, the server's confirm and msg keys) are checked in sources.test.php.
  // Here: every whole-key literal in a t(...) call, also in a ternary; not the parts of a built key ('Wait' in msg + 'Wait').
  // The arguments of each t( ... ) call, to its matching parenthesis.
  const calls = [...src.matchAll(/\bt\(/g)].map(m => {
    let depth = 1, i = m.index + m[0].length;
    for (; i < src.length && depth; i++) depth += src[i] === '(' ? 1 : src[i] === ')' ? -1 : 0;
    return src.slice(m.index + m[0].length, i - 1);
  });
  const used = calls.flatMap(args => [...args.matchAll(/(?<![+]\s*)'([A-Za-z]+)'(?!\s*\+)/g)].map(m => m[1]))
    .concat('running', 'stopped', 'paused');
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

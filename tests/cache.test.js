// Usage: cd tests && npm install && npm test   (needs an Unraid server for its jQuery: dynamix.js)
// Run the real omnisearch.js with Unraid's jQuery in jsdom, against a fake server.
const fs = require('fs');
const { JSDOM } = require('jsdom');
const [,, JQ, OMNI] = process.argv;
let pass = 0, fail = 0;
const ok = (cond, msg) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + msg); };

function boot({ cache, cfg = {} }) {
  const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'http://tower.local/Dashboard', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  if (cache) w.localStorage.setItem('omnisearch.index.v1', JSON.stringify(cache));
  w.eval(fs.readFileSync(JQ, 'utf8'));
  const $ = w.jQuery;
  // fake server: each request waits until the test resolves it
  const server = { gets: [], posts: [] };
  $.getJSON = () => { const d = $.Deferred(); server.gets.push(d); return d.promise(); };
  $.post = (url, data) => { const d = $.Deferred(); server.posts.push({ url, data, d }); return d.promise(); };
  w.omnisearchConfig = Object.assign({ hotkey: 'ctrl+space', index: '/idx', favorites: true, recent: true, order: ['favorites', 'recent'] }, cfg);
  w.eval(fs.readFileSync(OMNI, 'utf8'));
  const titles = () => [...w.document.querySelectorAll('#omnisearch .omni-item .omni-title')].map(e => e.textContent);
  const selectedTitle = () => (w.document.querySelector('#omnisearch .omni-item.selected .omni-title') || {}).textContent;
  const status = () => w.document.querySelector('#omnisearch .omni-status').textContent;
  const key = (k, extra = {}) => w.document.querySelector('#omnisearch .omni-input').dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true }, extra)));
  const cached = () => JSON.parse(w.localStorage.getItem('omnisearch.index.v1') || 'null');
  return { w, $, server, titles, selectedTitle, status, key, cached };
}
const settle = t => new Promise(r => t.w.setTimeout(() => t.w.setTimeout(r, 0), 0));   // jQuery 3 runs .then() callbacks async
const item = (id, title, extra = {}) => Object.assign({ type: id.split(':')[0], id, title, subtitle: '', icon: 'fa-file-o', url: '/x', actions: [{ id: 'open', label: 'Open' }] }, extra);
const ITEMS = [item('container:plex', 'plex', { state: 'running' }), item('container:sonarr', 'sonarr'), item('page:SMB', 'SMB'), item('page:Shares', 'Shares')];

(async () => {
// 1. Cache present: favorites show at once, before the server answers
{
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex', 'page:SMB'] } });
  t.w.omnisearch.open();
  ok(t.server.gets.length === 1, 'open starts one background refresh');
  ok(JSON.stringify(t.titles()) === '["plex","SMB"]', 'favorites drawn at once from the cache: ' + JSON.stringify(t.titles()));
  ok(!/Wait/.test(t.status()), 'no "Wait" message when the cache has data');

  // 2. Server answers with changes from another device: a new favorite, and plex stopped
  t.key('ArrowDown');                                   // select SMB
  ok(t.selectedTitle() === 'SMB', 'SMB selected before refresh');
  const fresh = ITEMS.map(i => i.id === 'container:plex' ? Object.assign({}, i, { state: 'stopped' }) : i);
  t.server.gets[0].resolve({ items: fresh, favorites: ['container:sonarr', 'container:plex', 'page:SMB'] }); await settle(t);
  ok(JSON.stringify(t.titles()) === '["sonarr","plex","SMB"]', 'list updates after refresh: ' + JSON.stringify(t.titles()));
  ok(t.selectedTitle() === 'SMB', 'selection stays on SMB after the list shifts (now ' + t.selectedTitle() + ')');
  ok(t.w.document.querySelector('#omnisearch .omni-state').textContent === 'stopped', 'container state updated to stopped');
  ok(t.cached().favorites.length === 3, 'cache updated with the server data');

  // 3. Optimistic star: remove SMB at once; server fails -> rolled back with a message
  t.w.document.querySelectorAll('#omnisearch .omni-star')[2].dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true }));
  ok(JSON.stringify(t.titles()) === '["sonarr","plex"]', 'star removes SMB at once, before the server answers');
  ok(t.server.posts.length === 1 && t.server.posts[0].data.action === 'remove', 'save request sent: remove');
  t.server.posts[0].d.reject(); await settle(t);
  ok(JSON.stringify(t.titles()) === '["sonarr","plex","SMB"]', 'failed save rolls back');
  ok(/cannot save/.test(t.status()), 'failed save shows a message: ' + t.status());

  // 4. Optimistic move with Alt+Down keeps the moved item selected
  t.key('ArrowUp'); t.key('ArrowUp'); t.key('ArrowUp');   // to the top: sonarr
  t.key('ArrowDown', { altKey: true });
  ok(JSON.stringify(t.titles()) === '["plex","sonarr","SMB"]', 'Alt+Down moves sonarr at once');
  ok(t.selectedTitle() === 'sonarr', 'moved item stays selected');
  t.server.posts[1].d.resolve({ favorites: ['container:plex', 'container:sonarr', 'page:SMB'] }); await settle(t);
  ok(t.cached().favorites[0] === 'container:plex', 'confirmed order saved in the cache');
}

// 5. A refresh that arrives while a star change is unconfirmed does not undo the change
{
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex'] } });
  t.w.omnisearch.open();
  t.w.document.querySelector('#omnisearch .omni-star').dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true }));
  t.server.gets[0].resolve({ items: ITEMS, favorites: ['container:plex'] }); await settle(t);   // old list from the server
  ok(!JSON.parse(JSON.stringify(t.cached().favorites)).includes('container:plex'), 'refresh during an unconfirmed change keeps the local change');
}

// 6. No cache: "Wait" message, then the list
{
  const t = boot({});
  t.w.omnisearch.open();
  ok(/Wait/.test(t.status()), 'no cache: shows the Wait message');
  t.server.gets[0].resolve({ items: ITEMS, favorites: ['page:Shares'] }); await settle(t);
  ok(JSON.stringify(t.titles()) === '["Shares"]', 'no cache: list drawn when the server answers');
  ok(!/Wait/.test(t.status()), 'Wait message cleared');
}

// 7. Recent first: moving a favorite keeps it selected (selection by id, not position)
{
  const t = boot({ cache: { items: ITEMS, favorites: ['container:plex', 'container:sonarr'] }, cfg: { order: ['recent', 'favorites'] } });
  t.w.localStorage.setItem('omnisearch.recent', JSON.stringify(['page:SMB']));
  t.w.omnisearch.open();
  ok(JSON.stringify(t.titles()) === '["SMB","plex","sonarr"]', 'recent first: ' + JSON.stringify(t.titles()));
  t.key('ArrowDown');                                   // plex
  t.key('ArrowDown', { altKey: true });
  ok(JSON.stringify(t.titles()) === '["SMB","sonarr","plex"]' && t.selectedTitle() === 'plex', 'move with Recent first keeps plex selected (' + t.selectedTitle() + ')');
}
const idle = t => new Promise(r => t.w.setTimeout(r, 1200));   // past the prefill delay (jsdom has no requestIdleCallback)

// 8. No cache: the cache fills once after page load, before any open; the first open is then instant
{
  const t = boot({});
  ok(t.server.gets.length === 0, 'prefill waits until the page is idle');
  await idle(t);
  ok(t.server.gets.length === 1, 'no cache: one prefill request after page load');
  t.server.gets[0].resolve({ items: ITEMS, favorites: ['page:SMB'] }); await settle(t);
  ok(t.cached() && t.cached().items.length === 4, 'prefill writes the cache');
  t.w.omnisearch.open();
  ok(JSON.stringify(t.titles()) === '["SMB"]' && !/Wait/.test(t.status()), 'first open after prefill is instant');
  ok(t.server.gets.length === 2, 'open still refreshes in the background');
}

// 9. With a cache: nothing is fetched until Omnisearch opens
{
  const t = boot({ cache: { items: ITEMS, favorites: [] } });
  await idle(t);
  ok(t.server.gets.length === 0, 'with a cache: no request on page load');
}

// 10. Open while the prefill is still in progress: one shared request, Wait message, then the list
{
  const t = boot({});
  await idle(t);
  t.w.omnisearch.open();
  ok(t.server.gets.length === 1, 'open during prefill shares the same request');
  ok(/Wait/.test(t.status()), 'open during prefill shows the Wait message');
  t.server.gets[0].resolve({ items: ITEMS, favorites: ['page:Shares'] }); await settle(t);
  ok(JSON.stringify(t.titles()) === '["Shares"]' && !/Wait/.test(t.status()), 'list drawn when the prefill completes');
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})();

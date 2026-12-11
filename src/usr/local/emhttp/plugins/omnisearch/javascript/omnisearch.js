/* Omnisearch: a global, Spotlight-style search for the Unraid webGui.
 * Loaded on every page by Omnisearch.page. Uses jQuery and helpers that the webGui
 * already provides (openTerminal, and the $.ajaxPrefilter that adds csrf_token to POSTs). */
(function () {
  'use strict';
  const cfg = window.omnisearchConfig || {};
  const MAX_RESULTS = 12;
  const DOCKER_EVENTS = '/plugins/dynamix.docker.manager/include/Events.php';
  const SETTINGS_URL = '/Settings/OmnisearchSettings';
  const FAVORITES_URL = '/plugins/omnisearch/include/favorites.php';
  // Recent items live in this browser (localStorage), not on the flash drive: they change at each use,
  // and many small writes wear the Unraid flash device.
  const RECENT_KEY = 'omnisearch.recent', RECENT_KEEP = 20, RECENT_SHOW = 5;
  // Settings page: show or hide each list, and the display order of the lists.
  const SHOW_FAV = cfg.favorites !== false, SHOW_RECENT = cfg.recent !== false;
  const LIST_ORDER = Array.isArray(cfg.order) ? cfg.order : ['favorites', 'recent'];
  const VERB = { start: 'starts', stop: 'stops', restart: 'restarts' };
  // User-facing text follows ASD-STE100: short sentences, active voice, one instruction per sentence.

  let items = [], byId = {}, favorites = [], loading = null;
  let isOpenNow = false;   // tracked here: jQuery ':visible' depends on layout
  let favWrites = 0;   // favorite changes shown at once but not yet confirmed by the server
  let results = [], resultActs = [], selected = 0, actionSel = 0;
  let $overlay, $input, $list, $status;

  /* ---------- hotkey ----------
   * Stored as "mod+mod+key", lowercase. Modifiers: ctrl, alt, shift, meta.
   * Key: "space", a letter, a digit, "f1".."f12", or any KeyboardEvent.code in lowercase
   * (e.g. "slash", "period", "bracketleft"). Matching uses event.code, so it works on any layout. */
  const MODS = ['ctrl', 'alt', 'shift', 'meta'];
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  function parseHotkey(spec) {
    const parts = String(spec || '').toLowerCase().split('+').map(s => s.trim()).filter(Boolean);
    const key = parts.pop() || '';
    const code = /^[a-z]$/.test(key) ? 'key' + key : /^[0-9]$/.test(key) ? 'digit' + key : key;
    const hk = { code };
    MODS.forEach(m => { hk[m] = parts.includes(m) || (m === 'meta' && parts.includes('cmd')); });
    return hk;
  }
  function hotkeyFromEvent(e) {
    const code = (e.code || '').toLowerCase();
    if (!code || /^(control|alt|shift|meta|os)(left|right)?$/.test(code)) return null;   // modifier alone
    const key = code.replace(/^key([a-z])$/, '$1').replace(/^digit([0-9])$/, '$1');
    return MODS.filter(m => e[m + 'Key']).concat(key).join('+');
  }
  function formatHotkey(spec) {
    const hk = parseHotkey(spec);
    const names = { ctrl: IS_MAC ? '⌃ Ctrl' : 'Ctrl', alt: IS_MAC ? '⌥ Option' : 'Alt', shift: 'Shift', meta: IS_MAC ? '⌘ Cmd' : 'Win' };
    const key = hk.code.replace(/^key([a-z])$/, '$1').replace(/^digit([0-9])$/, '$1');
    const pretty = { space: 'Space', slash: '/', period: '.', comma: ',', semicolon: ';', quote: "'", backquote: '`',
      minus: '-', equal: '=', bracketleft: '[', bracketright: ']', backslash: '\\' }[key] || key.toUpperCase();
    return MODS.filter(m => hk[m]).map(m => names[m]).concat(pretty).join(' + ');
  }
  const hotkey = parseHotkey(cfg.hotkey || 'ctrl+space');
  function isHotkey(e) {
    return (e.code || '').toLowerCase() === hotkey.code &&
      MODS.every(m => e[m + 'Key'] === hotkey[m]);
  }

  /* ---------- index and browser cache ----------
   * The last search list and favorites are kept in localStorage. Omnisearch shows them at once when it
   * opens, then gets the current data from the server and redraws only if something changed. */
  const CACHE_KEY = 'omnisearch.index.v1';
  function setIndex(newItems, newFavorites) {
    items = newItems;
    byId = Object.fromEntries(items.map(it => [it.id, it]));
    favorites = newFavorites;
  }
  function readCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && Array.isArray(c.items)) setIndex(c.items, Array.isArray(c.favorites) ? c.favorites : []);
    } catch (e) { /* no cache, or not valid: the first open waits for the server */ }
  }
  function writeCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ items, favorites, savedAt: Date.now() })); }
    catch (e) { /* storage full or blocked: Omnisearch still works, without the cache */ }
  }
  readCache();

  // Get the current data from the server. The promise gives true if the data changed.
  function loadIndex() {
    if (loading) {   // already in progress (for example the first-load prefill): share it
      if (!items.length) setStatus('Wait. Omnisearch loads the search list.', true);
      return loading;
    }
    if (!items.length) setStatus('Wait. Omnisearch loads the search list.', true);
    loading = $.getJSON(cfg.index).then(data => {
      const before = JSON.stringify([items, favorites]);
      // While a favorite change is not confirmed, keep the local list: the server list can be older.
      setIndex((data && data.items) || [], favWrites ? favorites : ((data && data.favorites) || []));
      writeCache();
      if (statusTransient) setStatus('');
      return JSON.stringify([items, favorites]) !== before;
    }, () => {
      // With cached data, a failed refresh is not shown: the cached list stays usable.
      if (!items.length) setStatus('Omnisearch cannot load the search list. Close Omnisearch and open it again.');
      return false;
    }).always(() => { loading = null; });
    return loading;
  }

  // First page load in a browser without a cache: fill the cache once, quietly, when the page is idle,
  // so that even the first open is instant. With a cache, nothing is fetched until Omnisearch opens.
  if (!items.length) {
    const prefill = () => { if (!items.length && !loading) loadIndex(); };
    const whenIdle = () => ('requestIdleCallback' in window
      ? window.requestIdleCallback(prefill, { timeout: 5000 }) : setTimeout(prefill, 1000));
    if (document.readyState === 'complete') whenIdle(); else window.addEventListener('load', whenIdle, { once: true });
  }

  /* ---------- matching ---------- */
  // Subsequence fuzzy match: consecutive runs and word starts score higher.
  function score(query, text) {
    if (!query) return 1;
    const q = query.toLowerCase(), t = text.toLowerCase();
    const idx = t.indexOf(q);
    if (idx === 0) return 1000 - t.length;
    if (idx > 0) return 800 - idx - t.length / 10;
    let s = 0, ti = 0, run = 0;
    for (const ch of q) {
      const found = t.indexOf(ch, ti);
      if (found < 0) return 0;
      run = found === ti ? run + 1 : 0;
      s += 10 + run * 5 + (found === 0 || /[\s\-_./(]/.test(t[found - 1]) ? 15 : 0);
      ti = found + 1;
    }
    return s;
  }
  const TYPE_BOOST = { container: 50, page: 0 };
  function search(query) {
    query = query.trim();
    if (!query) return [];
    return items
      .map(it => ({ it, s: Math.max(score(query, it.title), score(query, it.subtitle || '') * 0.5) }))
      .filter(r => r.s > 0)
      .sort((a, b) => (b.s + (TYPE_BOOST[b.it.type] || 0)) - (a.s + (TYPE_BOOST[a.it.type] || 0)))
      .slice(0, MAX_RESULTS)
      .map(r => r.it);
  }

  /* ---------- favorites ---------- */
  const isFav = id => favorites.includes(id);
  // Favorites in their saved order. A favorite that no longer exists (container removed) stays in the
  // list as "not found", so that the user can see it and remove it.
  function favoriteItems() {
    return favorites.map(id => byId[id] || {
      type: 'missing', id, title: id.slice(id.indexOf(':') + 1), icon: 'fa-question-circle-o',
      subtitle: 'Not found. It was removed or renamed.', actions: [],
    });
  }
  // The star on each row adds or removes a favorite, so the action list has no favorite action.
  // A favorite that is "not found" has no actions: the star is the only control.
  function actionsFor(it) { return it.type === 'missing' ? [] : it.actions; }

  // Optimistic change: show the new list at once, then save it. If the save fails, go back and tell the user.
  function changeFavorite(action, it, extra, newList) {
    const before = favorites.slice();
    favorites = newList; favWrites++;
    writeCache(); rerender();
    return $.post(FAVORITES_URL, Object.assign({ action, id: it.id }, extra || {})).then(res => {
      let r = {};
      try { r = typeof res === 'string' ? JSON.parse(res) : res; } catch (e) { /* not JSON */ }
      if (r.error || !r.favorites) { favorites = before; setStatus(r.error || 'Omnisearch cannot save the favorites.'); }
      else if (favWrites === 1) favorites = r.favorites;     // the last change in progress: use the server list
    }, () => { favorites = before; setStatus('Omnisearch cannot save the favorites.'); })
      .always(() => { favWrites--; writeCache(); rerender(); });
  }
  function toggleFavorite(it) {
    return isFav(it.id) ? changeFavorite('remove', it, null, favorites.filter(id => id !== it.id))
                        : changeFavorite('add', it, null, favorites.concat(it.id));
  }
  function moveFavorite(it, dir) {
    const i = favorites.indexOf(it.id), to = i + (dir === 'up' ? -1 : 1);
    if (i < 0 || to < 0 || to >= favorites.length) return;
    const list = favorites.slice(); [list[i], list[to]] = [list[to], list[i]];
    return changeFavorite('move', it, { dir }, list);           // rerender keeps the moved item selected
  }

  /* ---------- recent ---------- */
  function loadRecent() {
    try { const r = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(r) ? r : []; }
    catch (e) { return []; }
  }
  function saveRecent(list) { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (e) { /* private mode */ } }
  function addRecent(it) {
    if (!SHOW_RECENT || !it.id || it.type === 'missing') return;   // Hidden: do not record
    saveRecent([it.id].concat(loadRecent().filter(id => id !== it.id)).slice(0, RECENT_KEEP));
  }
  // Most recent first; items that are favorites or no longer exist are left out.
  function recentItems() {
    return loadRecent().filter(id => byId[id] && !(SHOW_FAV && isFav(id))).slice(0, RECENT_SHOW).map(id => byId[id]);
  }

  /* ---------- actions ---------- */
  function dockerEvent(action, it) {
    setStatus(`${it.title}: Omnisearch ${VERB[action]} the container. Wait.`, true);
    return $.post(DOCKER_EVENTS, { action, container: it.cid }).then(res => {
      // Events.php answers {success: true} or {success|error: "message"}.
      let r = {};
      try { r = typeof res === 'string' ? JSON.parse(res) : res; } catch (e) { /* not JSON */ }
      setStatus(r.success === true ? `${it.title}: The ${action} is complete.`
        : `${it.title}: ${r.error || r.success || 'Unraid sent an unknown response.'}`);
      return loadIndex().then(() => rerender());
    }, () => setStatus(`${it.title}: The ${action} failed.`));
  }
  function run(it, actionId) {
    addRecent(it);
    switch (actionId) {
      case 'open':    close(); location.assign(it.url); break;
      case 'webui':   close(); window.open(it.url, '_blank', 'noopener'); break;
      case 'docker':  close(); location.assign('/Docker'); break;
      case 'logs':    close(); openTerminal('docker', it.title, '.log'); break;
      case 'console': close(); openTerminal('docker', it.title, it.shell || 'sh'); break;
      case 'start': case 'restart': dockerEvent(actionId, it); break;
      case 'stop':
        if (confirm(`Stop the ${it.title} container?`)) dockerEvent('stop', it);
        break;
    }
  }

  /* ---------- UI ---------- */
  function build() {
    $overlay = $('<div id="omnisearch" role="dialog" aria-label="Search">').hide();
    const $box = $('<div class="omni-box">').appendTo($overlay);
    $input = $('<input class="omni-input" type="text" autocomplete="off" spellcheck="false" placeholder="Search containers, settings, and pages">').appendTo($box);
    $list = $('<ul class="omni-results" role="listbox">').appendTo($box);
    $status = $('<div class="omni-status">').appendTo($box);
    const $footer = $('<div class="omni-hint">').appendTo($box);
    // Footer: key hints drawn as small key caps, then the settings cog.
    const $keys = $('<span class="omni-keys">').appendTo($footer);
    const hints = [[['↑', '↓'], 'Select'], [['←', '→'], 'Action'], [['Enter'], 'Run']];
    hints.forEach(([keys, label]) => {
      const $h = $('<span class="omni-key-hint">').appendTo($keys);
      keys.forEach(k => $h.append($('<kbd class="omni-kbd omni-kbd-small">').text(k)));
      $h.append(document.createTextNode(label));
    });
    $('<a class="omni-settings" title="Omnisearch settings" aria-label="Omnisearch settings">')
      .attr('href', SETTINGS_URL).append('<i class="fa fa-cog"></i>')
      .on('mousedown', e => e.preventDefault())               // keep focus in the search box
      .on('click', () => close())
      .appendTo($footer);
    $overlay.on('mousedown', e => { if (e.target === $overlay[0]) close(); });
    $input.on('input', () => { selected = 0; actionSel = 0; render($input.val()); });
    $input.on('keydown', onKey);
    $('body').append($overlay);
  }

  // A list heading. It is not a result: arrow keys skip it.
  function heading(text, $extra) {
    const $h = $('<li class="omni-section" role="presentation">').append($('<span>').text(text));
    if ($extra) $h.append($extra);
    return $h;
  }
  function keyHint(keys, label) {
    const $h = $('<span class="omni-key-hint">');
    keys.forEach(k => $h.append($('<kbd class="omni-kbd omni-kbd-small">').text(k)));
    return $h.append(document.createTextNode(label));
  }

  // Draw again with the same search text, and keep the same item selected if it is still in the list.
  function rerender() {
    if (!$list) return;
    const id = results[selected] && results[selected].id, act = actionSel;
    render($input.val());
    const i = id ? results.findIndex(r => r.id === id) : -1;
    if (i >= 0 && i !== selected) { selected = i; actionSel = act; render($input.val()); }
  }

  function render(query) {
    const empty = !query.trim();
    // With an empty search box the list shows two groups: Favorites, then Recent.
    let groups;
    if (empty) {
      const fav = SHOW_FAV ? favoriteItems() : [], rec = SHOW_RECENT ? recentItems() : [];
      const favGroup = fav.length && { head: heading('Favorites', fav.length > 1 ? keyHint(['Alt', '↑', '↓'], 'Move') : null), items: fav };
      const recGroup = rec.length && { head: heading('Recent', $('<a class="omni-clear" href="#">').text('Clear')
        .on('mousedown', e => { e.preventDefault(); saveRecent([]); render($input.val()); })), items: rec };
      const byList = { favorites: favGroup, recent: recGroup };
      groups = LIST_ORDER.map(name => byList[name]).filter(Boolean);
    } else {
      groups = [{ head: null, items: search(query) }];
    }
    results = [].concat(...groups.map(g => g.items));
    resultActs = results.map(actionsFor);
    if (selected >= results.length) selected = Math.max(0, results.length - 1);
    if (actionSel >= (resultActs[selected] || []).length) actionSel = 0;
    const headAt = new Map();                                  // result index -> heading before it
    let n = 0;
    groups.forEach(g => { if (g.head && g.items.length) headAt.set(n, g.head); n += g.items.length; });

    $list.empty();
    results.forEach((it, i) => {
      if (headAt.has(i)) $list.append(headAt.get(i));
      const acts = resultActs[i];
      const $li = $('<li class="omni-item" role="option">').toggleClass('selected', i === selected)
        .toggleClass('omni-missing', it.type === 'missing');
      const $icon = $('<span class="omni-icon">');
      if (it.icon && it.icon.startsWith('fa-')) $icon.append($('<i class="fa">').addClass(it.icon));
      else if (it.icon) $icon.append($('<img alt="">').attr('src', it.icon));
      const $text = $('<span class="omni-text">')
        .append($('<span class="omni-title">').text(it.title))
        .append($('<span class="omni-sub">').text(it.subtitle || ''));
      $li.append($icon, $text);
      if (it.state) $li.append($('<span class="omni-state">').addClass(it.state).text(it.state));
      const fav = isFav(it.id);
      if (SHOW_FAV) $('<button type="button" class="omni-star">').toggleClass('omni-star-on', fav)
        .attr({ title: fav ? 'Remove from Favorites' : 'Add to Favorites', 'aria-label': fav ? 'Remove from Favorites' : 'Add to Favorites' })
        .append($('<i class="fa">').addClass(fav ? 'fa-star' : 'fa-star-o'))
        .on('mousedown', e => { e.preventDefault(); e.stopPropagation(); toggleFavorite(it); })
        .appendTo($li);
      if (i === selected && acts.length > 1) {
        const $acts = $('<span class="omni-actions">');
        acts.forEach((a, ai) => $acts.append(
          $('<button type="button" class="omni-action">').text(a.label).toggleClass('active', ai === actionSel)
            .on('mousedown', e => { e.preventDefault(); e.stopPropagation(); run(it, a.id); })));
        $text.append($acts);
      }
      $li.on('mousedown', e => { e.preventDefault(); if (acts.length) run(it, acts[0].id); });
      $list.append($li);
    });
    if (!empty && !results.length && !loading) setStatus('No results.', true);
    else if (empty && !results.length && !loading)
      setStatus(SHOW_FAV ? 'Type to search. To add a favorite, click the star on a result.' : 'Type to search.', true);
    else if (!loading && statusTransient) setStatus('');
  }

  function onKey(e) {
    const it = results[selected], acts = resultActs[selected] || [];
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {    // reorder favorites
      e.preventDefault();
      if (SHOW_FAV && it && !$input.val().trim() && isFav(it.id)) moveFavorite(it, e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    switch (e.key) {
      case 'Escape': e.preventDefault(); close(); return;
      case 'ArrowDown': e.preventDefault(); selected = Math.min(selected + 1, results.length - 1); actionSel = 0; break;
      case 'ArrowUp': e.preventDefault(); selected = Math.max(selected - 1, 0); actionSel = 0; break;
      case 'ArrowRight': if (!it || $input[0].selectionStart < $input.val().length) return;
        e.preventDefault(); actionSel = Math.min(actionSel + 1, acts.length - 1); break;
      case 'ArrowLeft': if (!it || actionSel === 0) return;
        e.preventDefault(); actionSel--; break;
      case 'Enter': e.preventDefault(); if (it && acts.length) run(it, acts[actionSel].id); return;
      default: return;
    }
    render($input.val());
  }

  // transient: a status that the next search clears ("Wait…", "No results."). Results of actions stay.
  let statusTransient = false;
  function setStatus(text, transient) { statusTransient = !!transient; if ($status) $status.text(text); }

  function open() {
    if (!$overlay) build();
    // Don't open over another webGui modal (sweetalert, plugin dialogs).
    if ($('[role="modal"]').is(':visible') || $('.sweet-alert').is(':visible')) return;
    $overlay.show(); isOpenNow = true;
    $input.val('').trigger('focus');
    selected = 0; actionSel = 0;
    setStatus('');
    const refresh = loadIndex();          // current data from the server, in the background
    render('');                           // at once, from the cache
    refresh.then(changed => { if (changed && isOpen()) rerender(); });
  }
  function close() { if ($overlay) $overlay.hide(); isOpenNow = false; }
  function isOpen() { return isOpenNow; }

  window.addEventListener('keydown', e => {
    if (e.target && e.target.closest && e.target.closest('[data-omnisearch-settings-record]')) return;  // settings page is recording
    // Capture phase + stopPropagation: our shortcut wins over page handlers (e.g. GUI Search on Ctrl+K).
    if (isHotkey(e)) { e.preventDefault(); e.stopPropagation(); isOpen() ? close() : open(); }
  }, true);

  window.omnisearch = { open, close, reload: () => loadIndex().then(() => rerender()), parseHotkey, hotkeyFromEvent, formatHotkey, isMac: IS_MAC };
})();

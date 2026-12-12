(function () {
  'use strict';
  const cfg = window.omnisearchConfig || {};
  const MAX_RESULTS = 12;
  const DOCKER_EVENTS = '/plugins/dynamix.docker.manager/include/Events.php';
  const VM_AJAX = '/plugins/dynamix.vm.manager/include/VMajax.php';
  const SETTINGS_URL = '/Settings/Omnisearch';
  const FAVORITES_URL = '/plugins/omnisearch/include/favorites.php';
  // Kept in localStorage: it changes on every use, and writing it to the flash drive would wear it out.
  const RECENT_KEY = 'omnisearch.recent', RECENT_KEEP = 20, RECENT_SHOW = 5;
  const SHOW_FAV = cfg.favorites !== false, SHOW_RECENT = cfg.recent !== false;
  const LIST_ORDER = cfg.order;
  const STRINGS = cfg.strings || {};
  const t = (key, ...args) => (STRINGS[key] || key).replace(/%(\d)/g, (m, n) => args[n - 1] ?? m);

  let items = [], byId = {}, favorites = [], unavailable = [], loading = null;
  let isOpenNow = false;   // :visible depends on layout
  let favWrites = 0, favFailed = false;   // optimistic changes the server hasn't confirmed yet
  let confirmed = [];   // last list the server confirmed (the cache until it answers)
  let results = [], resultActs = [], selected = 0, actionSel = 0;
  let statusKind = '', statusTimer = null;
  let $overlay, $input, $list, $status;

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
    if (!code || /^(control|alt|shift|meta|os)(left|right)?$/.test(code)) return null;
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
  const hotkey = parseHotkey(cfg.hotkey);
  function isHotkey(e) {
    return (e.code || '').toLowerCase() === hotkey.code &&
      MODS.every(m => e[m + 'Key'] === hotkey[m]);
  }

  const CACHE_KEY = 'omnisearch.index.v2';
  try { localStorage.removeItem('omnisearch.index.v1'); } catch (e) {}   // pre-v2 cache
  function setIndex(newItems, newFavorites, newUnavailable) {
    items = newItems;
    byId = Object.fromEntries(items.map(it => [it.id, it]));
    favorites = newFavorites;
    unavailable = newUnavailable;
  }
  function readCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && Array.isArray(c.items)) setIndex(c.items, Array.isArray(c.favorites) ? c.favorites : [], Array.isArray(c.unavailable) ? c.unavailable : []);
    } catch (e) {}
  }
  function writeCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ items, favorites, unavailable, savedAt: Date.now() })); }
    catch (e) {}
  }
  // Names, icons and links come from container templates, VMs and plugins, so treat them as hostile:
  // text only goes in through .text(), and links and icons have to pass these checks.
  const safeUrl = url => typeof url === 'string' && (/^https?:\/\//i.test(url) || /^\/(?![\/\\])/.test(url)) ? url : null;
  const safeImage = src => typeof src === 'string' && (/^data:image\/(png|gif|jpeg|webp);/i.test(src) || safeUrl(src)) ? src : null;
  const safeIconClass = icon => /^(fa|icon)-[A-Za-z0-9-]+$/.test(icon || '') ? icon : null;
  // A request already in flight may have started before the change, so wait for it and ask again.
  const reloadIndex = () => loading ? loading.then(() => loadIndex()) : loadIndex();
  const parseJSON = res => { try { return (typeof res === 'string' ? JSON.parse(res) : res) || {}; } catch (e) { return {}; } };
  readCache();
  confirmed = favorites;

  // Resolves true if the data changed. Concurrent callers share one request.
  function loadIndex() {
    if (loading) {
      if (!items.length) setStatus(t('loading'), 'hint');
      return loading;
    }
    if (!items.length) setStatus(t('loading'), 'hint');
    loading = $.getJSON(cfg.index).then(data => {
      const before = JSON.stringify([items, favorites, unavailable]);
      const failed = data.failed || [];
      const kept = items.filter(it => failed.includes(it.type));
      // The server's list may not include an optimistic change yet.
      if (Array.isArray(data.favorites)) confirmed = data.favorites;
      const favs = favWrites || !Array.isArray(data.favorites) ? favorites : data.favorites;
      setIndex((data.items || []).concat(kept), favs, data.unavailable || []);
      writeCache();
      if (!statusIsAction()) {
        if (data.favoritesError) setStatus(data.favoritesError, 'error');
        else if (failed.length) setStatus(t('sourceFailed'), 'warn');
        else if (statusIsHint()) setStatus('');
      }
      return JSON.stringify([items, favorites, unavailable]) !== before;
    }, xhr => {
      console.warn('omnisearch: index request failed', xhr.status, xhr.responseText);
      if (!statusIsAction()) setStatus(t(items.length ? 'refreshFailed' : 'loadFailed'), items.length ? 'warn' : 'error');
      return false;
    }).always(() => { loading = null; });
    return loading;
  }

  if (!items.length) {
    const prefill = () => { if (!items.length && !loading) loadIndex(); };
    const whenIdle = () => ('requestIdleCallback' in window
      ? window.requestIdleCallback(prefill, { timeout: 5000 }) : setTimeout(prefill, 1000));
    if (document.readyState === 'complete') whenIdle(); else window.addEventListener('load', whenIdle, { once: true });
  }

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
  const TYPE_BOOST = { container: 50, vm: 50, share: 30, disk: 30, user: 20 };
  function search(query) {
    query = query.trim();
    if (!query) return [];
    return items
      .map(it => ({ it, s: Math.max(score(query, it.title), score(query, it.en || '') * 0.9, score(query, it.subtitle || '') * 0.5) }))
      .filter(r => r.s > 0)
      .sort((a, b) => (b.s + (TYPE_BOOST[b.it.type] || 0)) - (a.s + (TYPE_BOOST[a.it.type] || 0)))
      .slice(0, MAX_RESULTS)
      .map(r => r.it);
  }

  const isFav = id => favorites.includes(id);
  function favoriteItems() {
    return favorites.map(id => byId[id] || {
      type: 'missing', id, title: id.slice(id.indexOf(':') + 1), icon: 'fa-question-circle-o',
      subtitle: unavailable.includes(id.slice(0, id.indexOf(':'))) ? t(id.slice(0, id.indexOf(':')) + 'Unavailable') : t('missing'), actions: [],
    });
  }
  function actionsFor(it) { return it.type === 'missing' ? [] : it.actions; }

  // Rolling back locally breaks if other changes are still in flight, so on failure wait for all of them
  // and resync from the server.
  function changeFavorite(action, it, extra, newList) {
    favorites = newList; favWrites++;
    writeCache(); rerender();
    const fail = error => { favFailed = true; setStatus(error || t('favSaveFailed'), 'error'); };
    return $.post(FAVORITES_URL, Object.assign({ action, id: it.id }, extra || {})).then(res => {
      const r = parseJSON(res);
      if (!Array.isArray(r.favorites)) return fail(r.error);
      confirmed = r.favorites;
      if (favWrites === 1 && !favFailed) favorites = r.favorites;   // only the last response is current
    }, xhr => fail(parseJSON(xhr.responseText).error))
      .then(settleFavorites);
  }
  function settleFavorites() {
    if (--favWrites > 0 || !favFailed) { writeCache(); rerender(); return; }
    favFailed = false;
    // If the resync fails too, fall back to the last confirmed list; the one on screen has the refused change.
    const fallBack = why => { console.warn('omnisearch: favorites resync failed', why); favorites = confirmed; };
    return $.getJSON(FAVORITES_URL).then(r => {
      if (Array.isArray(r.favorites)) favorites = confirmed = r.favorites;
      else fallBack(r);
    }, xhr => fallBack(xhr.status))
      .always(() => { writeCache(); rerender(); });
  }
  function toggleFavorite(it) {
    return isFav(it.id) ? changeFavorite('remove', it, null, favorites.filter(id => id !== it.id))
                        : changeFavorite('add', it, null, favorites.concat(it.id));
  }
  function moveFavorite(it, dir) {
    const i = favorites.indexOf(it.id), to = i + (dir === 'up' ? -1 : 1);
    if (i < 0 || to < 0 || to >= favorites.length) return;
    const list = favorites.slice(); [list[i], list[to]] = [list[to], list[i]];
    return changeFavorite('move', it, { dir }, list);
  }

  function loadRecent() {
    try { const r = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(r) ? r : []; }
    catch (e) { return []; }
  }
  function saveRecent(list) { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (e) {} }
  function addRecent(it) {
    if (!SHOW_RECENT || !it.id || it.type === 'missing') return;
    saveRecent([it.id].concat(loadRecent().filter(id => id !== it.id)).slice(0, RECENT_KEEP));
  }
  function recentItems() {
    return loadRecent().filter(id => byId[id] && !(SHOW_FAV && isFav(id))).slice(0, RECENT_SHOW).map(id => byId[id]);
  }

  // Keyed by item and action, so a double click is ignored but Force stop still works while
  // VMajax.php sits on a Stop for up to 30 s.
  const busy = new Set();
  const newest = {};   // item id => token of its latest command; older ones stay quiet
  const busyKey = (it, a) => it.id + ' ' + a.id;
  const inProgress = (it, a) => Boolean(a.docker || a.vm) && busy.has(busyKey(it, a));
  // reply(answer) returns true or an error message. done runs on the answer, after once the list has
  // refreshed. Both get report(), which goes quiet once a newer command for the same item starts.
  function command(it, a, { url, data, reply, done, after }) {
    const msg = a.msg || a.id, token = {};
    const report = (text, kind) => { if (newest[it.id] === token) setStatus(text, kind); };
    busy.add(busyKey(it, a)); newest[it.id] = token;
    report(t(msg + 'Wait', it.title), 'busy');
    let ok = false;
    return $.post(url, data).then(res => {
      const r = parseJSON(res), result = reply(r);
      ok = result === true;
      if (ok) report(t(msg + 'Done', it.title), 'done');
      else report(t('commandMessage', it.title, result || t('unknownResponse')), 'error');
      if (done) done(ok, r, report);
    }, (xhr, textStatus) => {
      // It may have run anyway (a VM stop can hold the request for 30 s), so the list still refreshes.
      console.warn('omnisearch: command failed', a.id, xhr.status, textStatus);
      report(t(msg + 'Failed', it.title), 'error');
      if (done) done(false, {}, report);
    }).then(() => reloadIndex()).then(() => {
      if (after) after(ok, report);
      rerender();
    }).always(() => {   // runs even if a step above throws
      busy.delete(busyKey(it, a));
      if (newest[it.id] === token) delete newest[it.id];
    });
  }
  // Events.php returns {success: true}, or an error message in success or error.
  const dockerEvent = (it, a) => command(it, a, {
    url: DOCKER_EVENTS, data: { action: a.docker, container: it.cid }, reply: r => r.success === true || r.error || r.success,
  });
  function vmEvent(it, a) {
    // Open the window now, while we still have the click; popup blockers stop it after the reply.
    const win = a.vm === 'domain-start-console' ? window.open('', '_blank') : null;
    return command(it, a, {
      url: VM_AJAX, data: { action: a.vm, uuid: it.uuid }, reply: r => r.success === true || r.error,
      done: (ok, r, report) => {
        if (win && ok && safeUrl(r.vmrcurl)) win.location.href = r.vmrcurl;
        else if (win) win.close();
        if (a.vm === 'domain-start-console' && ok && !win) report(t('popupBlocked', it.title), 'warn');
      },
      // VMajax.php reports a stop as done after 30 s even if the guest ignored the shutdown request.
      after: (ok, report) => {
        const stillRunning = (byId[it.id] || {}).state === 'running';
        if (ok && a.vm === 'domain-stop' && stillRunning) report(t('vmStopIgnored', it.title), 'warn');
      },
    });
  }
  // Actions with a confirm key turn their row into a question first (askRow). phase is 'enter' for the
  // first render, 'leave' while it animates out, '' otherwise.
  let asking = null;
  const ASK_LEAVE_MAX_MS = 1000;   // fallback if animationend never fires
  const reducedMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function run(it, a) {
    if (inProgress(it, a)) return;
    if (a.confirm) { asking = { it, a, phase: 'enter' }; rerender(); if (asking) asking.phase = ''; return; }
    perform(it, a);
  }
  // Look the item up again: a refresh may have changed or removed it while the question was up.
  function answer() {
    if (!asking || asking.phase === 'leave') return;
    const id = asking.it.id, actionId = asking.a.id;
    asking = null;
    const it = byId[id], a = it && actionsFor(it).find(x => x.id === actionId);
    rerender();
    if (a && !inProgress(it, a)) perform(it, a);
  }
  // Esc and × animate out; typing or moving the selection drops the question at once.
  function cancelAsk(animate) {
    if (!asking || asking.phase === 'leave') return;
    if (!animate || reducedMotion()) { asking = null; rerender(); return; }
    asking.phase = 'leave';
    const leaving = asking, $row = $list.find('.omni-asking').addClass('omni-asking-leave');
    const finish = () => { if (asking === leaving) { asking = null; rerender(); } };
    $row.find('.omni-ask-text').one('animationend', finish);
    setTimeout(finish, ASK_LEAVE_MAX_MS);
  }
  function perform(it, a) {
    addRecent(it);
    if (a.docker) dockerEvent(it, a);
    else if (a.vm) vmEvent(it, a);
    else if (a.terminal) {
      if (a.terminal[0] !== 'docker') return console.warn('omnisearch: terminal refused', a.terminal);
      close(); openTerminal(...a.terminal.map(String));
    } else {
      const url = safeUrl(a.url || it.url);
      if (!url) return console.warn('omnisearch: link refused', a.url || it.url);
      close();
      if (a.newTab) window.open(url, '_blank', 'noopener'); else location.assign(url);
    }
  }

  function build() {
    $overlay = $('<div id="omni-overlay" role="dialog">').attr('aria-label', t('search')).hide();
    const $box = $('<div class="omni-box">').appendTo($overlay);
    $input = $('<input class="omni-input" type="text" autocomplete="off" spellcheck="false">').attr('placeholder', t('placeholder')).appendTo($box);
    $list = $('<ul class="omni-results" role="listbox">').appendTo($box);
    $status = $('<div class="omni-status" role="status" aria-live="polite">').appendTo($box);
    const $footer = $('<div class="omni-hint">').appendTo($box);
    const $keys = $('<span class="omni-keys">').appendTo($footer);
    [[['↑', '↓'], t('hintSelect')], [['←', '→'], t('hintAction')], [['Enter'], t('hintRun')]].forEach(([keys, label]) => $keys.append(keyHint(keys, label)));
    $('<a class="omni-settings">').attr({ title: t('settings'), 'aria-label': t('settings') })
      .attr('href', SETTINGS_URL).append('<i class="fa fa-cog"></i>')
      .on('mousedown', e => e.preventDefault())               // keep focus in the search box
      .on('click', () => close())
      .appendTo($footer);
    $overlay.on('mousedown', e => { if (e.target === $overlay[0]) close(); });
    $input.on('input', () => { cancelAsk(); selected = 0; actionSel = 0; render($input.val()); });
    $input.on('keydown', onKey);
    $('body').append($overlay);
  }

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

  function rerender() {
    if (!$list) return;
    const id = results[selected] && results[selected].id, act = actionSel;
    render($input.val());
    const i = id ? results.findIndex(r => r.id === id) : -1;
    if (i >= 0 && i !== selected) { selected = i; actionSel = act; render($input.val()); }
  }

  function emptyGroups() {
    const fav = SHOW_FAV ? favoriteItems() : [], rec = SHOW_RECENT ? recentItems() : [];
    const byList = {
      favorites: fav.length && { head: heading(t('favorites'), fav.length > 1 ? keyHint(['Alt', '↑', '↓'], t('hintMove')) : null), items: fav },
      recent: rec.length && { head: heading(t('recent'), $('<a class="omni-clear" href="#">').text(t('clear'))
        .on('mousedown', e => { e.preventDefault(); saveRecent([]); render($input.val()); })), items: rec },
    };
    return LIST_ORDER.map(name => byList[name]).filter(Boolean);
  }

  // Subtitle: the <confirm>Detail string if there is one, else how to answer.
  function askRow(it, i) {
    const { a, phase } = asking, question = t(a.confirm, it.title);
    const detail = STRINGS[a.confirm + 'Detail'] ? t(a.confirm + 'Detail', it.title) : t('confirmHint');
    const $li = $('<li class="omni-item omni-asking" role="option">').toggleClass('omni-selected', i === selected)
      .toggleClass('omni-asking-enter', phase === 'enter').toggleClass('omni-asking-leave', phase === 'leave')
      .attr('aria-label', question + ' ' + detail);
    const press = fn => e => { e.preventDefault(); e.stopPropagation(); fn(); };
    if (phase === 'enter') $li.append($('<span class="omni-ask-ghost" aria-hidden="true">').text(it.title));
    $('<button type="button" class="omni-ask-cancel">').attr({ title: t('cancel') + ' (Esc)', 'aria-label': t('cancel') })
      .append('<i class="fa fa-times" aria-hidden="true"></i>').on('mousedown', press(() => cancelAsk(true))).appendTo($li);
    $('<span class="omni-text omni-ask-text">').append($('<span class="omni-title">').text(question),
      $('<span class="omni-sub">').text(detail)).appendTo($li);
    $('<button type="button" class="omni-ask-yes">').text(a.label).append(' ', $('<kbd class="omni-kbd omni-kbd-small">').text('Enter'))
      .on('mousedown', press(answer)).appendTo($li);
    return $li.on('mousedown', e => e.preventDefault());
  }

  function row(it, i) {
    if (asking && asking.it.id === it.id) return askRow(it, i);
    const acts = resultActs[i], fav = isFav(it.id);
    const $li = $('<li class="omni-item" role="option">').toggleClass('omni-selected', i === selected)
      .toggleClass('omni-missing', it.type === 'missing');
    const $icon = $('<span class="omni-icon">');
    const iconClass = safeIconClass(it.icon), image = !iconClass && safeImage(it.icon);
    if (iconClass) $icon.append($('<i>').addClass(iconClass.startsWith('fa-') ? 'fa ' + iconClass : iconClass));
    else if (image) $icon.append($('<img alt="">').attr('src', image));
    const $text = $('<span class="omni-text">').append($('<span class="omni-title">').text(it.title));
    const showActs = i === selected && acts.length > 1;
    if (showActs) $li.attr('title', it.subtitle || '');
    else $text.append($('<span class="omni-sub">').text(it.subtitle || ''));
    $li.append($icon, $text);
    if (it.state) $li.append($('<span class="omni-state">').addClass('omni-state-' + it.state).text(t(it.state)));
    if (SHOW_FAV) $('<button type="button" class="omni-star">').toggleClass('omni-star-on', fav)
      .attr({ title: t(fav ? 'favRemove' : 'favAdd'), 'aria-label': t(fav ? 'favRemove' : 'favAdd') })
      .append($('<i class="fa">').addClass(fav ? 'fa-star' : 'fa-star-o'))
      .on('mousedown', e => { e.preventDefault(); e.stopPropagation(); toggleFavorite(it); })
      .appendTo($li);
    // Actions replace the subtitle so the row height doesn't change with the selection.
    if (showActs) {
      const $acts = $('<span class="omni-actions">');
      acts.forEach((a, ai) => $acts.append(
        $('<button type="button" class="omni-action">').text(a.label).toggleClass('omni-active', ai === actionSel)
          .on('mousedown', e => { e.preventDefault(); e.stopPropagation(); run(it, a); })));
      $text.append($acts);
    }
    // mousemove because mouseenter also fires when the list redraws under a still pointer. Hover doesn't
    // select while a question is open, so Enter always answers it.
    return $li.on('mousemove', () => { if (!asking && selected !== i) { selected = i; actionSel = 0; render($input.val()); } })
      .on('mousedown', e => { e.preventDefault(); if (acts.length) run(it, acts[0]); });
  }

  function render(query) {
    const empty = !query.trim();
    const groups = empty ? emptyGroups() : [{ head: null, items: search(query) }];
    results = [].concat(...groups.map(g => g.items));
    resultActs = results.map(actionsFor);
    if (asking && !results.some((r, i) => r.id === asking.it.id && resultActs[i].some(x => x.id === asking.a.id))) asking = null;
    if (selected >= results.length) selected = Math.max(0, results.length - 1);
    if (actionSel >= (resultActs[selected] || []).length) actionSel = 0;

    $list.empty();
    let n = 0;
    groups.forEach(g => {
      if (g.head && g.items.length) $list.append(g.head);
      g.items.forEach(it => $list.append(row(it, n++)));
    });
    const active = $list.find('.omni-action.omni-active')[0];
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const waiting = loading && !items.length;
    if (waiting) return;
    const none = !results.length, canReplaceStatus = statusIsHint() || !statusKind;
    if (none && canReplaceStatus) setStatus(t(empty ? (SHOW_FAV ? 'typeToSearchFav' : 'typeToSearch') : 'noResults'), 'hint');
    else if (!none && statusIsHint()) setStatus('');
  }

  const SELECT_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  function onKey(e) {
    // Ignore key repeat so holding Enter can't answer the question it just opened. jQuery's event has
    // no repeat, hence originalEvent.
    if (e.key === 'Enter' && (e.originalEvent || e).repeat) { e.preventDefault(); return; }
    if (asking && (e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault(); e.stopPropagation();
      return e.key === 'Enter' ? answer() : cancelAsk(true);
    }
    if (asking && SELECT_KEYS.includes(e.key)) cancelAsk(false);   // the question belongs to the old selection
    const it = results[selected], acts = resultActs[selected] || [];
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      if (SHOW_FAV && it && !$input.val().trim() && isFav(it.id)) moveFavorite(it, e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    switch (e.key) {
      case 'Escape': e.preventDefault(); close(); return;
      case 'ArrowDown': e.preventDefault(); selected = Math.min(selected + 1, results.length - 1); actionSel = 0; break;
      case 'ArrowUp': e.preventDefault(); selected = Math.max(selected - 1, 0); actionSel = 0; break;
      case 'ArrowRight': if (!acts.length || $input[0].selectionStart < $input.val().length) return;
        e.preventDefault(); actionSel = Math.min(actionSel + 1, acts.length - 1); break;
      case 'ArrowLeft': if (!it || actionSel === 0) return;
        e.preventDefault(); actionSel--; break;
      case 'Enter': e.preventDefault(); if (it && acts.length) run(it, acts[actionSel]); return;
      default: return;
    }
    render($input.val());
  }

  // hint: replaced by the next search or refresh. busy: until the action finishes. done: clears after 5 s.
  // warn, error: until the next message. Refreshes leave busy and error alone.
  const STATUS_ICONS = { busy: 'fa-circle-o-notch fa-spin', done: 'fa-check', warn: 'fa-exclamation-triangle', error: 'fa-times-circle' };
  const DONE_SHOWN_MS = 5000;
  const statusIsHint = () => statusKind === 'hint';
  const statusIsAction = () => statusKind === 'busy' || statusKind === 'error';
  function setStatus(text, kind) {
    clearTimeout(statusTimer);
    statusKind = text ? kind : '';
    if (!$status) return;
    $status.attr('class', 'omni-status' + (text ? ' omni-status-' + kind : '')).empty();
    if (!text) return;
    if (STATUS_ICONS[kind]) $status.append($('<i class="fa" aria-hidden="true">').addClass(STATUS_ICONS[kind]));
    $status.append($('<span>').text(text));
    if (kind === 'done') statusTimer = setTimeout(() => setStatus(''), DONE_SHOWN_MS);
  }

  function open() {
    if (!$overlay) build();
    if ($('[role="modal"]').is(':visible') || $('.sweet-alert').is(':visible')) return;
    $overlay.show(); isOpenNow = true;
    $input.val('').trigger('focus');
    selected = 0; actionSel = 0;
    setStatus('');
    const refresh = loadIndex();
    render('');
    refresh.then(changed => { if (changed && isOpen()) rerender(); });
  }
  function close() { asking = null; if ($overlay) $overlay.hide(); isOpenNow = false; }
  function isOpen() { return isOpenNow; }

  window.addEventListener('keydown', e => {
    if (e.target && e.target.closest && e.target.closest('[data-omnisearch-settings-record]')) return;
    // Capture phase, so this runs before the webGui's own handlers (GUI Search also uses Ctrl+K).
    if (isHotkey(e)) { e.preventDefault(); e.stopPropagation(); isOpen() ? close() : open(); }
  }, true);

  window.omnisearch = { open, close, reload: () => loadIndex().then(() => rerender()), parseHotkey, hotkeyFromEvent, formatHotkey, isMac: IS_MAC };
})();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const TOOL = path.join(ROOT, 'tools/build-translations.mjs');
const EN = path.join(ROOT, 'translations/en_US.json');

let pass = 0, fail = 0;
const ok = (cond, msg) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + msg); };

function build(files) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-tr-')), out = src + '-out';
  fs.copyFileSync(EN, path.join(src, 'en_US.json'));
  for (const [name, json] of Object.entries(files)) fs.writeFileSync(path.join(src, name), typeof json === 'string' ? json : JSON.stringify(json));
  try {
    const msg = execFileSync(process.execPath, [TOOL, out, src], { encoding: 'utf8', stdio: 'pipe' });
    return { rc: 0, msg, out };
  } catch (e) { return { rc: e.status, msg: e.stderr, out }; }
}

(async () => {
  const { langKey } = await import(TOOL);
  ok(langKey('Wait. Omnisearch loads the search list.') === 'Wait Omnisearch loads the search list', 'punctuation removed');
  ok(langKey('Stop the %1 container?') === 'Stop the %1 container', 'placeholder kept');
  ok(langKey('yes') === 'yes.', 'INI words get a dot, as in Unraid');
  ok(langKey('a\\b') === 'a\\b', 'backslash kept, as in Unraid');

  let r = build({ 'de_DE.json': { searchBox: { noResults: 'Keine Ergebnisse.' }, containers: { stopConfirm: 'Container %1 stoppen?' },
    help: { omnisearch_settings_order_plug: '<p>Hilfe</p>' } } });
  ok(r.rc === 0 && /English, de_DE/.test(r.msg), 'valid translation builds: ' + r.msg.trim());
  const txt = fs.readFileSync(path.join(r.out, 'languages/de_DE/omnisearch.txt'), 'utf8');
  const en = JSON.parse(fs.readFileSync(EN, 'utf8'));   // the expected lines follow the current English
  ok(txt.includes(`\n${langKey(en.searchBox.noResults)}=Keine Ergebnisse.\n`), 'key is the English text without punctuation');
  ok(txt.includes(`\n${langKey(en.containers.stopConfirm)}=Container %1 stoppen?\n`) && langKey(en.containers.stopConfirm).includes('%1'), 'placeholders kept');
  ok(txt.includes(':omnisearch_settings_order_plug:\n<p>Hilfe</p>\n:end'), 'help block');
  ok(JSON.parse(fs.readFileSync(path.join(r.out, 'include/strings.json'), 'utf8')).noResults === en.searchBox.noResults, 'English strings.json');

  for (const [name, file, json, want] of [
    ['unknown key', 'de_DE.json', { searchBox: { noSuchKey: 'x' } }, 'unknown key "noSuchKey"'],
    ['unknown section', 'de_DE.json', { other: {} }, 'unknown section "other"'],
    ['missing placeholder', 'de_DE.json', { containers: { stopConfirm: 'Stoppen?' } }, 'placeholders %1'],
    ['two lines', 'de_DE.json', { searchBox: { noResults: 'a\nb' } }, 'one line'],
    ['unknown help', 'de_DE.json', { help: { nope_plug: 'x' } }, 'unknown help "nope_plug"'],
    ['bad file name', 'german.json', {}, 'must be a locale'],
    ['invalid JSON', 'de_DE.json', '{', 'not valid JSON'],
    ['same English text twice', 'en_US.json', { searchBox: { a: 'Stop.', b: 'Stop' } }, '"a" and "b" have the same English text'],
    ['markup in text', 'de_DE.json', { searchBox: { noResults: '<img src=x onerror=alert(1)>' } }, '"noResults" must not contain markup'],
    ['a tag the English help does not use', 'de_DE.json', { help: { omnisearch_settings_order_plug: '<p><script>x</script></p>' } }, 'other than <p> <strong>'],
    ['a help tag with attributes', 'de_DE.json', { help: { omnisearch_settings_order_plug: '<p onclick="x">Hilfe</p>' } }, 'without attributes'],
  ]) {
    r = build({ [file]: json });
    ok(r.rc === 1 && r.msg.includes(want), `refused: ${name} (${r.msg.trim()})`);
  }
  // String keys used in the PHP: omni_t('key'). Action labels (omni_t($label)) are checked in sources.test.php.
  const english = Object.assign({}, ...Object.entries(JSON.parse(fs.readFileSync(EN, 'utf8'))).filter(([s]) => s !== 'help').map(([, k]) => k));
  const SRC = path.join(ROOT, 'src');
  const php = fs.readdirSync(path.join(SRC, 'include')).filter(f => f.endsWith('.php')).map(f => path.join(SRC, 'include', f))
    .concat(fs.readdirSync(SRC).filter(f => f.endsWith('.page')).map(f => path.join(SRC, f)));
  const keys = php.flatMap(f => [...fs.readFileSync(f, 'utf8').matchAll(/\bomni_t\('([A-Za-z]+)'/g)].map(m => m[1]));
  ok(keys.length > 3 && keys.every(k => k in english), 'every omni_t() key in the PHP exists: ' + keys.filter(k => !(k in english)).join(', '));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

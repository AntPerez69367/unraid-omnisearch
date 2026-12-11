// Builds the plugin's translation files from translations/*.json:
//   <plugin>/include/strings.json                 English text, read at runtime
//   <plugin>/languages/<locale>/omnisearch.txt    Unraid's language file format, one per translation
// Usage: node tools/build-translations.mjs <plugin dir> [translations dir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The key is the English text normalized the way Unraid's _() does before its lookup
// (webGui/include/Translations.php). tests/unraid-keys.test.php checks it against the real _().
export function langKey(text) {
  return text.trim()
    .replace(/&amp;|[?{}|&~![\]()/:*^."']|<.+?\/?>/g, '')
    .replace(/^(null|yes|no|true|false|on|off|none)$/i, '$1.')
    .replace(/  +/g, ' ');
}

const stringsOf = json => Object.assign({}, ...Object.entries(json).filter(([s]) => s !== 'help').map(([, keys]) => keys));
const placeholders = text => (text.match(/%\d/g) || []).sort().join(' ');
const TAG = /<\/?([a-zA-Z][a-zA-Z0-9]*)>/g;

// Unraid prints translations as HTML, so a translation could otherwise put script into the webGui.
// Text has no markup; help text may use only the tags of its English text, without attributes.
function checkMarkup(file, key, text, english) {
  const allowed = english === null ? new Set() : new Set([...english.matchAll(TAG)].map(m => m[1].toLowerCase()));
  const rest = text.replace(TAG, (tag, name) => allowed.has(name.toLowerCase()) ? '' : tag);
  if (/[<>]/.test(rest)) {
    const tags = [...allowed].map(t => `<${t}>`).join(' ');
    throw new Error(`${file}: "${key}" must not contain markup` + (tags ? ` other than ${tags}, without attributes` : ''));
  }
}

function readJSON(dir, name) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); }
  catch (e) { throw new Error(`${name}: ${e instanceof SyntaxError ? 'not valid JSON: ' : ''}${e.message}`); }
}

// Checks one translation against en_US.json and returns the lines of its Unraid language file.
function localeLines(file, json, en, english) {
  for (const section of Object.keys(json)) if (!(section in en)) throw new Error(`${file}: unknown section "${section}"`);
  const lines = [`; Generated from translations/${file} by tools/build-translations.mjs. Edit the JSON file.`];
  for (const [key, text] of Object.entries(stringsOf(json))) {
    if (!(key in english)) throw new Error(`${file}: unknown key "${key}"`);
    if (typeof text !== 'string' || !text || text.includes('\n')) throw new Error(`${file}: "${key}" must be one line of text`);
    if (placeholders(text) !== placeholders(english[key]))
      throw new Error(`${file}: "${key}" must use the placeholders ${placeholders(english[key]) || '(none)'}`);
    checkMarkup(file, key, text, null);
    lines.push(`${langKey(english[key])}=${text}`);
  }
  for (const [name, text] of Object.entries(json.help || {})) {
    if (!(name in en.help)) throw new Error(`${file}: unknown help "${name}"`);
    if (typeof text !== 'string') throw new Error(`${file}: help "${name}" must be text`);
    checkMarkup(file, name, text, en.help[name]);
    lines.push('', `:${name}:`, text.trimEnd(), ':end');
  }
  return lines;
}

export function build(pluginDir, sourceDir) {
  const en = readJSON(sourceDir, 'en_US.json');
  const english = stringsOf(en);
  const total = Object.entries(en).filter(([s]) => s !== 'help').reduce((n, [, keys]) => n + Object.keys(keys).length, 0);
  if (Object.keys(english).length !== total) throw new Error('en_US.json: a key is in two sections');
  // Unraid's language files are keyed by the English text, so two strings with one text get one translation.
  const byText = new Map();
  for (const [key, text] of Object.entries(english)) {
    const other = byText.get(langKey(text));
    if (other) throw new Error(`en_US.json: "${other}" and "${key}" have the same English text. Make one of them different.`);
    byText.set(langKey(text), key);
  }

  fs.mkdirSync(path.join(pluginDir, 'include'), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'include/strings.json'), JSON.stringify(english, null, 4) + '\n');

  const built = [];
  for (const file of fs.readdirSync(sourceDir).filter(f => f.endsWith('.json') && f !== 'en_US.json').sort()) {
    const locale = path.basename(file, '.json');
    if (!/^[a-z]{2,3}_[A-Z]{2}$/.test(locale)) throw new Error(`${file}: the name must be a locale, for example de_DE.json`);
    const lines = localeLines(file, readJSON(sourceDir, file), en, english);
    fs.mkdirSync(path.join(pluginDir, 'languages', locale), { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'languages', locale, 'omnisearch.txt'), lines.join('\n') + '\n');
    built.push(locale);
  }
  return built;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [pluginDir, sourceDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../translations')] = process.argv.slice(2);
  if (!pluginDir) { console.error('Usage: node tools/build-translations.mjs <plugin dir> [translations dir]'); process.exit(2); }
  try {
    console.log('Translations: ' + ['English', ...build(path.resolve(pluginDir), path.resolve(sourceDir))].join(', '));
  } catch (e) {
    console.error(`build-translations: ${e.message}`);
    process.exit(1);
  }
}

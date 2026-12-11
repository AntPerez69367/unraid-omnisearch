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

export function build(pluginDir, sourceDir) {
  const read = name => {
    try { return JSON.parse(fs.readFileSync(path.join(sourceDir, name), 'utf8')); }
    catch (e) { throw new Error(`${name} is not valid JSON`); }
  };
  const en = read('en_US.json');
  const english = stringsOf(en);
  const total = Object.entries(en).filter(([s]) => s !== 'help').reduce((n, [, keys]) => n + Object.keys(keys).length, 0);
  if (Object.keys(english).length !== total) throw new Error('en_US.json: a key is in two sections');

  fs.mkdirSync(path.join(pluginDir, 'include'), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'include/strings.json'), JSON.stringify(english, null, 4) + '\n');

  const built = [];
  for (const file of fs.readdirSync(sourceDir).filter(f => f.endsWith('.json')).sort()) {
    const locale = path.basename(file, '.json');
    if (locale === 'en_US') continue;
    if (!/^[a-z]{2,3}_[A-Z]{2}$/.test(locale)) throw new Error(`${file}: the name must be a locale, for example de_DE.json`);
    const json = read(file);
    for (const section of Object.keys(json)) if (!(section in en)) throw new Error(`${file}: unknown section "${section}"`);
    const lines = [`; Generated from translations/${file} by tools/build-translations.mjs. Edit the JSON file.`];
    for (const [key, text] of Object.entries(stringsOf(json))) {
      if (!(key in english)) throw new Error(`${file}: unknown key "${key}"`);
      if (typeof text !== 'string' || !text || text.includes('\n')) throw new Error(`${file}: "${key}" must be one line of text`);
      if (placeholders(text) !== placeholders(english[key]))
        throw new Error(`${file}: "${key}" must use the placeholders ${placeholders(english[key]) || '(none)'}`);
      lines.push(`${langKey(english[key])}=${text}`);
    }
    for (const [name, text] of Object.entries(json.help || {})) {
      if (!(name in en.help)) throw new Error(`${file}: unknown help "${name}"`);
      lines.push('', `:${name}:`, text.trimEnd(), ':end');
    }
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

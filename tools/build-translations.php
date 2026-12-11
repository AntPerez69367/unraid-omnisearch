<?php
// Builds the plugin's translation files from translations/*.json:
//   <plugin>/include/strings.json                 English text, read at runtime
//   <plugin>/languages/<locale>/omnisearch.txt    Unraid's language file format, one per translation
// Usage: php tools/build-translations.php <plugin dir> [translations dir]
[$self, $plugin, $source] = array_pad($argv, 3, __DIR__ . '/../translations');
if (!$plugin) { fwrite(STDERR, "Usage: php $self <plugin dir> [translations dir]\n"); exit(2); }
// On Unraid, php.ini prepends local_prepend.php, which changes the working directory to /usr/local/emhttp.
$absolute = fn($path) => $path[0] === '/' ? $path : (getenv('PWD') ?: getcwd()) . "/$path";
$plugin = $absolute($plugin); $source = $absolute($source);

// The key is the English text normalized the way Unraid's _() normalizes it before the lookup.
function lang_key(string $text): string {
  return preg_replace(['/\&amp;|[\?\{\}\|\&\~\!\[\]\(\)\/\\\\:\*^\.\"\']|<.+?\/?>/', '/^(null|yes|no|true|false|on|off|none)$/i', '/  +/'], ['', '$1.', ' '], trim($text));
}
function strings_of(array $json): array {
  return array_merge(...array_values(array_diff_key($json, ['help' => 1])));
}
function fail(string $msg): never { fwrite(STDERR, "build-translations: $msg\n"); exit(1); }

$en = json_decode(file_get_contents("$source/en_US.json"), true) ?? fail('en_US.json is not valid JSON');
$english = strings_of($en);
if (count($english) !== array_sum(array_map('count', array_diff_key($en, ['help' => 1])))) fail('en_US.json: a key is in two sections');

@mkdir("$plugin/include", 0755, true);
file_put_contents("$plugin/include/strings.json", json_encode($english, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n");

$built = [];
foreach (glob("$source/*.json") as $file) {
  $locale = basename($file, '.json');
  if ($locale === 'en_US') continue;
  if (!preg_match('/^[a-z]{2,3}_[A-Z]{2}$/', $locale)) fail("$locale.json: the name must be a locale, for example de_DE.json");
  $json = json_decode(file_get_contents($file), true) ?? fail("$locale.json is not valid JSON");
  foreach (array_diff_key($json, $en) as $section => $_) fail("$locale.json: unknown section \"$section\"");
  $lines = ["; Generated from translations/$locale.json by tools/build-translations.php. Edit the JSON file."];
  foreach (strings_of($json) as $key => $text) {
    if (!isset($english[$key])) fail("$locale.json: unknown key \"$key\"");
    if (!is_string($text) || $text === '' || str_contains($text, "\n")) fail("$locale.json: \"$key\" must be one line of text");
    preg_match_all('/%\d/', $english[$key], $want); preg_match_all('/%\d/', $text, $have);
    sort($want[0]); sort($have[0]);
    if ($want[0] !== $have[0]) fail("$locale.json: \"$key\" must use the placeholders " . (implode(' ', $want[0]) ?: '(none)'));
    $lines[] = lang_key($english[$key]) . '=' . $text;
  }
  foreach ($json['help'] ?? [] as $name => $text) {
    if (!isset($en['help'][$name])) fail("$locale.json: unknown help \"$name\"");
    array_push($lines, '', ":$name:", rtrim($text), ':end');
  }
  @mkdir("$plugin/languages/$locale", 0755, true);
  file_put_contents("$plugin/languages/$locale/omnisearch.txt", implode("\n", $lines) . "\n");
  $built[] = $locale;
}
echo 'Translations: English' . ($built ? ', ' . implode(', ', $built) : '') . "\n";

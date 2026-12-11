<?php
// Writes translations/omnisearch.txt: every string in Unraid's language file format, English on both sides.
// Translators copy it to languages/<locale>/omnisearch.txt and translate the right-hand side.
// Usage: php tools/translation-template.php [--check]
$plugin = __DIR__ . '/../src/usr/local/emhttp/plugins/omnisearch';
$out = __DIR__ . '/../translations/omnisearch.txt';

// The same normalization as Unraid's _(): the key is the English text without punctuation.
function lang_key(string $text): string {
  return preg_replace(['/\&amp;|[\?\{\}\|\&\~\!\[\]\(\)\/\\\\:\*^\.\"\']|<.+?\/?>/', '/^(null|yes|no|true|false|on|off|none)$/i', '/  +/'], ['', '$1.', ' '], trim($text));
}

$strings = array_values(json_decode(file_get_contents("$plugin/include/strings.json"), true));
$page = file_get_contents("$plugin/Omnisearch.page");
preg_match_all('/_\((.+?)\)_/', $page, $m);
$strings = array_merge($strings, $m[1]);

$lines = ["; Omnisearch translations. Copy to languages/<locale>/omnisearch.txt and translate the text after '='.", ''];
foreach (array_unique($strings) as $s) $lines[] = lang_key($s) . '=' . $s;
preg_match_all('/^:(\w+_plug):\n(.*?)^:end$/ms', $page, $blocks, PREG_SET_ORDER);
foreach ($blocks as [, $name, $body]) array_push($lines, '', ":$name:", rtrim($body), ':end');
$text = implode("\n", $lines) . "\n";

if (in_array('--check', $argv, true)) {
  $same = is_file($out) && file_get_contents($out) === $text;
  echo $same ? "translations/omnisearch.txt is current\n" : "translations/omnisearch.txt is out of date: run php tools/translation-template.php\n";
  exit($same ? 0 : 1);
}
file_put_contents($out, $text);
echo "Wrote translations/omnisearch.txt (" . count(array_unique($strings)) . " strings, " . count($blocks) . " help blocks)\n";

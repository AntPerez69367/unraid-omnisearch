<?php
// On an Unraid server only: checks that the keys the generator writes are the keys Unraid's own _() looks up.
$docroot = '/usr/local/emhttp';
if (!is_file("$docroot/webGui/include/Translations.php")) { echo "Not an Unraid server: skipped\n"; exit(0); }
$_SERVER['REQUEST_URI'] = 'omnisearch-test';
require "$docroot/webGui/include/Translations.php";

$root = dirname(__DIR__);
$en = json_decode(file_get_contents("$root/translations/en_US.json"), true);
$dir = sys_get_temp_dir() . '/omnisearch-keys-' . getmypid();
mkdir($dir);
copy("$root/translations/en_US.json", "$dir/en_US.json");
$tr = [];
foreach (array_diff_key($en, ['help' => 1]) as $section => $keys)
  foreach ($keys as $key => $text) $tr[$section][$key] = "T-$key" . (preg_match_all('/%\d/', $text, $m) ? ' ' . implode(' ', $m[0]) : '');
$tr['help'] = array_map(fn($name) => "<p>T-$name</p>", array_combine(array_keys($en['help']), array_keys($en['help'])));
file_put_contents("$dir/xx_XX.json", json_encode($tr));
exec(sprintf('node %s %s %s 2>&1', escapeshellarg("$root/tools/build-translations.mjs"), escapeshellarg("$dir/out"), escapeshellarg($dir)), $out, $rc);
if ($rc) { echo implode("\n", $out), "\n"; exit(1); }

$language = parse_lang_file("$dir/out/languages/xx_XX/omnisearch.txt");
$missed = [];
foreach (array_diff_key($en, ['help' => 1]) as $section => $keys)
  foreach ($keys as $key => $text) if (_($text) !== $tr[$section][$key]) $missed[] = "$key (" . _($text) . ')';
foreach ($en['help'] as $name => $_) if (!str_contains($language["_$name"] ?? '', "T-$name")) $missed[] = "help $name";
exec('rm -rf ' . escapeshellarg($dir));
$n = array_sum(array_map('count', array_diff_key($en, ['help' => 1]))) + count($en['help']);
echo $missed ? "FAIL Unraid's _() does not find: " . implode(', ', $missed) . "\n" : "PASS Unraid's _() finds all $n generated keys\n";
exit($missed ? 1 : 0);

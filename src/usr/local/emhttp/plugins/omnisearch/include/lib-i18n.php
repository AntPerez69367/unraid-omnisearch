<?php
// English text lives only in strings.json. Translations come from Unraid's language files
// (languages/<locale>/omnisearch.txt), loaded by Translations.php or parse_plugin('omnisearch').

function omni_strings(): array {
  static $strings;
  return $strings ??= json_decode(file_get_contents(__DIR__ . '/strings.json'), true);
}

// Unraid's _() returns HTML (&apos;, <b>, <i>); callers here need plain text.
function omni_tr(string $english): string {
  return function_exists('_') ? html_entity_decode(strip_tags(_($english)), ENT_QUOTES | ENT_HTML5) : $english;
}

function omni_t(string $key, ...$args): string {
  $text = omni_tr(omni_strings()[$key] ?? $key);
  return preg_replace_callback('/%(\d)/', fn($m) => (string)($args[$m[1] - 1] ?? $m[0]), $text);
}

function omni_t_all(): array {
  return array_map(fn($key) => omni_t($key), array_combine(array_keys(omni_strings()), array_keys(omni_strings())));
}

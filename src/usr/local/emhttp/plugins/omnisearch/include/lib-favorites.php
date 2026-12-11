<?php
/* Omnisearch favorites storage. The list is an ordered array of item ids ("container:plex", "page:SMB"),
 * saved on the flash drive so every browser sees the same list. */
const OMNI_FAV_FILE = '/boot/config/plugins/omnisearch/favorites.json';
const OMNI_FAV_MAX  = 50;

function omni_fav_valid(string $id): bool {
  return (bool)preg_match('/^(container|page):[A-Za-z0-9][A-Za-z0-9 _.\-]{0,127}$/', $id);
}

function omni_fav_load(): array {
  if (is_file(OMNI_FAV_FILE)) {
    $list = json_decode((string)file_get_contents(OMNI_FAV_FILE), true);
    return is_array($list) ? array_values(array_filter($list, fn($id) => is_string($id) && omni_fav_valid($id))) : [];
  }
  // First use: start with the pages in Unraid's own Favorites tab.
  $seed = [];
  foreach (@file('/boot/config/favorites.cfg', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $path) {
    $id = 'page:' . basename(trim($path), '.page');
    if (omni_fav_valid($id) && !in_array($id, $seed)) $seed[] = $id;
  }
  return $seed;
}

function omni_fav_save(array $list): bool {
  @mkdir(dirname(OMNI_FAV_FILE), 0755, true);
  $tmp = OMNI_FAV_FILE . '.tmp';
  return file_put_contents($tmp, json_encode(array_values($list), JSON_PRETTY_PRINT)) !== false && rename($tmp, OMNI_FAV_FILE);
}

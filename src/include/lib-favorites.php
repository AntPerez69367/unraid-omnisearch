<?php
require_once __DIR__ . '/lib-i18n.php';
// Tests define these before including this file.
defined('OMNI_FAV_FILE') || define('OMNI_FAV_FILE', '/boot/config/plugins/omnisearch/favorites.json');
defined('OMNI_FAV_SEED') || define('OMNI_FAV_SEED', '/boot/config/favorites.cfg');
defined('OMNI_FAV_LOCK') || define('OMNI_FAV_LOCK', '/var/run/omnisearch-favorites.lock');   // /var/run is in RAM
const OMNI_FAV_MAX = 50;

class OmniFavError extends RuntimeException {}

function omni_fav_valid(string $id): bool {
  // Names as Unraid allows them (a VM can be "Windows 11 (Gaming)"), but no "/" and no control characters.
  return (bool)preg_match('/^[a-z][a-z0-9-]{0,31}:[^\s\/\p{Cc}][^\/\p{Cc}]{0,127}$/u', $id);
}

// Throws if the file exists but cannot be read, so that a save never replaces it.
function omni_fav_load(): array {
  if (!is_file(OMNI_FAV_FILE)) return omni_fav_seed();
  $text = @file_get_contents(OMNI_FAV_FILE);
  $list = $text === false ? null : json_decode($text, true);
  if (!is_array($list)) {
    error_log('omnisearch: cannot read ' . OMNI_FAV_FILE . ($text === false ? '' : ': ' . json_last_error_msg()));
    throw new OmniFavError(omni_t('favReadFailed', OMNI_FAV_FILE));
  }
  return array_values(array_filter($list, fn($id) => is_string($id) && omni_fav_valid($id)));
}

function omni_fav_seed(): array {
  $seed = [];
  foreach (@file(OMNI_FAV_SEED, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $path) {
    $id = 'page:' . basename(trim($path), '.page');
    if (omni_fav_valid($id) && !in_array($id, $seed, true)) $seed[] = $id;
  }
  return $seed;
}

function omni_fav_apply(array $list, string $action, string $id, string $dir = ''): array {
  if (!omni_fav_valid($id)) throw new InvalidArgumentException(omni_t('itemInvalid'));
  $pos = array_search($id, $list, true);
  switch ($action) {
    case 'add':
      if ($pos !== false) return $list;
      if (count($list) >= OMNI_FAV_MAX) throw new InvalidArgumentException(omni_t('favMax', OMNI_FAV_MAX));
      $list[] = $id;
      return $list;
    case 'remove':
      if ($pos !== false) array_splice($list, $pos, 1);
      return $list;
    case 'move':
      $to = $pos === false ? -1 : $pos + ($dir === 'up' ? -1 : 1);
      if ($to >= 0 && $to < count($list)) [$list[$pos], $list[$to]] = [$list[$to], $list[$pos]];
      return $list;
  }
  throw new InvalidArgumentException(omni_t('actionInvalid'));
}

// Requests run in parallel PHP workers.
function omni_fav_update(string $action, string $id, string $dir = ''): array {
  $lock = @fopen(OMNI_FAV_LOCK, 'c');
  $why = !$lock ? (error_get_last()['message'] ?? 'fopen failed') : (flock($lock, LOCK_EX) ? '' : 'flock failed');
  if ($why !== '') {
    error_log('omnisearch: cannot lock ' . OMNI_FAV_LOCK . ": $why");
    throw new OmniFavError(omni_t('favLockFailed'));
  }
  try {
    $list = omni_fav_apply(omni_fav_load(), $action, $id, $dir);
    omni_fav_save($list);
    return $list;
  } finally {
    flock($lock, LOCK_UN);
    fclose($lock);
  }
}

function omni_fav_save(array $list): void {
  @mkdir(dirname(OMNI_FAV_FILE), 0755, true);
  $tmp = OMNI_FAV_FILE . '.tmp';
  if (file_put_contents($tmp, json_encode(array_values($list), JSON_PRETTY_PRINT)) === false || !rename($tmp, OMNI_FAV_FILE)) {
    @unlink($tmp);
    throw new OmniFavError(omni_t('favSaveFailed'));
  }
}

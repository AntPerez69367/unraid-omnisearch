<?php
// Runs anywhere PHP 8 is installed: the favorites paths point to a temporary directory.
$dir = sys_get_temp_dir() . '/omnisearch-test-' . getmypid();
@mkdir($dir);
define('OMNI_FAV_FILE', "$dir/favorites.json");
define('OMNI_FAV_SEED', "$dir/favorites.cfg");
define('OMNI_FAV_LOCK', "$dir/favorites.lock");
$src = __DIR__ . '/../src/usr/local/emhttp/plugins/omnisearch/include';
require "$src/lib-favorites.php";
require "$src/lib-settings.php";
ini_set('error_log', "$dir/php.log");

$pass = 0; $fail = 0;
function ok(bool $cond, string $msg): void { global $pass, $fail; $cond ? $pass++ : $fail++; echo ($cond ? 'PASS ' : 'FAIL ') . "$msg\n"; }
function eq($a, $b, string $msg): void { ok($a === $b, "$msg: " . json_encode($a)); }
function throws(callable $fn, string $class): string { try { $fn(); } catch (Throwable $e) { return $e instanceof $class ? $e->getMessage() : 'wrong: ' . get_class($e); } return 'no exception'; }
function reset_files(): void { foreach ([OMNI_FAV_FILE, OMNI_FAV_SEED, OMNI_FAV_FILE . '.tmp'] as $f) @unlink($f); }

echo "# ids\n";
ok(omni_fav_valid('container:plex'), 'container id');
ok(omni_fav_valid('share:media'), 'any source type, as in the README example');
ok(!omni_fav_valid('page:../etc'), 'path traversal refused');
ok(!omni_fav_valid('Page:SMB') && !omni_fav_valid(':SMB') && !omni_fav_valid('page:'), 'malformed ids refused');

echo "# load\n";
reset_files();
file_put_contents(OMNI_FAV_SEED, "/usr/local/emhttp/plugins/dynamix/SMB.page\n\n/x/Shares.page\n/x/SMB.page\n");
eq(omni_fav_load(), ['page:SMB', 'page:Shares'], 'no file: seeded from Unraid favorites, no duplicates');
file_put_contents(OMNI_FAV_FILE, json_encode(['page:SMB', 'bad id', 42, 'container:plex']));
eq(omni_fav_load(), ['page:SMB', 'container:plex'], 'invalid entries dropped');
file_put_contents(OMNI_FAV_FILE, '{"broken": ');
ok(str_contains(throws('omni_fav_load', OmniFavError::class), 'cannot read the favorites file'), 'corrupt file throws');

echo "# corrupt file is never replaced\n";
$msg = throws(fn() => omni_fav_update('add', 'page:SMB'), OmniFavError::class);
ok(str_contains($msg, 'Repair or delete it'), 'update refused: ' . $msg);
eq(file_get_contents(OMNI_FAV_FILE), '{"broken": ', 'file untouched');

echo "# apply\n";
eq(omni_fav_apply(['a:1'], 'add', 'b:2'), ['a:1', 'b:2'], 'add');
eq(omni_fav_apply(['a:1'], 'add', 'a:1'), ['a:1'], 'add twice');
eq(omni_fav_apply(['a:1', 'b:2'], 'remove', 'a:1'), ['b:2'], 'remove');
eq(omni_fav_apply(['a:1', 'b:2'], 'move', 'b:2', 'up'), ['b:2', 'a:1'], 'move up');
eq(omni_fav_apply(['a:1', 'b:2'], 'move', 'b:2', 'down'), ['a:1', 'b:2'], 'move past the end: no change');
eq(throws(fn() => omni_fav_apply([], 'add', '../x'), InvalidArgumentException::class), 'The item is not valid.', 'invalid id');
eq(throws(fn() => omni_fav_apply([], 'drop', 'a:1'), InvalidArgumentException::class), 'The action is not valid.', 'invalid action');
$full = array_map(fn($i) => "page:P$i", range(1, OMNI_FAV_MAX));
ok(str_contains(throws(fn() => omni_fav_apply($full, 'add', 'page:New'), InvalidArgumentException::class), 'maximum'), 'maximum enforced');

echo "# update and save\n";
reset_files();
eq(omni_fav_update('add', 'container:plex'), ['container:plex'], 'update returns the list');
eq(json_decode(file_get_contents(OMNI_FAV_FILE), true), ['container:plex'], 'saved');
ok(!file_exists(OMNI_FAV_FILE . '.tmp'), 'no temporary file left');

echo "# parallel updates lose nothing\n";
reset_files();
file_put_contents(OMNI_FAV_FILE, '[]');
$n = 30; $procs = [];
$code = 'define("OMNI_FAV_FILE", %s); define("OMNI_FAV_SEED", %s); define("OMNI_FAV_LOCK", %s); require %s; omni_fav_update("add", "page:P" . $argv[1]);';
$code = sprintf($code, var_export(OMNI_FAV_FILE, true), var_export(OMNI_FAV_SEED, true), var_export(OMNI_FAV_LOCK, true), var_export("$src/lib-favorites.php", true));
for ($i = 0; $i < $n; $i++) $procs[] = proc_open([PHP_BINARY, '-r', $code, (string)$i], [], $pipes);
$exit = array_map('proc_close', $procs);
eq(array_sum($exit), 0, 'all processes succeeded');
$saved = json_decode(file_get_contents(OMNI_FAV_FILE), true);
eq(count($saved), $n, "$n parallel adds, $n saved");

echo "# settings\n";
eq(omni_list_order(['ORDER' => 'recent,favorites']), ['recent', 'favorites'], 'order');
eq(omni_list_order(['ORDER' => 'bogus,recent,recent']), ['recent', 'favorites'], 'unknown and duplicate names dropped, missing added');
eq(omni_list_order([]), ['favorites', 'recent'], 'no ORDER');
ok(!omni_list_shown(['RECENT' => 'no'], 'recent') && omni_list_shown(['RECENT' => 'yes'], 'recent'), 'shown');

array_map('unlink', glob("$dir/*")); rmdir($dir);
echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);

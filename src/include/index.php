<?php
$docroot ??= ($_SERVER['DOCUMENT_ROOT'] ?: '/usr/local/emhttp');
header('Content-Type: application/json');
require_once __DIR__ . '/lib-favorites.php';
require_once __DIR__ . '/lib-sources.php';

// The state that webGui/template.php loads. Page Cond= expressions and Menu= keys read these globals.
// A state file that cannot be read is [] here, and the source that lists it fails (see $omniState). emhttpd keeps
// these files at all times; with the array stopped shares.ini is empty, which is [] and not a failure.
require_once "$docroot/webGui/include/Helpers.php";
extract(parse_plugin_cfg('dynamix', true));
$omniState = [];
foreach (['devs', 'disks', 'sec', 'sec_nfs', 'shares', 'users', 'var'] as $omniIni) {
  $omniState[$omniIni] = @parse_ini_file("$docroot/state/$omniIni.ini", $omniIni !== 'var');
  $$omniIni = is_array($omniState[$omniIni]) ? $omniState[$omniIni] : [];
}
function omni_state(string $file): array {
  global $omniState;
  if (!is_array($omniState[$file])) throw new RuntimeException("cannot read state/$file.ini");
  return $omniState[$file];
}
$pools = pools_filter($disks);
$pool_devices = false;
foreach ($pools as $omniPool) $pool_devices |= _var($disks[$omniPool], 'devices') != '';
$name = '';

require_once "$docroot/webGui/include/PageBuilder.php";
$site = [];
build_pages("$docroot/webGui/*.page");
foreach (glob("$docroot/plugins/*", GLOB_ONLYDIR) as $omniPlugin)
  if (basename($omniPlugin) !== 'dynamix') build_pages("$omniPlugin/*.page");

// page_enabled() reports a Cond that fails to evaluate only by echoing a <script>.
function omni_page_enabled(array $page): bool {
  ob_start();
  try { return page_enabled($page); }
  // Unraid's evalContent.php also echoes whitespace when the Cond works.
  finally { if (($out = trim(strip_tags(ob_get_clean()))) !== '') error_log("omnisearch: the Cond of {$page['name']} failed: $out"); }
}
$omniTree = omni_page_tree(array_filter(array_map(fn($p) => omni_menu($p, 'get_ini_key', 'get_file_key'), $site), 'strlen'));

// Translations.php loads languages/<locale>/<level>.txt for each URI level: ours, and every tab's, for the page titles.
$omniTabs = array_keys(array_filter($omniTree, fn($n, $name) => $n['root'] === $name, ARRAY_FILTER_USE_BOTH));
$_SERVER['REQUEST_URI'] = implode('/', array_map('strtolower', array_merge(['omnisearch'], $omniTabs)));
require_once "$docroot/webGui/include/Translations.php";

$unavailable = array_keys(array_filter(OMNI_SERVICES, fn($pid) => !is_file($pid)));
// File scope: both define globals ($dockerManPaths, $lv, $domain_cfg, ...) that their functions rely on.
if (!in_array('container', $unavailable, true)) require_once "$docroot/plugins/dynamix.docker.manager/include/DockerClient.php";
if (!in_array('vm', $unavailable, true)) require_once "$docroot/plugins/dynamix.vm.manager/include/libvirt_helpers.php";

$omniUrl = fn($page, $default) => omni_page_url($omniTree, $page, $default);
// The browser keeps its cached items of a "failed" type.
$sources = [
  'container' => fn() => omni_containers((new DockerClient())->getDockerContainers(), (new DockerTemplates())->getAllInfo()),
  'vm' => fn() => omni_vms(omni_vm_list($lv ?? throw new RuntimeException('libvirt is not loaded'), $domain_cfg ?? [], $_SERVER['HTTP_HOST'] ?? '', 'autov'),
    $omniUrl('VMs', '/VMs')),
  'share' => fn() => omni_shares(omni_state('shares'), $omniUrl('Shares', '/Shares')),
  'disk' => fn() => omni_disks(omni_state('disks'), $pools, $omniUrl('Main', '/Main'), isset($site['Boot']) ? 'Boot' : 'Flash'),
  'user' => fn() => omni_users(omni_state('users'), $omniUrl('Users', '/Users')),
  'page' => fn() => omni_pages($site, $omniTree, 'omni_page_enabled', $docroot),
];
$items = []; $failed = [];
foreach ($sources as $type => $source) {
  if (in_array($type, $unavailable, true)) continue;
  try { $items = array_merge($items, $source()); }
  catch (Throwable $e) {
    $failed[] = $type;
    error_log("omnisearch: the $type source failed: " . get_class($e) . ': ' . $e->getMessage() . ' at ' . $e->getFile() . ':' . $e->getLine());
  }
}
try { $favorites = omni_fav_load(); $favError = null; }
catch (OmniFavError $e) { $favorites = null; $favError = $e->getMessage(); }

$json = json_encode(
  ['items' => $items, 'favorites' => $favorites, 'favoritesError' => $favError, 'failed' => $failed, 'unavailable' => $unavailable],
  JSON_INVALID_UTF8_SUBSTITUTE | JSON_PARTIAL_OUTPUT_ON_ERROR
);
if ($json === false) {
  error_log('omnisearch: cannot encode the index: ' . json_last_error_msg());
  http_response_code(500);
  $json = json_encode(['error' => 'Omnisearch cannot build the search list.']);
}
echo $json;

<?php
$docroot ??= ($_SERVER['DOCUMENT_ROOT'] ?: '/usr/local/emhttp');
header('Content-Type: application/json');
require_once __DIR__ . '/lib-favorites.php';
require_once __DIR__ . '/lib-sources.php';

// The state that webGui/template.php loads. Page Cond= expressions and Menu= keys read these globals.
require_once "$docroot/webGui/include/Helpers.php";
extract(parse_plugin_cfg('dynamix', true));
foreach (['devs', 'disks', 'sec', 'sec_nfs', 'shares', 'users'] as $omniIni) $$omniIni = (array)@parse_ini_file("$docroot/state/$omniIni.ini", true);
$var = (array)@parse_ini_file("$docroot/state/var.ini");
$pools = pools_filter($disks);
$pool_devices = false;
foreach ($pools as $omniPool) $pool_devices |= _var($disks[$omniPool], 'devices') != '';
$name = '';

require_once "$docroot/webGui/include/PageBuilder.php";
$site = [];
build_pages("$docroot/webGui/*.page");
foreach (glob("$docroot/plugins/*", GLOB_ONLYDIR) as $omniPlugin)
  if (basename($omniPlugin) !== 'dynamix') build_pages("$omniPlugin/*.page");

// As find_pages() in PageBuilder.php: Menu="$display['users'] Tasks:3" means $display['users'], else Tasks.
function omni_menu(array $page): string {
  $tokens = preg_split('/\s+/', trim($page['Menu'] ?? ''));
  $menu = match (($tokens[0] ?? '')[0] ?? '') {
    '' => '',
    '$' => get_ini_key($tokens[0], $tokens[1] ?? ''),
    '/' => get_file_key($tokens[0], $tokens[1] ?? ''),
    default => $tokens[0],
  };
  return explode(':', (string)$menu)[0];
}
// page_enabled() echoes a <script> when a Cond fails to evaluate.
function omni_page_enabled(array $page): bool {
  ob_start();
  try { return page_enabled($page); } finally { ob_end_clean(); }
}
$omniTree = omni_page_tree(array_filter(array_map('omni_menu', $site), 'strlen'));

// Translations.php loads languages/<locale>/<level>.txt for each URI level: ours, and every tab's, for the page titles.
$omniTabs = array_keys(array_filter($omniTree, fn($n, $name) => $n['root'] === $name, ARRAY_FILTER_USE_BOTH));
$_SERVER['REQUEST_URI'] = implode('/', array_map('strtolower', array_merge(['omnisearch'], $omniTabs)));
require_once "$docroot/webGui/include/Translations.php";

$omniDocker = is_file('/var/run/dockerd.pid');
$omniLibvirt = is_file('/var/run/libvirt/libvirtd.pid');
// File scope: both define globals ($dockerManPaths, $lv, $domain_cfg, ...) that their functions rely on.
if ($omniDocker) require_once "$docroot/plugins/dynamix.docker.manager/include/DockerClient.php";
if ($omniLibvirt) require_once "$docroot/plugins/dynamix.vm.manager/include/libvirt_helpers.php";

// As VMMachines.php builds the console link and the VMs tab menu.
function omni_vm_list(): array {
  global $lv, $domain_cfg;
  if (!isset($lv) || !$lv->enabled()) throw new RuntimeException('libvirt is not connected');
  $web = in_array($domain_cfg['CONSOLE'] ?? 'web', ['web', 'both'], true);
  $vms = [];
  foreach ($lv->get_domains() ?: [] as $vm) {
    $res = $lv->get_domain_by_name($vm);
    $state = $lv->domain_state_translate($lv->domain_get_info($res)['state']);
    $port = $lv->domain_get_vnc_port($res);
    $protocol = $lv->domain_get_vmrc_protocol($res);
    $console = '';
    if ($web && in_array($protocol, ['vnc', 'spice'], true)) {
      if ($state !== 'running') $console = $port != 0 || $lv->domain_get_vmrc_autoport($res) ? 'available' : '';
      elseif ($port > 0) {
        $console = autov("/plugins/dynamix.vm.manager/$protocol.html", true) . ($protocol === 'vnc' ? '&resize=scale' : '')
          . '&autoconnect=true&host=' . urlencode($_SERVER['HTTP_HOST'] ?? '')
          . ($protocol === 'spice' ? '&vmname=' . urlencode($vm) . "&port=/wsproxy/$port/" : '&port=&path=/wsproxy/' . $lv->domain_get_ws_port($res) . '/');
      }
    }
    $icon = (string)$lv->domain_get_icon_url($res);
    if (!str_ends_with($icon, '.png') && !str_starts_with($icon, 'icon-')) $icon = "fa-$icon";
    $vms[] = ['name' => $vm, 'uuid' => $lv->domain_get_uuid($res), 'state' => $state, 'icon' => $icon,
              'description' => (string)$lv->domain_get_description($res), 'console' => $console];
  }
  return $vms;
}

$omniUrl = fn($page, $default) => omni_page_url($omniTree, $page, $default);
// The browser keeps its cached items of a "failed" type.
$sources = [
  'container' => fn() => omni_containers((new DockerClient())->getDockerContainers(), (new DockerTemplates())->getAllInfo()),
  'vm' => fn() => omni_vms(omni_vm_list(), $omniUrl('VMs', '/VMs')),
  'share' => fn() => omni_shares($shares, $omniUrl('Shares', '/Shares')),
  'disk' => fn() => omni_disks($disks, $pools, $omniUrl('Main', '/Main')),
  'user' => fn() => omni_users($users, $omniUrl('Users', '/Users')),
  'page' => fn() => omni_pages($site, $omniTree, 'omni_page_enabled', $docroot),
];
$unavailable = array_merge($omniDocker ? [] : ['container'], $omniLibvirt ? [] : ['vm']);
$items = []; $failed = [];
foreach ($sources as $type => $source) {
  if (in_array($type, $unavailable, true)) continue;
  try { $items = array_merge($items, $source()); }
  catch (Throwable $e) { $failed[] = $type; error_log("omnisearch: the $type source failed: " . $e->getMessage()); }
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

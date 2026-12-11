<?php
$docroot ??= ($_SERVER['DOCUMENT_ROOT'] ?: '/usr/local/emhttp');
header('Content-Type: application/json');
require_once __DIR__ . '/lib-favorites.php';

function omni_page_headers(string $docroot): array {
  $pages = [];
  foreach (glob("$docroot/plugins/*/*.page") as $file) {
    $info = @parse_ini_string(explode("\n---", file_get_contents($file), 2)[0]) ?: [];
    $menu = strtok(trim($info['Menu'] ?? ''), ' ');
    $pages[basename($file, '.page')] = ['menu' => $menu === false ? '' : explode(':', $menu)[0], 'title' => $info['Title'] ?? ''];
  }
  return $pages;
}
$omniHeaders = omni_page_headers($docroot);
// Translations.php loads languages/<locale>/<level>.txt for each URI level: ours, and every tab's, for the page titles.
$omniTabs = array_keys(array_filter($omniHeaders, fn($p) => $p['menu'] === 'Tasks'));
$_SERVER['REQUEST_URI'] = implode('/', array_map('strtolower', array_merge(['omnisearch'], $omniTabs)));
require_once "$docroot/webGui/include/Translations.php";

$omniDocker = is_file('/var/run/dockerd.pid');
// File scope: DockerClient.php defines globals ($dockerManPaths, ...) that its methods rely on.
if ($omniDocker) require_once "$docroot/plugins/dynamix.docker.manager/include/DockerClient.php";

function omni_pages(string $docroot): array {
  global $omniHeaders;
  $menuOf = array_map(fn($p) => $p['menu'], $omniHeaders); $titleOf = [];
  foreach ($omniHeaders as $name => $p) {
    if ($p['title'] !== '') $titleOf[$name] = $p['title'];
    elseif ($p['menu'] === 'Tasks') $titleOf[$name] = $name;   // top-level tabs have no Title
  }
  $rootOf = function ($name) use ($menuOf) {
    for ($i = 0, $cur = $name; $i < 8 && isset($menuOf[$cur]); $i++) {
      if ($menuOf[$cur] === 'Tasks') return $cur;
      $cur = $menuOf[$cur];
    }
    return null;
  };
  $items = [];
  foreach ($titleOf as $name => $title) {
    $menu = $menuOf[$name];
    if ($menu === '' || in_array($menu, ['Buttons', 'xmenu'])) continue;
    $root = $rootOf($name);
    if ($root === null) continue;
    $url = $root === $name ? "/$name" : "/$root/$name";
    $parent = ($menu !== 'Tasks' && isset($titleOf[$menu])) ? $titleOf[$menu] : $root;
    $local = omni_tr($title);
    $items[] = [
      'type' => 'page', 'id' => "page:$name", 'title' => $local,
      'subtitle' => $root === $name ? omni_t('tab') : omni_tr($parent), 'icon' => 'fa-file-o',
      'url' => $url, 'actions' => [['id' => 'open', 'label' => omni_t('open')]],
    ] + ($local !== $title ? ['en' => $title] : []);
  }
  return $items;
}

function omni_containers(string $docroot): array {
  $client = new DockerClient();
  $info = (new DockerTemplates())->getAllInfo();   // resolves [IP]/[PORT] WebUI placeholders and icons
  $items = [];
  foreach ($client->getDockerContainers() as $ct) {
    $name = $ct['Name']; $i = $info[$name] ?? [];
    $running = !empty($ct['Running']);
    $url = $i['url'] ?? '';
    if (!preg_match('#^https?://#i', $url)) $url = '';
    $actions = [];
    $ids = array_merge($running && $url ? ['webui' => 'openWebui'] : [], ['logs' => 'logs'],
      $running ? ['console' => 'console', 'restart' => 'restart', 'stop' => 'stop'] : ['start' => 'start'], ['docker' => 'showDocker']);
    $actions = [];
    foreach ($ids as $id => $label) $actions[] = ['id' => $id, 'label' => omni_t($label)];
    $items[] = [
      'type' => 'container', 'id' => "container:$name", 'title' => $name,
      'subtitle' => $ct['Image'], 'icon' => $i['icon'] ?? '', 'url' => $url,
      'cid' => $ct['Id'], 'state' => $running ? 'running' : 'stopped', 'shell' => $i['shell'] ?? 'sh',
      'actions' => $actions,
    ];
  }
  return $items;
}

// The browser keeps its cached items of a "failed" type.
$sources = ['container' => 'omni_containers', 'page' => 'omni_pages'];
$unavailable = $omniDocker ? [] : ['container'];
$items = []; $failed = [];
foreach ($sources as $type => $source) {
  if (in_array($type, $unavailable, true)) continue;
  try { $items = array_merge($items, $source($docroot)); }
  catch (Throwable $e) { $failed[] = $type; error_log("omnisearch: $source failed: " . $e->getMessage()); }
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

<?php
/* Omnisearch index: returns every searchable item as JSON.
 * Item shape: {type, id, title, subtitle, icon, url, state, actions[]}
 * Add a new source by writing a function that returns items and adding it to $sources. */
$docroot ??= ($_SERVER['DOCUMENT_ROOT'] ?: '/usr/local/emhttp');
header('Content-Type: application/json');
// Load at file scope: DockerClient.php defines globals ($dockerManPaths, ...) that its methods rely on.
require_once __DIR__ . '/lib-favorites.php';
$omniDocker = is_file('/var/run/dockerd.pid');
if ($omniDocker) require_once "$docroot/plugins/dynamix.docker.manager/include/DockerClient.php";

function omni_pages(string $docroot): array {
  $menuOf = []; $titleOf = [];
  foreach (glob("$docroot/plugins/*/*.page") as $file) {
    $head = explode("\n---", file_get_contents($file), 2)[0];
    $info = @parse_ini_string($head) ?: [];
    $name = basename($file, '.page');
    $menu = strtok(trim($info['Menu'] ?? ''), ' ');
    $menuOf[$name] = $menu === false ? '' : explode(':', $menu)[0];
    if (!empty($info['Title'])) $titleOf[$name] = $info['Title'];
    elseif ($menuOf[$name] === 'Tasks') $titleOf[$name] = $name;   // top-level tabs have no Title
  }
  // Walk up the Menu chain to the top-level tab (a page whose Menu is "Tasks").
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
    if ($root === null) continue;                     // not reachable from a tab
    $url = $root === $name ? "/$name" : "/$root/$name";
    $parent = ($menu !== 'Tasks' && isset($titleOf[$menu])) ? $titleOf[$menu] : $root;
    $items[] = [
      'type' => 'page', 'id' => "page:$name", 'title' => $title,
      'subtitle' => $root === $name ? 'Tab' : $parent, 'icon' => 'fa-file-o',
      'url' => $url, 'actions' => [['id' => 'open', 'label' => 'Open']],
    ];
  }
  return $items;
}

function omni_containers(string $docroot): array {
  global $omniDocker;
  if (!$omniDocker) return [];
  $client = new DockerClient();
  $info = (new DockerTemplates())->getAllInfo();   // resolves WebUI URLs and icons the same way the Docker tab does
  $items = [];
  foreach ($client->getDockerContainers() as $ct) {
    $name = $ct['Name']; $i = $info[$name] ?? [];
    $running = !empty($ct['Running']);
    $url = $i['url'] ?? '';
    if (!preg_match('#^https?://#i', $url)) $url = '';
    $actions = [];
    if ($running && $url) $actions[] = ['id' => 'webui', 'label' => 'Open WebUI'];
    $actions[] = ['id' => 'logs', 'label' => 'Logs'];
    if ($running) {
      $actions[] = ['id' => 'console', 'label' => 'Console'];
      $actions[] = ['id' => 'restart', 'label' => 'Restart'];
      $actions[] = ['id' => 'stop', 'label' => 'Stop'];
    } else {
      $actions[] = ['id' => 'start', 'label' => 'Start'];
    }
    $actions[] = ['id' => 'docker', 'label' => 'Show in Docker tab'];
    $items[] = [
      'type' => 'container', 'id' => "container:$name", 'title' => $name,
      'subtitle' => $ct['Image'], 'icon' => $i['icon'] ?? '', 'url' => $url,
      'cid' => $ct['Id'], 'state' => $running ? 'running' : 'stopped', 'shell' => $i['shell'] ?? 'sh',
      'actions' => $actions,
    ];
  }
  return $items;
}

$sources = ['omni_containers', 'omni_pages'];
$items = [];
foreach ($sources as $source) {
  try { $items = array_merge($items, $source($docroot)); }
  catch (Throwable $e) { error_log("omnisearch: $source failed: ".$e->getMessage()); }
}
echo json_encode(['items' => $items, 'favorites' => omni_fav_load()]);

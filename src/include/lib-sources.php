<?php
require_once __DIR__ . '/lib-i18n.php';

// An action opens a url (newTab: in a new tab), opens a terminal, or sends a docker or vm command.
// confirm: a string key; the browser asks before it runs the action. msg: the prefix of the status strings, if not the id.
function omni_action(string $id, string $label, array $extra = []): array {
  return ['id' => $id, 'label' => omni_t($label)] + $extra;
}

function omni_query(string $value): string { return str_replace('%2F', '/', rawurlencode($value)); }

// $menuOf: page name => parent menu name, as Unraid resolves it. Returns name => ['url', 'root', 'parent'].
function omni_page_tree(array $menuOf): array {
  $tree = [];
  foreach ($menuOf as $name => $menu) {
    $root = null;
    for ($i = 0, $cur = $name; $i < 8 && isset($menuOf[$cur]); $i++) {
      if ($menuOf[$cur] === 'Tasks') { $root = $cur; break; }
      $cur = $menuOf[$cur];
    }
    if ($root === null) continue;
    $tree[$name] = ['url' => $root === $name ? "/$name" : "/$root/$name", 'root' => $root, 'parent' => $menu];
  }
  return $tree;
}

function omni_page_url(array $tree, string $name, string $default): string { return $tree[$name]['url'] ?? $default; }

// Tabs have no Icon= header; these match their webGui menu.
const OMNI_TAB_ICONS = ['Dashboard' => 'fa-tachometer', 'Main' => 'fa-hdd-o', 'Shares' => 'fa-folder-o', 'Users' => 'fa-user',
  'Settings' => 'fa-cog', 'Plugins' => 'fa-puzzle-piece', 'Docker' => 'fa-cubes', 'VMs' => 'fa-desktop', 'Apps' => 'fa-th',
  'Tools' => 'fa-wrench', 'Stats' => 'fa-bar-chart', 'About' => 'fa-info-circle', 'Favorites' => 'fa-star'];

// As process_icon() in Unraid's MainContent.php. $dir: the page's folder under $docroot.
function omni_page_icon(string $icon, string $dir, string $docroot): ?string {
  $icon = trim($icon);
  if (str_ends_with($icon, '.png')) {
    foreach (["$dir/images/$icon", "$dir/$icon"] as $file) if (is_file("$docroot/$file")) return "/$file";
    return null;
  }
  if (str_starts_with($icon, 'icon-')) return $icon;
  if ($icon === '' || $icon[0] === '<') return null;
  return str_starts_with($icon, 'fa-') ? $icon : "fa-$icon";
}

function omni_size(float $kb): string {
  $n = $kb * 1024; $units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  for ($u = 0; $n >= 1000 && $u < count($units) - 1; $u++) $n /= 1000;
  return ($n >= 100 || $u === 0 ? (string)round($n) : number_format($n, $n >= 10 ? 1 : 2)) . " {$units[$u]}";
}

// $site: name => Unraid page header. $enabled: Unraid's Cond check.
// A page without an icon takes the icon of the nearest page above it that has one, else its tab's.
function omni_pages(array $site, array $tree, callable $enabled, string $docroot = ''): array {
  $own = [];
  foreach ($site as $name => $p) {
    $dir = ltrim(substr((string)($p['root'] ?? ''), strlen($docroot)), '/');
    $own[$name] = omni_page_icon((string)($p['Icon'] ?? ''), $dir, $docroot);
  }
  $iconOf = function ($name) use ($own, $tree) {
    for ($i = 0, $cur = $name; $i < 8 && isset($tree[$cur]); $i++) {
      if ($own[$cur] ?? null) return $own[$cur];
      if ($cur === $tree[$cur]['root']) break;
      $cur = $tree[$cur]['parent'];
    }
    return OMNI_TAB_ICONS[$tree[$name]['root'] ?? ''] ?? 'fa-file-o';
  };
  $titleOf = [];
  foreach ($site as $name => $p) {
    $title = $p['Title'] ?? '';
    if ($title !== '') $titleOf[$name] = $title;
    elseif (($tree[$name]['root'] ?? '') === $name) $titleOf[$name] = $name;   // top-level tabs have no Title
  }
  $items = [];
  foreach ($titleOf as $name => $title) {
    $node = $tree[$name] ?? null;
    if (!$node || in_array($node['parent'], ['Buttons', 'xmenu'], true) || !$enabled($site[$name])) continue;
    $isTab = $node['root'] === $name;
    $parent = !$isTab && $node['parent'] !== 'Tasks' && isset($titleOf[$node['parent']]) ? $titleOf[$node['parent']] : $node['root'];
    $local = omni_tr($title);
    $items[] = [
      'type' => 'page', 'id' => "page:$name", 'title' => $local,
      'subtitle' => $isTab ? omni_t('tab') : omni_tr($parent), 'icon' => $iconOf($name),
      'url' => $node['url'], 'actions' => [omni_action('open', 'open')],
    ] + ($local !== $title ? ['en' => $title] : []);
  }
  return $items;
}

// $containers: DockerClient::getDockerContainers(). $info: DockerTemplates::getAllInfo().
function omni_containers(array $containers, array $info): array {
  $items = [];
  foreach ($containers as $ct) {
    $name = $ct['Name']; $i = $info[$name] ?? [];
    $running = !empty($ct['Running']);
    $url = $i['url'] ?? '';
    if (!preg_match('#^https?://#i', $url)) $url = '';
    // The shell comes from the container template. Unraid's terminal checks it too.
    $shell = preg_match('#^[A-Za-z0-9_./-]{1,64}$#', $i['shell'] ?? '') ? $i['shell'] : 'sh';
    $actions = $running && $url ? [omni_action('webui', 'openWebui', ['url' => $url, 'newTab' => true])] : [];
    $actions[] = omni_action('logs', 'logs', ['terminal' => ['docker', $name, '.log']]);
    if ($running) array_push($actions,
      omni_action('console', 'console', ['terminal' => ['docker', $name, $shell]]),
      omni_action('restart', 'restart', ['docker' => 'restart']),
      omni_action('stop', 'stop', ['docker' => 'stop', 'confirm' => 'stopConfirm']));
    else $actions[] = omni_action('start', 'start', ['docker' => 'start']);
    $actions[] = omni_action('docker', 'showDocker', ['url' => '/Docker']);
    $items[] = [
      'type' => 'container', 'id' => "container:$name", 'title' => $name,
      'subtitle' => $ct['Image'], 'icon' => $i['icon'] ?? '', 'url' => $url,
      'cid' => $ct['Id'], 'state' => $running ? 'running' : 'stopped', 'actions' => $actions,
    ];
  }
  return $items;
}

// $vms: one entry per VM: name, uuid, state (Unraid's state name), icon, description, and console:
// the web console url (VNC or SPICE) or '' if the VM has no web console.
function omni_vms(array $vms, string $vmsUrl): array {
  $items = [];
  foreach ($vms as $vm) {
    $state = $vm['state'];
    $vmAction = fn($id, $label, $cmd, $extra = []) => omni_action($id, $label, ['vm' => $cmd] + $extra);
    $actions = [];
    if ($state === 'running') {
      if ($vm['console'] !== '') $actions[] = omni_action('vmConsole', 'console', ['url' => $vm['console'], 'newTab' => true]);
      array_push($actions,
        $vmAction('vmStop', 'stop', 'domain-stop', ['confirm' => 'vmStopConfirm']),
        $vmAction('vmRestart', 'restart', 'domain-restart'),
        $vmAction('vmPause', 'pause', 'domain-pause'),
        $vmAction('vmForceStop', 'forceStop', 'domain-destroy', ['confirm' => 'vmForceStopConfirm']));
    } elseif (in_array($state, ['paused', 'pmsuspended', 'unknown'], true)) {
      array_push($actions,
        $vmAction('vmResume', 'resume', $state === 'pmsuspended' ? 'domain-pmwakeup' : 'domain-resume'),
        $vmAction('vmForceStop', 'forceStop', 'domain-destroy', ['confirm' => 'vmForceStopConfirm']));
    } else {
      $actions[] = $vmAction('vmStart', 'start', 'domain-start');
      if ($vm['console'] !== '') $actions[] = $vmAction('vmStartConsole', 'startConsole', 'domain-start-console', ['msg' => 'vmStart']);
    }
    array_push($actions,
      omni_action('vmEdit', 'edit', ['url' => "$vmsUrl/UpdateVM?uuid=" . omni_query($vm['uuid'])]),
      omni_action('vms', 'showVms', ['url' => $vmsUrl]));
    $items[] = [
      'type' => 'vm', 'id' => "vm:{$vm['name']}", 'title' => $vm['name'],
      'subtitle' => $vm['description'] !== '' ? $vm['description'] : omni_t('vm'), 'icon' => $vm['icon'],
      'uuid' => $vm['uuid'], 'state' => $state === 'running' ? 'running' : ($state === 'paused' || $state === 'pmsuspended' ? 'paused' : 'stopped'),
      'actions' => $actions,
    ];
  }
  return $items;
}

// $shares: Unraid's shares.ini.
function omni_shares(array $shares, string $sharesUrl): array {
  $items = [];
  foreach ($shares as $name => $s) {
    $name = (string)($s['name'] ?? $name);
    $items[] = [
      'type' => 'share', 'id' => "share:$name", 'title' => $name,
      'subtitle' => implode(' · ', array_filter([($s['comment'] ?? '') !== '' ? $s['comment'] : omni_t('share'),
        // shares.ini has no size of the share itself; the Shares tab also shows only the free space.
        isset($s['free']) ? omni_t('free', omni_size((float)$s['free'])) : ''])),
      'icon' => 'fa-folder-o',
      'url' => "$sharesUrl/Share?name=" . omni_query($name),
      'actions' => [omni_action('open', 'open'), omni_action('browse', 'browse', ['url' => "$sharesUrl/Browse?dir=" . omni_query("/mnt/user/$name")])],
    ];
  }
  return $items;
}

// $disks: Unraid's disks.ini. $pools: pool names (pools_filter); the other Cache entries are pool members.
// Follows the Main tab: which devices have a page, and which can be browsed.
function omni_disks(array $disks, array $pools, string $mainUrl): array {
  $items = [];
  foreach ($disks as $name => $d) {
    $name = (string)($d['name'] ?? $name);
    $type = $d['type'] ?? ''; $status = $d['status'] ?? '';
    $boot = in_array($type, ['Flash', 'Boot'], true);
    $shown = match ($type) {
      'Parity' => $status !== 'DISK_NP_DSBL' && $status !== 'DISK_NP',
      'Data' => $status !== 'DISK_NP',
      'Cache' => in_array($name, $pools, true),
      'Flash', 'Boot' => true,
      default => false,
    };
    if (!$shown) continue;
    $kind = omni_t(match ($type) { 'Parity' => 'parityDisk', 'Data' => 'dataDisk', 'Cache' => 'pool', default => 'bootDevice' });
    $id = $type === 'Cache' ? '' : (string)($d['id'] ?? '');
    $space = isset($d['fsSize'], $d['fsFree']) && ($d['fsStatus'] ?? '') === 'Mounted' && (float)$d['fsSize'] > 0
      ? omni_t('freeOf', omni_size((float)$d['fsFree']), omni_size((float)$d['fsSize']))
      : ((float)($d['size'] ?? 0) > 0 ? omni_size((float)$d['size']) : '');
    $url = "$mainUrl/" . ($boot ? 'Boot' : 'Device') . '?name=' . omni_query($name);
    $actions = [omni_action('open', 'open')];
    $mount = (string)($d['fsMountpoint'] ?? '');
    if ($type !== 'Parity' && ($d['fsStatus'] ?? '') === 'Mounted' && $mount !== '')
      $actions[] = omni_action('browse', 'browse', ['url' => "$mainUrl/Browse?dir=" . omni_query($mount)]);
    $items[] = [
      'type' => 'disk', 'id' => "disk:$name", 'title' => omni_tr(ucfirst(preg_replace('/(\d+)$/', ' $1', $name))),
      'subtitle' => implode(' · ', array_filter([$kind, $space, $id])), 'icon' => $boot ? 'fa-usb' : 'fa-hdd-o',
      'url' => $url, 'actions' => $actions,
    ];
  }
  return $items;
}

// $users: Unraid's users.ini.
function omni_users(array $users, string $usersUrl): array {
  $items = [];
  foreach ($users as $name => $u) {
    $name = (string)($u['name'] ?? $name);
    $items[] = [
      'type' => 'user', 'id' => "user:$name", 'title' => $name,
      'subtitle' => ($u['desc'] ?? '') !== '' ? $u['desc'] : omni_t('user'), 'icon' => 'fa-user',
      'url' => "$usersUrl/UserEdit?name=" . omni_query($name), 'actions' => [omni_action('open', 'open')],
    ];
  }
  return $items;
}

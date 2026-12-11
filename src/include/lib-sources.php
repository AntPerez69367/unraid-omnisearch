<?php
require_once __DIR__ . '/lib-i18n.php';

// The types whose source needs a service: without its pid file the type is "unavailable", and the browser
// shows a favorite of that type with the <type>Unavailable string.
const OMNI_SERVICES = ['container' => '/var/run/dockerd.pid', 'vm' => '/var/run/libvirt/libvirtd.pid'];
// How far up the menu tree a page can be from its tab. Unraid's menus are 3 to 4 levels deep.
const OMNI_MENU_DEPTH = 8;

// An action opens a url (newTab: in a new tab), opens a terminal, or sends a docker or vm command.
// confirm: a string key; the browser asks before it runs the action. msg: the prefix of the status strings, if not the id.
function omni_action(string $id, string $label, array $extra = []): array {
  return ['id' => $id, 'label' => omni_t($label)] + $extra;
}

function omni_query(string $value): string { return str_replace('%2F', '/', rawurlencode($value)); }

// The parent menu of a page, as find_pages() in Unraid's PageBuilder.php reads Menu=:
// "$display['users'] Tasks:3" is the value of $display['users'], else Tasks; "/file key=default" reads an ini file.
// $iniKey and $fileKey are Unraid's get_ini_key() and get_file_key().
function omni_menu(array $page, callable $iniKey, callable $fileKey): string {
  $tokens = preg_split('/\s+/', trim($page['Menu'] ?? ''));
  $first = $tokens[0] ?? '';
  $menu = match ($first[0] ?? '') {
    '' => '',
    '$' => $iniKey($first, $tokens[1] ?? ''),
    '/' => $fileKey($first, $tokens[1] ?? ''),
    default => $first,
  };
  return explode(':', (string)$menu)[0];
}

// $menuOf: page name => parent menu name, as Unraid resolves it. Returns name => ['url', 'root', 'parent'].
function omni_page_tree(array $menuOf): array {
  $tree = [];
  foreach ($menuOf as $name => $menu) {
    $root = null;
    for ($depth = 0, $cur = $name; $depth < OMNI_MENU_DEPTH && isset($menuOf[$cur]); $depth++) {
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

// Decimal units with three digits, as the webGui shows sizes. A value that rounds up to 1000 takes the next unit.
function omni_size(float $kb): string {
  $n = $kb * 1024; $units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  for ($u = 0; $n >= 999.5 && $u < count($units) - 1; $u++) $n /= 1000;
  $decimals = $u === 0 || $n >= 99.95 ? 0 : ($n >= 9.995 ? 1 : 2);
  return number_format($n, $decimals) . " {$units[$u]}";
}

// $own: page name => its own icon or null.
function omni_inherited_icon(array $own, array $tree, string $name): string {
  for ($depth = 0, $cur = $name; $depth < OMNI_MENU_DEPTH && isset($tree[$cur]); $depth++) {
    if ($own[$cur] ?? null) return $own[$cur];
    if ($cur === $tree[$cur]['root']) break;
    $cur = $tree[$cur]['parent'];
  }
  return OMNI_TAB_ICONS[$tree[$name]['root'] ?? ''] ?? 'fa-file-o';
}

// The subtitle of a page: "Tab" for a tab, else the title of the menu it is in, else its tab's name.
function omni_page_subtitle(string $name, array $node, array $titleOf): string {
  if ($node['root'] === $name) return omni_t('tab');
  $menu = $node['parent'];
  return omni_translate_text($menu !== 'Tasks' && isset($titleOf[$menu]) ? $titleOf[$menu] : $node['root']);
}

// $site: name => Unraid page header. $enabled: Unraid's Cond check.
// A page without an icon takes the icon of the nearest page above it that has one, else its tab's.
function omni_pages(array $site, array $tree, callable $enabled, string $docroot = ''): array {
  $own = [];
  foreach ($site as $name => $p) {
    $dir = ltrim(substr((string)($p['root'] ?? ''), strlen($docroot)), '/');
    $own[$name] = omni_page_icon((string)($p['Icon'] ?? ''), $dir, $docroot);
  }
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
    $local = omni_translate_text($title);
    $items[] = [
      'type' => 'page', 'id' => "page:$name", 'title' => $local,
      'subtitle' => omni_page_subtitle($name, $node, $titleOf), 'icon' => omni_inherited_icon($own, $tree, $name),
      'url' => $node['url'], 'actions' => [omni_action('open', 'open')],
    ] + ($local !== $title ? ['en' => $title] : []);
  }
  return $items;
}

// $containers: DockerClient::getDockerContainers(). $info: DockerTemplates::getAllInfo().
function omni_containers(array $containers, array $info): array {
  $items = [];
  foreach ($containers as $ct) {
    $name = $ct['Name']; $tpl = $info[$name] ?? [];
    $running = !empty($ct['Running']);
    $url = $tpl['url'] ?? '';
    if (!preg_match('#^https?://#i', $url)) $url = '';
    // The shell comes from the container template. Unraid's terminal checks it too.
    $shell = preg_match('#^[A-Za-z0-9_./-]{1,64}$#', $tpl['shell'] ?? '') ? $tpl['shell'] : 'sh';
    $actions = $running && $url ? [omni_action('webui', 'openWebui', ['url' => $url, 'newTab' => true])] : [];
    $actions[] = omni_action('logs', 'logs', ['terminal' => ['docker', $name, '.log']]);
    if ($running) array_push($actions,
      omni_action('console', 'console', ['terminal' => ['docker', $name, $shell]]),
      omni_action('stop', 'stop', ['docker' => 'stop', 'confirm' => 'stopConfirm']));
    else $actions[] = omni_action('start', 'start', ['docker' => 'start']);
    $items[] = [
      'type' => 'container', 'id' => "container:$name", 'title' => $name,
      'subtitle' => $ct['Image'], 'icon' => $tpl['icon'] ?? '', 'url' => $url,
      'cid' => $ct['Id'], 'state' => $running ? 'running' : 'stopped', 'actions' => $actions,
    ];
  }
  return $items;
}

// Unraid's VM state => the state Omnisearch shows and acts on. The VMs tab offers Resume for an unknown state too.
function omni_vm_state(string $state): string {
  return match ($state) {
    'running' => 'running',
    'paused', 'pmsuspended', 'unknown' => 'paused',
    default => 'stopped',
  };
}

// The web console of a VM, as VMMachines.php builds it. webConsole: the VM has a VNC or SPICE web console
// (for Start with console); url: its address while the VM runs, else ''.
// $autov: Unraid's autov(), which adds the file's version to the url.
function omni_vm_console(object $lv, $res, string $name, bool $running, bool $web, string $host, callable $autov): array {
  $protocol = $lv->domain_get_vmrc_protocol($res);
  $port = $lv->domain_get_vnc_port($res);
  if (!$web || !in_array($protocol, ['vnc', 'spice'], true)) return ['webConsole' => false, 'url' => ''];
  if (!$running) return ['webConsole' => $port != 0 || (bool)$lv->domain_get_vmrc_autoport($res), 'url' => ''];
  if ($port <= 0) return ['webConsole' => true, 'url' => ''];
  $url = $autov("/plugins/dynamix.vm.manager/$protocol.html", true) . '&autoconnect=true&host=' . urlencode($host);
  $url .= $protocol === 'spice'
    ? '&vmname=' . urlencode($name) . "&port=/wsproxy/$port/"
    : '&resize=scale&port=&path=/wsproxy/' . $lv->domain_get_ws_port($res) . '/';
  return ['webConsole' => true, 'url' => $url];
}

// $lv: Unraid's Libvirt object. $domainCfg: domain.cfg (CONSOLE: web, remote or both).
function omni_vm_list(object $lv, array $domainCfg, string $host, callable $autov): array {
  if (!$lv->enabled()) throw new RuntimeException('libvirt is not connected');
  $web = in_array($domainCfg['CONSOLE'] ?? 'web', ['web', 'both'], true);
  $vms = [];
  foreach ($lv->get_domains() ?: [] as $name) {
    $res = $lv->get_domain_by_name($name);
    $state = (string)$lv->domain_state_translate($lv->domain_get_info($res)['state']);
    $icon = (string)$lv->domain_get_icon_url($res);
    if (!str_ends_with($icon, '.png') && !str_starts_with($icon, 'icon-')) $icon = "fa-$icon";
    $vms[] = ['name' => $name, 'uuid' => (string)$lv->domain_get_uuid($res), 'state' => $state, 'icon' => $icon,
              'description' => (string)$lv->domain_get_description($res)]
      + omni_vm_console($lv, $res, $name, $state === 'running', $web, $host, $autov);
  }
  return $vms;
}

// $vms: omni_vm_list().
function omni_vms(array $vms, string $vmsUrl): array {
  $items = [];
  foreach ($vms as $vm) {
    $state = omni_vm_state($vm['state']);
    $vmAction = fn($id, $label, $cmd, $extra = []) => omni_action($id, $label, ['vm' => $cmd] + $extra);
    $forceStop = $vmAction('vmForceStop', 'forceStop', 'domain-destroy', ['confirm' => 'vmForceStopConfirm']);
    $actions = match ($state) {
      'running' => array_merge(
        $vm['url'] !== '' ? [omni_action('vmConsole', 'console', ['url' => $vm['url'], 'newTab' => true])] : [],
        [$vmAction('vmStop', 'stop', 'domain-stop', ['confirm' => 'vmStopConfirm']), $forceStop]),
      'paused' => [$vmAction('vmResume', 'resume', $vm['state'] === 'pmsuspended' ? 'domain-pmwakeup' : 'domain-resume'), $forceStop],
      default => array_merge([$vmAction('vmStart', 'start', 'domain-start')],
        $vm['webConsole'] ? [$vmAction('vmStartConsole', 'startConsole', 'domain-start-console', ['msg' => 'vmStart'])] : []),
    };
    $actions[] = omni_action('vmEdit', 'edit', ['url' => "$vmsUrl/UpdateVM?uuid=" . omni_query($vm['uuid'])]);
    $items[] = [
      'type' => 'vm', 'id' => "vm:{$vm['name']}", 'title' => $vm['name'],
      'subtitle' => $vm['description'] !== '' ? $vm['description'] : omni_t('vm'), 'icon' => $vm['icon'],
      'uuid' => $vm['uuid'], 'state' => $state, 'actions' => $actions,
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

// As the Main tab: which devices have a page. $pools: pool names; the other Cache entries are pool members.
function omni_disk_shown(string $name, array $d, array $pools): bool {
  $status = $d['status'] ?? '';
  return match ($d['type'] ?? '') {
    'Parity' => $status !== 'DISK_NP_DSBL' && $status !== 'DISK_NP',
    'Data' => $status !== 'DISK_NP',
    'Cache' => in_array($name, $pools, true),
    'Flash', 'Boot' => true,
    default => false,
  };
}

// Free space of a mounted file system, else the size of the device (parity), else ''.
function omni_disk_space(array $d, bool $mounted): string {
  if ($mounted && isset($d['fsFree']) && (float)($d['fsSize'] ?? 0) > 0) return omni_t('freeOf', omni_size((float)($d['fsFree'] ?? 0)), omni_size((float)$d['fsSize']));
  return (float)($d['size'] ?? 0) > 0 ? omni_size((float)$d['size']) : '';
}

// $disks: Unraid's disks.ini. $pools: pool names (pools_filter). $bootPage: the boot device's page, Boot or Flash.
function omni_disks(array $disks, array $pools, string $mainUrl, string $bootPage = 'Boot'): array {
  $items = [];
  foreach ($disks as $name => $d) {
    $name = (string)($d['name'] ?? $name);
    if (!omni_disk_shown($name, $d, $pools)) continue;
    $type = $d['type'];
    $boot = in_array($type, ['Flash', 'Boot'], true);
    $mounted = ($d['fsStatus'] ?? '') === 'Mounted';
    $kind = omni_t(match ($type) { 'Parity' => 'parityDisk', 'Data' => 'dataDisk', 'Cache' => 'pool', default => 'bootDevice' });
    $id = $type === 'Cache' ? '' : (string)($d['id'] ?? '');
    $space = omni_disk_space($d, $mounted);
    $url = "$mainUrl/" . ($boot ? $bootPage : 'Device') . '?name=' . omni_query($name);
    $actions = [omni_action('open', 'open')];
    $mount = (string)($d['fsMountpoint'] ?? '');
    if ($type !== 'Parity' && $mounted && $mount !== '')
      $actions[] = omni_action('browse', 'browse', ['url' => "$mainUrl/Browse?dir=" . omni_query($mount)]);
    $items[] = [
      'type' => 'disk', 'id' => "disk:$name", 'title' => omni_translate_text(ucfirst(preg_replace('/(\d+)$/', ' $1', $name))),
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

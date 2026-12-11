<?php
// On an Unraid server only: checks that the Unraid functions, methods, pages and endpoints Omnisearch uses exist.
// Run it on the oldest release that omnisearch.plg allows (min=) before you lower or keep that version.
$docroot = '/usr/local/emhttp';
if (!is_file("$docroot/webGui/include/Helpers.php")) { echo "Not an Unraid server: skipped\n"; exit(0); }
require_once "$docroot/webGui/include/Helpers.php";
require_once "$docroot/webGui/include/PageBuilder.php";
require_once "$docroot/plugins/dynamix.vm.manager/include/libvirt.php";

$missing = [];
foreach (['parse_plugin_cfg', 'pools_filter', '_var', 'autov', 'build_pages', 'page_enabled', 'get_ini_key', 'get_file_key', 'my_explode'] as $fn)
  if (!function_exists($fn)) $missing[] = "function $fn()";
foreach (['enabled', 'get_domains', 'get_domain_by_name', 'domain_get_info', 'domain_state_translate', 'domain_get_icon_url',
          'domain_get_uuid', 'domain_get_description', 'domain_get_vmrc_protocol', 'domain_get_vnc_port',
          'domain_get_vmrc_autoport', 'domain_get_ws_port'] as $m)
  if (!method_exists('Libvirt', $m)) $missing[] = "Libvirt::$m()";
$files = [
  'webGui/include/Translations.php', 'webGui/include/DefaultPageLayout/evalContent.php',
  'plugins/dynamix.docker.manager/include/DockerClient.php', 'plugins/dynamix.docker.manager/include/Events.php',
  'plugins/dynamix.vm.manager/include/libvirt_helpers.php', 'plugins/dynamix.vm.manager/include/VMajax.php',
  'plugins/dynamix.vm.manager/vnc.html', 'plugins/dynamix.vm.manager/spice.html', 'webGui/include/OpenTerminal.php',
];
foreach ($files as $f) if (!is_file("$docroot/$f")) $missing[] = $f;
// Pages that items link to. The boot device links to Boot, or to Flash on a release without Boot.
foreach (['Main', 'Device', 'Browse', 'Shares', 'Share', 'UserEdit', 'UpdateVM'] as $p)
  if (!glob("$docroot/plugins/*/$p.page")) $missing[] = "$p.page";
if (!glob("$docroot/plugins/*/Boot.page") && !glob("$docroot/plugins/*/Flash.page")) $missing[] = 'Boot.page or Flash.page';
$vmajax = (string)@file_get_contents("$docroot/plugins/dynamix.vm.manager/include/VMajax.php");
foreach (['domain-start', 'domain-start-console', 'domain-stop', 'domain-destroy', 'domain-resume', 'domain-pmwakeup'] as $cmd)
  if (!str_contains($vmajax, "case '$cmd':")) $missing[] = "VMajax.php $cmd";

$version = @parse_ini_file('/etc/unraid-version')['version'] ?? '?';
echo $missing ? "FAIL Unraid $version lacks: " . implode(', ', $missing) . "\n" : "PASS Unraid $version has every function, page and command Omnisearch uses\n";
exit($missing ? 1 : 0);

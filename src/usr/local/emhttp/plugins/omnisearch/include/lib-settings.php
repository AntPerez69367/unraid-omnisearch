<?php
const OMNI_LISTS = ['favorites', 'recent'];

function omni_list_order(array $cfg): array {
  $order = array_values(array_unique(array_intersect(array_map('trim', explode(',', (string)($cfg['ORDER'] ?? ''))), OMNI_LISTS)));
  return array_merge($order, array_values(array_diff(OMNI_LISTS, $order)));
}

function omni_list_shown(array $cfg, string $list): bool {
  return ($cfg[strtoupper($list)] ?? '') !== 'no';
}

function omni_defaults(): array {
  global $docroot;
  return parse_ini_file("$docroot/plugins/omnisearch/default.cfg") ?: [];
}

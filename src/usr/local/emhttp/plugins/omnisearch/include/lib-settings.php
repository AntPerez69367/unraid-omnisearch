<?php
/* Omnisearch settings helpers, shared by Omnisearch.page and OmnisearchSettings.page. */
const OMNI_LISTS = ['favorites', 'recent'];   // lists shown in an empty search box; first = default order

// ORDER="recent,favorites" -> ['recent', 'favorites']. Unknown names are dropped, missing ones added at the end.
function omni_list_order(array $cfg): array {
  $order = array_values(array_unique(array_intersect(array_map('trim', explode(',', (string)($cfg['ORDER'] ?? ''))), OMNI_LISTS)));
  return array_merge($order, array_values(array_diff(OMNI_LISTS, $order)));
}

function omni_list_shown(array $cfg, string $list): bool {
  return ($cfg[strtoupper($list)] ?? 'yes') !== 'no';
}

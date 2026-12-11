<?php
/* Omnisearch favorites endpoint.
 * POST action=add|remove id=<item id>
 * POST action=move id=<item id> dir=up|down
 * Answers {favorites: [...]} or {error: "..."}. The webGui adds csrf_token to POSTs and Unraid checks it. */
require_once __DIR__ . '/lib-favorites.php';
header('Content-Type: application/json');

$action = $_POST['action'] ?? '';
$id     = (string)($_POST['id'] ?? '');
$list   = omni_fav_load();

if ($_SERVER['REQUEST_METHOD'] !== 'POST') { echo json_encode(['favorites' => $list]); exit; }
if (!omni_fav_valid($id)) { http_response_code(400); echo json_encode(['error' => 'The item is not valid.']); exit; }

$pos = array_search($id, $list, true);
switch ($action) {
  case 'add':
    if ($pos === false) {
      if (count($list) >= OMNI_FAV_MAX) { echo json_encode(['error' => 'You can have a maximum of ' . OMNI_FAV_MAX . ' favorites.']); exit; }
      $list[] = $id;
    }
    break;
  case 'remove':
    if ($pos !== false) array_splice($list, $pos, 1);
    break;
  case 'move':
    $to = $pos === false ? false : $pos + (($_POST['dir'] ?? '') === 'up' ? -1 : 1);
    if ($to !== false && $to >= 0 && $to < count($list)) [$list[$pos], $list[$to]] = [$list[$to], $list[$pos]];
    break;
  default:
    http_response_code(400); echo json_encode(['error' => 'The action is not valid.']); exit;
}
if (!omni_fav_save($list)) { http_response_code(500); echo json_encode(['error' => 'Omnisearch cannot save the favorites.']); exit; }
echo json_encode(['favorites' => $list]);

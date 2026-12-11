<?php
// CSRF: the webGui adds csrf_token to every POST and local_prepend.php checks it.
$docroot ??= ($_SERVER['DOCUMENT_ROOT'] ?: '/usr/local/emhttp');
$_SERVER['REQUEST_URI'] = 'omnisearch';   // Translations.php loads languages/<locale>/omnisearch.txt
require_once "$docroot/webGui/include/Translations.php";
require_once __DIR__ . '/lib-favorites.php';
header('Content-Type: application/json');

function omni_reply(int $code, array $body): void {
  http_response_code($code);
  echo json_encode($body);
  exit;
}

try {
  if ($_SERVER['REQUEST_METHOD'] !== 'POST') omni_reply(200, ['favorites' => omni_fav_load()]);
  omni_reply(200, ['favorites' => omni_fav_update((string)($_POST['action'] ?? ''), (string)($_POST['id'] ?? ''), (string)($_POST['dir'] ?? ''))]);
} catch (InvalidArgumentException $e) {
  omni_reply(400, ['error' => $e->getMessage()]);
} catch (OmniFavError $e) {
  omni_reply(500, ['error' => $e->getMessage()]);
}

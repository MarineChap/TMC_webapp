<?php
// Sert les fichiers envoyés (assets/images/…) seulement aux navigateurs qui ont
// saisi le mot de passe de lecture. Le .htaccess interdit l'accès direct.

declare(strict_types=1);
require __DIR__ . '/lib.php';

header('X-Robots-Tag: noindex, nofollow');

if (!has_view_access()) {
    http_response_code(403);
    exit;
}

// Nom lu dans l'adresse demandée (et non dans ?f=) : les espaces, accents et
// apostrophes des noms de fichiers passent ainsi sans être altérés par la réécriture.
$uriPath = rawurldecode((string)parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH));
$name = basename($uriPath);
if ($name === 'image.php') {
    $name = basename((string)($_GET['f'] ?? ''));
}
$file = __DIR__ . '/assets/images/' . $name;
if (!is_file($file)) {
    http_response_code(404);
    exit;
}

$types = [
    'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'gif' => 'image/gif',
    'webp' => 'image/webp', 'svg' => 'image/svg+xml', 'mp4' => 'video/mp4', 'webm' => 'video/webm',
    'pdf' => 'application/pdf',
];
$ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
header('Content-Type: ' . ($types[$ext] ?? 'application/octet-stream'));
header('Content-Length: ' . filesize($file));
header('Cache-Control: private, max-age=86400');
header('X-Content-Type-Options: nosniff');
readfile($file);

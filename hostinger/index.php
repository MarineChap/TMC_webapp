<?php
// Porte d'entrée : demande le mot de passe de lecture une seule fois, puis sert
// l'application (app.html, issu du build Vite). Le cookie dure 400 jours et se
// prolonge à chaque visite : un écran allumé en permanence ne le redemande jamais.

declare(strict_types=1);
require __DIR__ . '/lib.php';

header('X-Robots-Tag: noindex, nofollow');
header('Cache-Control: no-store');

$error = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['view_password'])) {
    if (cfg('view_password') !== '' && hash_equals(cfg('view_password'), (string)$_POST['view_password'])) {
        set_view_cookie();
        header('Location: ' . base_path(), true, 303);
        exit;
    }
    usleep(500000);
    $error = 'Mot de passe incorrect';
}

if (has_view_access()) {
    set_view_cookie();
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/app.html');
    exit;
}

http_response_code($error ? 401 : 200);
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Accès protégé</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui, sans-serif; background: #1d2a33; color: #eee; }
  form { background: #2a3a45; padding: 2rem; border-radius: 10px; display: grid; gap: 1rem; min-width: 280px; }
  input, button { font-size: 1rem; padding: .7rem; border-radius: 6px; border: 0; }
  button { background: #c62828; color: #fff; cursor: pointer; }
  .err { color: #ff8a80; margin: 0; }
</style>
</head>
<body>
<form method="post" autocomplete="on">
  <label for="p">Mot de passe</label>
  <input id="p" name="view_password" type="password" autofocus required autocomplete="current-password">
  <?php if ($error): ?><p class="err"><?= htmlspecialchars($error) ?></p><?php endif; ?>
  <button type="submit">Entrer</button>
</form>
</body>
</html>

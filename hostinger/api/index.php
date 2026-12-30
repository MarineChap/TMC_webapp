<?php
// API de l'application, mêmes routes que src/server.ts (Express).
// Le .htaccess envoie /<dossier>/api/<route> ici avec ?route=<route>.

declare(strict_types=1);
require __DIR__ . '/../lib.php';

header('X-Robots-Tag: noindex, nofollow');
header('Cache-Control: no-store');

function json_out($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo is_string($data) ? $data : json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $detail, int $status): void
{
    json_out(['detail' => $detail], $status);
}

function raw_body(): string
{
    static $raw = null;
    return $raw ??= (file_get_contents('php://input') ?: '');
}

// Champs de contrôle (category, password, index…)
function body(): array
{
    $b = json_decode(raw_body(), true);
    return is_array($b) ? $b : [];
}

// Contenu d'un élément, décodé en objets pour que {} reste {} une fois réenregistré.
function body_object(string $field)
{
    $b = json_decode(raw_body());
    return $b instanceof stdClass && property_exists($b, $field) ? $b->$field : null;
}

function require_admin(): void
{
    if (!is_admin()) {
        fail('Mot de passe requis ou session expirée', 401);
    }
}

function http_get(string $url, array $headers = [], bool $verifySsl = true): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_HEADER => true,
        CURLOPT_SSL_VERIFYPEER => $verifySsl,
        CURLOPT_SSL_VERIFYHOST => $verifySsl ? 2 : 0,
        CURLOPT_USERAGENT => 'TMC-webapp',
    ]);
    $raw = curl_exec($ch);
    if ($raw === false) {
        $err = curl_error($ch);
        curl_close($ch);
        throw new RuntimeException($err);
    }
    $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $headerSize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    curl_close($ch);
    return ['status' => $status, 'headers' => substr($raw, 0, $headerSize), 'body' => substr($raw, $headerSize)];
}

function item_label(array $item): ?string
{
    return $item['name'] ?? $item['title'] ?? null;
}

// Tout ce qui est derrière l'API demande d'avoir saisi le mot de passe de lecture.
if (!has_view_access()) {
    fail('Accès non autorisé', 403);
}

$route = trim((string)($_GET['route'] ?? ''), '/');
$method = $_SERVER['REQUEST_METHOD'];

try {
    switch ("$method $route") {
        case 'GET db':
            cleanup_if_due();
            json_out(db_json());

        case 'GET last-modified':
            json_out(['last_modified' => last_modified()]);

        case 'POST auth/login':
            $pwd = body()['password'] ?? null;
            if (!is_string($pwd) || !hash_equals(cfg('view_password'), $pwd)) {
                usleep(500000); // ralentit les essais en série
                fail('Mot de passe incorrect', 401);
            }
            add_log('login');
            json_out(['access_token' => admin_token()]);

        case 'GET auth/session':
            if (!is_admin()) {
                fail('Session invalide', 401);
            }
            json_out(['ok' => true]);

        case 'POST save':
            require_admin();
            $b = body();
            $cat = $b['category'] ?? '';
            if (!in_array($cat, CATEGORIES, true) || !array_key_exists('item', $b)) {
                fail('Invalid category', 400);
            }
            $item = $b['item'];
            db()->beginTransaction();
            $items = $cat === 'flashNews' ? [] : load_category($cat);
            $items[] = canonical(body_object('item'));
            if ($cat === 'events') {
                $items = sort_events($items);
            }
            save_category($cat, $items);
            db()->commit();
            if (in_array($cat, MESSAGE_CATEGORIES, true)) {
                add_log('message_created', ['category' => $cat, 'text' => mb_substr((string)($item['text'] ?? ''), 0, 50)]);
            } else {
                add_log('item_added', ['category' => $cat, 'name' => is_array($item) ? item_label($item) : null]);
            }
            json_out(['status' => 'success']);

        case 'POST update':
            require_admin();
            $b = body();
            $cat = $b['category'] ?? '';
            if (!in_array($cat, CATEGORIES, true)) {
                fail('Invalid category', 400);
            }
            db()->beginTransaction();
            $items = load_category($cat);
            $i = $b['originalIndex'] ?? null;
            if (!is_int($i) || $i < 0 || $i >= count($items)) {
                db()->rollBack();
                fail('Item not found', 404);
            }
            $updated = $b['updatedItem'] ?? null;
            $items[$i] = canonical(body_object('updatedItem'));
            if ($cat === 'events') {
                $items = sort_events($items);
            }
            save_category($cat, $items);
            db()->commit();
            $u = is_array($updated) ? $updated : [];
            add_log('item_updated', ['category' => $cat, 'name' => item_label($u) ?? mb_substr((string)($u['text'] ?? ''), 0, 50)]);
            json_out(['status' => 'success']);

        case 'POST delete':
            require_admin();
            $b = body();
            $cat = $b['category'] ?? '';
            if (!in_array($cat, CATEGORIES, true)) {
                fail('Category not found', 404);
            }
            $item = $b['item'] ?? null;
            $target = canonical(body_object('item'));
            db()->beginTransaction();
            $items = load_category($cat);
            $index = null;
            foreach ($items as $k => $json) {
                if (canonical(json_decode($json)) === $target) {
                    $index = $k;
                    break;
                }
            }
            if ($index === null) {
                db()->rollBack();
                fail('Item not found', 404);
            }
            array_splice($items, $index, 1);
            save_category($cat, $items);
            db()->commit();

            // Supprime les images de l'élément (uniquement dans assets/images/).
            $images = is_array($item) ? ($item['images'] ?? (isset($item['image']) ? [$item['image']] : [])) : [];
            foreach ((array)$images as $img) {
                if (is_string($img) && strpos($img, 'assets/images/') === 0) {
                    $file = find_image(basename($img));
                    if ($file !== null) {
                        @unlink($file);
                    }
                }
            }
            if (in_array($cat, MESSAGE_CATEGORIES, true)) {
                add_log('message_deleted', ['category' => $cat, 'text' => mb_substr((string)($item['text'] ?? ''), 0, 50)]);
            } else {
                add_log('item_deleted', ['category' => $cat, 'name' => is_array($item) ? item_label($item) : null]);
            }
            json_out(['status' => 'success']);

        case 'POST upload':
            require_admin();
            $files = $_FILES['files'] ?? null;
            if (!$files || empty($files['name'])) {
                fail('No files uploaded', 400);
            }
            $dir = images_dir();
            if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
                fail("Impossible de créer le dossier des images sur le serveur", 500);
            }
            $allowed = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'mp4', 'webm', 'pdf'];
            $paths = [];
            $names = (array)$files['name'];
            foreach ($names as $k => $name) {
                if (((array)$files['error'])[$k] !== UPLOAD_ERR_OK) {
                    fail("Échec de l'envoi de $name", 400);
                }
                $name = basename((string)$name);
                $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
                if (!in_array($ext, $allowed, true)) {
                    fail("Type de fichier refusé : $name", 400);
                }
                if (!@move_uploaded_file(((array)$files['tmp_name'])[$k], "$dir/$name")) {
                    fail("Impossible d'enregistrer $name sur le serveur", 500);
                }
                $paths[] = "assets/images/$name";
            }
            json_out(['paths' => $paths]);

        case 'GET logs':
            require_admin();
            $rows = db()->query('SELECT data FROM tmc_logs ORDER BY id')->fetchAll(PDO::FETCH_COLUMN);
            json_out('[' . implode(',', $rows) . ']');

        case 'GET sdmis-rss':
            $r = http_get('https://www.sdmis.fr/feed/');
            if ($r['status'] !== 200) {
                fail('Failed to fetch SDMIS feed', 500);
            }
            header('Content-Type: text/xml; charset=utf-8');
            echo $r['body'];
            exit;

        case 'GET weather-alerts':
            $r = http_get('https://api.open-meteo.com/v1/forecast?latitude=45.641&longitude=4.722&hourly=weathercode&forecast_days=1&timezone=auto');
            if ($r['status'] !== 200) {
                fail('open-meteo failed', 500);
            }
            $codes = json_decode($r['body'], true)['hourly']['weathercode'] ?? [];
            $upcoming = array_slice($codes, (int)date('G'), 6);
            $first = function (callable $cond) use ($upcoming) {
                foreach ($upcoming as $i => $c) {
                    if ($c !== null && $cond($c)) {
                        return $i === 0 ? 'maintenant' : "dans {$i}h";
                    }
                }
                return null;
            };
            $storm = $first(fn($c) => $c >= 95);
            $rain = $first(fn($c) => ($c >= 65 && $c <= 67) || ($c >= 80 && $c <= 82));
            $snow = $first(fn($c) => $c >= 71 && $c <= 77);
            $fog = $first(fn($c) => $c >= 45 && $c <= 48);
            $alerts = [];
            if ($storm) {
                $alerts[] = ['level' => 'orange', 'label' => "Orages ($storm)"];
            } elseif ($rain) {
                $alerts[] = ['level' => 'yellow', 'label' => "Pluies ($rain)"];
            }
            if ($snow) {
                $alerts[] = ['level' => 'orange', 'label' => "Neige / Verglas ($snow)"];
            }
            if ($fog) {
                $alerts[] = ['level' => 'yellow', 'label' => "Brouillard ($fog)"];
            }
            json_out(['alerts' => $alerts]);

        case 'GET traffic-incidents':
            $key = cfg('tomtom_api_key');
            if ($key === '') {
                fail('TomTom API Key missing', 500);
            }
            $q = http_build_query([
                'key' => $key,
                'bbox' => '4.581,45.491,5.013,45.797',
                'fields' => '{incidents{type,properties{iconCategory,events{description},from,to,roadNumbers},geometry{type,coordinates}}}',
                'language' => 'fr-FR',
            ]);
            $r = http_get("https://api.tomtom.com/traffic/services/5/incidentDetails?$q");
            if ($r['status'] !== 200) {
                json_out(['error' => $r['body']], $r['status'] ?: 500);
            }
            json_out($r['body']);

        case 'GET inventory-alerts':
            $url = cfg('inventaire_alerts_url');
            if ($url === '') {
                json_out([]);
            }
            $headers = ['Referer: ' . $url];
            $authUrl = cfg('inventaire_auth_url');
            if ($authUrl !== '') {
                // Récupère le cookie de session sans suivre la redirection.
                $a = http_get($authUrl, [], false);
                if (preg_match('/^set-cookie:\s*([^;\r\n]+)/mi', $a['headers'], $m)) {
                    $headers[] = 'Cookie: ' . $m[1];
                }
            }
            // Certificat autosigné possible sur le NAS, comme dans la version Node.
            $r = http_get($url, $headers, false);
            if ($r['status'] !== 200) {
                json_out(['error' => 'Failed to fetch inventory'], $r['status'] ?: 500);
            }
            json_out($r['body']);

        case 'GET ip':
            // Sur le Pi, affiche l'adresse locale pour se connecter. Ici : l'adresse publique.
            $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
            json_out([
                'ip' => $_SERVER['HTTP_HOST'] . rtrim(base_path(), '/'),
                'protocol' => $https ? 'https' : 'http',
                'port' => $https ? 443 : 80,
            ]);

        case 'GET test':
            json_out(['message' => 'API is working']);

        default:
            fail('Not found', 404);
    }
} catch (Throwable $e) {
    try {
        if (db()->inTransaction()) {
            db()->rollBack();
        }
    } catch (Throwable $ignored) {
    }
    error_log('TMC API: ' . $e->getMessage());
    fail($e->getMessage(), 500);
}

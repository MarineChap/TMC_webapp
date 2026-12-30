<?php
// Fonctions communes à la porte d'entrée (index.php) et à l'API (api/index.php).
// Version Hostinger (PHP + MySQL) du serveur Express src/server.ts.

declare(strict_types=1);

// Configuration : de préférence tmc-config.php à côté de public_html/ (hors du
// web et hors du dépôt Git déployé), sinon config.php dans ce dossier.
$configFile = null;
foreach ([dirname(__DIR__, 2) . '/tmc-config.php', __DIR__ . '/config.php'] as $candidate) {
    if (@is_file($candidate)) {
        $configFile = $candidate;
        break;
    }
}
if ($configFile === null) {
    http_response_code(500);
    exit('Configuration manquante : copier config.example.php en tmc-config.php à côté de public_html/ et le remplir.');
}
$CONFIG = require $configFile;

date_default_timezone_set('Europe/Paris');

const CATEGORIES = ['chiefMessages', 'amicalistMessages', 'recruits', 'events', 'flashNews', 'sdmisNews'];
const MESSAGE_CATEGORIES = ['chiefMessages', 'amicalistMessages', 'sdmisNews'];
const VIEW_COOKIE = 'tmc_view';
const VIEW_COOKIE_DAYS = 400; // durée maximale acceptée par les navigateurs, prolongée à chaque visite
const MAX_LOG_ENTRIES = 1000;

function cfg(string $key, $default = '')
{
    global $CONFIG;
    return $CONFIG[$key] ?? $default;
}

// ---------------------------------------------------------------- Fichiers envoyés

// Dossier des images envoyées : tmc-images/ à côté de tmc-config.php, hors de
// public_html/. Chaque déploiement Git de Hostinger recrée public_html/ et efface
// ce qui n'est pas dans le dépôt : rien d'envoyé ne doit y être enregistré.
// En local (config.php dans ce dossier) : assets/images/.
function images_dir(): string
{
    global $configFile;
    return dirname($configFile) === __DIR__ ? __DIR__ . '/assets/images' : dirname($configFile) . '/tmc-images';
}

// Chemin d'une image envoyée, ou null. Les adresses restent assets/images/<nom>.
function find_image(string $name): ?string
{
    foreach ([images_dir(), __DIR__ . '/assets/images'] as $dir) {
        if ($name !== '' && is_file("$dir/$name")) {
            return "$dir/$name";
        }
    }
    return null;
}

// ---------------------------------------------------------------- Accès lecture

// Jeton du cookie de lecture : dérivé du mot de passe de lecture. Changer ce mot de
// passe dans config.php déconnecte donc tous les écrans.
function view_token(): string
{
    return hash_hmac('sha256', 'tmc-view:' . cfg('view_password'), cfg('secret'));
}

function base_path(): string
{
    // Dossier de l'application vu depuis le navigateur, ex. /tmc-x7k2/
    $dir = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');
    if (substr($dir, -4) === '/api') {
        $dir = substr($dir, 0, -4);
    }
    return $dir . '/';
}

function set_view_cookie(): void
{
    setcookie(VIEW_COOKIE, view_token(), [
        'expires' => time() + VIEW_COOKIE_DAYS * 86400,
        'path' => base_path(),
        'secure' => true,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function has_view_access(): bool
{
    if (cfg('view_password') === '') {
        return false;
    }
    $c = $_COOKIE[VIEW_COOKIE] ?? '';
    return is_string($c) && hash_equals(view_token(), $c);
}

// ---------------------------------------------------------------- Accès édition

// Un seul mot de passe : avoir passé la porte d'entrée donne aussi le droit de
// modifier. Le jeton renvoyé par api/auth/login n'existe que pour le client.
function admin_token(): string
{
    return hash_hmac('sha256', 'tmc-edit', view_token());
}

function is_admin(): bool
{
    return has_view_access();
}

// ---------------------------------------------------------------- Base MySQL

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $pdo = new PDO(
            'mysql:host=' . cfg('db_host', 'localhost') . ';dbname=' . cfg('db_name') . ';charset=utf8mb4',
            cfg('db_user'),
            cfg('db_password'),
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
        );
        ensure_schema($pdo);
    }
    return $pdo;
}

// Crée les tables au premier appel : pas besoin d'importer schema.sql à la main.
function ensure_schema(PDO $pdo): void
{
    $pdo->exec("CREATE TABLE IF NOT EXISTS tmc_items (
        id INT AUTO_INCREMENT PRIMARY KEY,
        category VARCHAR(32) NOT NULL,
        position INT NOT NULL,
        data LONGTEXT NOT NULL,
        KEY category_position (category, position)
    ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $pdo->exec("CREATE TABLE IF NOT EXISTS tmc_meta (
        k VARCHAR(32) PRIMARY KEY,
        v VARCHAR(64) NOT NULL
    ) DEFAULT CHARSET=utf8mb4");
    $pdo->exec("CREATE TABLE IF NOT EXISTS tmc_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        data LONGTEXT NOT NULL
    ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}

// Forme canonique d'un élément : sert au stockage et à la comparaison (suppression).
function canonical($value): string
{
    return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
}

// Éléments d'une catégorie, en texte JSON (pas de décodage : les objets vides
// restent des objets).
function load_category(string $cat): array
{
    $st = db()->prepare('SELECT data FROM tmc_items WHERE category = ? ORDER BY position');
    $st->execute([$cat]);
    return $st->fetchAll(PDO::FETCH_COLUMN);
}

function save_category(string $cat, array $jsonItems): void
{
    $pdo = db();
    $pdo->prepare('DELETE FROM tmc_items WHERE category = ?')->execute([$cat]);
    $ins = $pdo->prepare('INSERT INTO tmc_items (category, position, data) VALUES (?, ?, ?)');
    foreach (array_values($jsonItems) as $i => $json) {
        $ins->execute([$cat, $i, $json]);
    }
    touch_db();
}

function touch_db(): void
{
    db()->prepare('REPLACE INTO tmc_meta (k, v) VALUES (?, ?)')->execute(['last_modified', sprintf('%.3f', microtime(true))]);
}

function last_modified(): float
{
    $v = db()->query("SELECT v FROM tmc_meta WHERE k = 'last_modified'")->fetchColumn();
    return $v === false ? 0.0 : (float)$v;
}

// Tout le contenu, au format de l'ancien data/db.json.
function db_json(): string
{
    $parts = [];
    foreach (CATEGORIES as $cat) {
        $parts[] = json_encode($cat) . ':[' . implode(',', load_category($cat)) . ']';
    }
    return '{' . implode(',', $parts) . '}';
}

function sort_events(array $jsonItems): array
{
    $time = function (string $json): float {
        $d = json_decode($json, true)['date'] ?? '';
        $t = is_string($d) ? strtotime($d) : false;
        return $t === false ? 0 : $t;
    };
    usort($jsonItems, fn($a, $b) => $time($a) <=> $time($b));
    return $jsonItems;
}

// Remplace la tâche périodique du serveur Node : retire les flash infos expirées
// et les événements de plus d'un jour. Exécutée au plus une fois toutes les 10 min.
function cleanup_if_due(): void
{
    $pdo = db();
    $last = (int)$pdo->query("SELECT v FROM tmc_meta WHERE k = 'last_cleanup'")->fetchColumn();
    if (time() - $last < 600) {
        return;
    }
    $pdo->prepare('REPLACE INTO tmc_meta (k, v) VALUES (?, ?)')->execute(['last_cleanup', (string)time()]);

    $now = time();
    $pdo->beginTransaction();
    try {
        $flash = load_category('flashNews');
        $keptFlash = array_filter($flash, function ($json) use ($now) {
            $end = json_decode($json, true)['endTime'] ?? null;
            if (!$end) {
                return true;
            }
            $t = strtotime((string)$end);
            return $t === false || $t > $now;
        });
        if (count($keptFlash) !== count($flash)) {
            save_category('flashNews', $keptFlash);
        }

        $events = load_category('events');
        $keptEvents = array_filter($events, function ($json) use ($now) {
            $d = json_decode($json, true)['date'] ?? null;
            $t = $d ? strtotime((string)$d) : false;
            return $t === false || $t >= $now - 86400;
        });
        if (count($keptEvents) !== count($events)) {
            save_category('events', $keptEvents);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        error_log('TMC cleanup: ' . $e->getMessage());
    }
}

function add_log(string $action, array $meta = []): void
{
    try {
        $now = DateTime::createFromFormat('U.u', sprintf('%.6F', microtime(true)));
        $entry = array_merge(['timestamp' => $now->format('Y-m-d\TH:i:s.v\Z'), 'action' => $action], $meta);
        db()->prepare('INSERT INTO tmc_logs (data) VALUES (?)')->execute([canonical($entry)]);
        // Garde les MAX_LOG_ENTRIES/2 plus récentes quand on dépasse la limite.
        if (random_int(1, 50) === 1) {
            $count = (int)db()->query('SELECT COUNT(*) FROM tmc_logs')->fetchColumn();
            if ($count > MAX_LOG_ENTRIES) {
                $keepFrom = (int)db()->query('SELECT id FROM tmc_logs ORDER BY id DESC LIMIT 1 OFFSET ' . (int)(MAX_LOG_ENTRIES / 2 - 1))->fetchColumn();
                db()->prepare('DELETE FROM tmc_logs WHERE id < ?')->execute([$keepFrom]);
            }
        }
    } catch (Throwable $e) {
        error_log('TMC log: ' . $e->getMessage());
    }
}

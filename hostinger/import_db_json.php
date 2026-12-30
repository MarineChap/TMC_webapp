<?php
// Importe un data/db.json (ex. celui du Pi) dans la base MySQL.
// Usage, en SSH sur Hostinger, depuis le dossier de l'application :
//   php import_db_json.php db.json
// Remplace le contenu actuel des catégories présentes dans le fichier.

declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}
require __DIR__ . '/lib.php';

$path = $argv[1] ?? '';
$data = json_decode((string)@file_get_contents($path));
if (!$data instanceof stdClass) {
    fwrite(STDERR, "Fichier JSON illisible : $path\n");
    exit(1);
}
db()->beginTransaction();
foreach (CATEGORIES as $cat) {
    if (!isset($data->$cat) || !is_array($data->$cat)) {
        continue;
    }
    // Décodage en objets (stdClass) : les objets vides restent des objets.
    $items = array_map('canonical', $data->$cat);
    save_category($cat, $items);
    echo "$cat : " . count($items) . " élément(s)\n";
}
db()->commit();
echo "Import terminé. Pensez à envoyer aussi les images du Pi dans tmc-images/, à côté de public_html/.\n";

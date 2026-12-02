<?php
// Copier en config.php (jamais versionné) et remplir.
return [
    // Base MySQL créée dans hPanel > Bases de données > Gestion
    'db_host' => 'localhost',
    'db_name' => 'u123456789_tmc',
    'db_user' => 'u123456789_tmc',
    'db_password' => '',

    // Mot de passe unique, demandé une seule fois par navigateur : il donne accès
    // au site et à l'édition
    'view_password' => '',
    // Chaîne aléatoire longue, ex. sortie de : openssl rand -hex 32
    'secret' => '',

    // Comme le .env du Pi
    'tomtom_api_key' => '',
    'inventaire_alerts_url' => '',
    'inventaire_auth_url' => '',
];

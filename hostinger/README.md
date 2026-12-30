# Version Hostinger (PHP + MySQL)

Même application que sur le Pi, mais l'API Express (`src/server.ts`) est réécrite en PHP
(`api/index.php`) et `data/db.json` est remplacé par une base MySQL Hostinger.
Elle tourne dans un sous-dossier caché de codingresearcher.com, protégé par un mot de passe
demandé une seule fois par navigateur, qui donne aussi le droit de modifier (cookie de 400 jours, prolongé à chaque visite).

## Construire
    ./scripts/build-hostinger.sh      # → dist/hostinger/

## Première mise en ligne
1. hPanel > Bases de données > Gestion : créer une base MySQL (nom, utilisateur, mot de passe).
2. Choisir un nom de dossier difficile à deviner, ex. `tmc-7f3k9q`. Ne le mettre ni dans
   sitemap.xml, ni dans robots.txt, ni en lien sur le site.
3. Gestionnaire de fichiers (ou FTP) : envoyer le **contenu** de `dist/hostinger/`
   (y compris `.htaccess`, fichier caché) dans `public_html/tmc-7f3k9q/`.
4. Sur le serveur, copier `config.example.php` en `tmc-config.php` **à côté de** `public_html/`
   (dans `domains/codingresearcher.com/`, hors du web et hors de Git) et le remplir : identifiants
   MySQL, `view_password` (mot de passe unique : accès et édition), `secret`
   (`openssl rand -hex 32`), clé TomTom, URL de l'inventaire (voir le `.env` du Pi).
   Les tables se créent seules à la première visite.
5. Reprendre les données du Pi (accès SSH Hostinger) : envoyer `data/db.json` dans le dossier, puis
       php import_db_json.php db.json && rm db.json
   et envoyer les fichiers de `assets/images/` du Pi dans `tmc-images/`, à côté de `public_html/`.
6. Ouvrir https://codingresearcher.com/tmc-7f3k9q/, saisir le mot de passe de lecture.

## Mises à jour
Le site est déployé automatiquement par Hostinger à chaque push de codingresearcher-website.

    ./scripts/publish-to-site.sh          # build + copie dans ../codingresearcher_site/tmc-29ae5f7f/
    cd ../codingresearcher_site && git add tmc-29ae5f7f && git commit -m "TMC : mise à jour" && git push

Les images envoyées sont enregistrées dans `tmc-images/`, à côté de `public_html/` (leur adresse reste
`assets/images/<nom>`). Ne rien enregistrer dans `public_html/` : chaque déploiement le recrée et efface
les fichiers absents de Git.

## À savoir
- Changer `view_password` déconnecte tous les écrans.
- L'inventaire (`inventaire_alerts_url`) doit être joignable depuis Internet : un NAS joignable
  uniquement sur le réseau local de la caserne ne le sera pas depuis Hostinger.
- `noindex` : en-tête `X-Robots-Tag` sur toutes les réponses + page de mot de passe.

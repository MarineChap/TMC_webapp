# Guide d'Optimisation pour Raspberry Pi 4 / Pi 3

Ce guide explique comment déployer et faire fonctionner cette application de manière optimale sur une Raspberry Pi 4 (ou Pi 3) avec Node.js 20+.

**Sur Pi 3** (moins de RAM, CPU plus lent) : privilégiez impérativement l'**Option A** de la
section 3 (build sur PC, transfert de `dist/`) — builder Vite/TypeScript directement sur une
Pi 3 est lent et consomme facilement toute la RAM disponible, même avec du swap.

## 0. Données de production (IMPORTANT — à lire en premier)

Les données runtime ne sont **pas** versionnées dans git :
- `data/db.json` — la base de données
- `data/logs.ndjson` — les journaux d'activité (voir §0.5 ; ancien nom : `data/logs.json`)
- `assets/images/` — les images uploadées depuis l'app

Seul `data/db.example.json` (une base vide) est dans le dépôt. Au premier démarrage,
le serveur crée `data/db.json` à partir de cette graine s'il n'existe pas — il **n'écrase
jamais** une base existante.

### Migration unique (à faire UNE fois sur la Pi)

Avant ce changement, `data/db.json` était suivi par git : un `git pull` écrasait la vraie
base. La première mise à jour qui contient ce changement nécessite ces étapes **sur la Pi**,
pour ne pas perdre la prod :

```bash
cd ~/TMC_webapp                     # dossier du dépôt sur la Pi
cp data/db.json   ~/db.PROD.json    # 1. SAUVEGARDE de la vraie base
cp data/logs.json ~/logs.PROD.json

git fetch origin
git reset --hard origin/main        # 2. aligne le code (db.json disparaît du suivi)

cp ~/db.PROD.json   data/db.json     # 3. RESTAURE la vraie base (désormais non suivie)
cp ~/logs.PROD.json data/logs.json
```

Après ça, `data/db.json` est ignoré par git : les `git pull` suivants n'y toucheront
**plus jamais**. (Remplacez `main` par votre branche si différente.)

### Mise à jour normale (après la migration)

```bash
cd ~/TMC_webapp
git pull
npm install --production            # seulement si les dépendances ont changé
npm run build                       # ou transférez dist/ buildé sur PC (voir §2)
pm2 restart tmc-app                 # ou: npm start
```

`data/` et `assets/images/` ne sont jamais touchés par ces commandes : la prod est en sécurité.

## 0.5 Robustesse disque / risque de corruption de la carte SD

Les cartes SD tolèrent mal les coupures de courant en pleine écriture et l'usure liée à un
grand nombre d'écritures répétées. L'application intègre plusieurs protections :

- **Écritures atomiques** : `data/db.json` et le fichier de logs ne sont jamais écrasés
  directement. Le serveur écrit dans un fichier temporaire (`*.tmp-<pid>-<ts>`) puis le
  renomme (`rename` est atomique sur un même système de fichiers). En cas de coupure de
  courant pendant l'écriture, l'ancien fichier reste intact — jamais de JSON tronqué.
- **Logs en append-only (`data/logs.ndjson`)** : chaque action (connexion, ajout, modif,
  suppression) est ajoutée en une seule ligne (`fs.appendFile`), sans relire ni réécrire tout
  l'historique. Avant ce changement, `data/logs.json` était un tableau JSON entièrement
  réécrit à chaque action : plus l'historique grossissait, plus chaque écriture coûtait cher.
  Le fichier est automatiquement tronqué aux 500 entrées les plus récentes dès qu'il dépasse
  1000 entrées, pour éviter une croissance illimitée.
  - Migration automatique et unique depuis l'ancien `data/logs.json` (tableau) vers
    `data/logs.ndjson` au premier démarrage après mise à jour. L'ancien fichier n'est pas
    supprimé automatiquement (sécurité) — vous pouvez le supprimer manuellement une fois la
    migration vérifiée (`cat data/logs.ndjson`).
- **Polling client réduit** : l'auto-reload de l'écran passe de 2s à 5s entre chaque requête
  `/api/last-modified`, ce qui réduit d'environ 60% les lectures disque côté serveur pour
  chaque écran connecté.
- **Journal systemd en RAM (`Storage=volatile`)** : `tmc-app.service` redirige stdout/stderr
  vers `syslog` (donc journald), et l'appli fait un `console.log`/`console.error` à chaque
  action (login, save/update/delete, cleanup...). Par défaut journald persiste ça sur la
  carte SD en continu, en plus des écritures dans `data/logs.ndjson` — un canal d'écriture
  totalement indépendant des optimisations ci-dessus. Le fichier
  `etc/systemd/journald.conf.d/tmc-volatile.conf` du dépôt force le journal en RAM
  (`tmpfs`, perdu au redémarrage, mais consultable en direct via `journalctl -u tmc-app -f`
  pendant que le service tourne) :
  ```bash
  sudo mkdir -p /etc/systemd/journald.conf.d
  sudo cp etc/systemd/journald.conf.d/tmc-volatile.conf /etc/systemd/journald.conf.d/
  sudo systemctl restart systemd-journald
  ```
  ⚠️ Ceci s'applique à **tout** le journal système (pas seulement tmc-app) : acceptable sur
  une Pi dédiée à cette appli, à évaluer si la Pi héberge d'autres services dont vous voulez
  garder les logs persistants après reboot.

Recommandations complémentaires côté matériel, surtout sur Pi 3 :
- Utilisez une carte SD de qualité (A1/A2, endurance élevée) plutôt qu'une carte d'entrée de
  gamme — l'usure par écriture est la première cause de corruption sur Pi.
- Si possible, démarrez depuis une clé USB/SSD plutôt que la carte SD (la Pi 3B+ le supporte
  nativement ; la Pi 3B nécessite une mise à jour du firmware de boot).
- Gardez un onduleur (UPS) ou au minimum coupez l'app proprement (`systemctl stop tmc-app`)
  avant de débrancher l'alimentation.

## 0.6 HTTPS (réseau local)

Le serveur écoute en HTTP sur `PORT` (8001 par défaut) comme avant. Si un certificat est
présent dans `certs/cert.pem` + `certs/key.pem`, il écoute **aussi** en HTTPS sur
`HTTPS_PORT` (8443 par défaut) — les deux tournent en parallèle, rien n'est cassé pour les
usages HTTP existants. Le certificat n'est jamais versionné (clé privée) : à générer une
fois, directement sur la Pi.

Ce site n'étant accessible que sur le réseau local (pas de nom de domaine public), on utilise
un certificat auto-signé plutôt que Let's Encrypt (qui nécessite un domaine + le port 80
ouvert sur Internet). Conséquence : chaque navigateur affichera un avertissement
"connexion non sécurisée" la première fois — c'est normal, il suffit d'accepter
("Avancé" → "Continuer vers le site").

```bash
cd ~/Documents/TMC_webapp
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -keyout certs/key.pem -out certs/cert.pem \
  -subj "/CN=raspberrypi.local" \
  -addext "subjectAltName=DNS:raspberrypi.local,IP:$(hostname -I | awk '{print $1}')"
sudo systemctl restart tmc-app
```

Accès : `https://raspberrypi.local:8443` (ou `https://<IP de la Pi>:8443`).

Le certificat est valide 10 ans ; à régénérer si l'IP de la Pi change (adresse en dur dans le
`subjectAltName`) — ou passez en DHCP réservation/IP fixe côté routeur pour éviter le souci.

### Port 443 (sans avoir à taper le port) — optionnel, Pi uniquement

Pour accéder simplement à `https://raspberrypi.local` sans `:8443`, il faut le vrai port HTTPS
par défaut (443). Les ports <1024 sont réservés à root sous Linux ; plutôt que de faire tourner
toute l'appli en root, on accorde uniquement au binaire `node` le droit de les utiliser :

```bash
sudo setcap "cap_net_bind_service=+ep" $(readlink -f $(which node))
```

⚠️ Cette capacité est attachée au **fichier binaire** `node` : si vous mettez à jour Node.js
(nouvelle version via NodeSource), il faudra la réappliquer sur le nouveau binaire.

Puis, dans `.env` sur la Pi (jamais versionné) :
```
HTTPS_PORT=443
```

```bash
sudo systemctl restart tmc-app
```

Sans cette étape, `HTTPS_PORT` reste à sa valeur par défaut (8443) — pas besoin de `setcap` ni
de droits particuliers.

## 1. Installation des prérequis (Node.js, npm, et Vite)

Sur une Raspberry Pi 4 (sous Raspberry Pi OS/Debian), il est recommandé d'installer une version récente de Node.js (v20+) via le dépôt NodeSource. La version par défaut d'apt est souvent trop ancienne. `npm` est installé automatiquement avec Node.js.

```bash
# 1. Mettre à jour le système
sudo apt update && sudo apt upgrade -y

# 2. Ajouter le dépôt NodeSource pour Node.js 20.x
curl -fsSL https://deb.nodesource.com/setup_20.x -o nodesource_setup.sh
sudo -E bash nodesource_setup.sh

# 3. Installer Node.js et npm
sudo apt install -y nodejs

# 4. Vérifier l'installation
node -v   # Doit afficher v20.x.x
npm -v    # Doit afficher la version de npm

# 5. Installer Vite
# Dans la plupart des cas, executer la commande `npm install` dans le repository 
# téléchargera Vite localement si c'est listé dans package.json.
# Pour le rendre disponible globalement (optionnel) :
sudo npm install -g vite
```

## 2. Accès au Réseau Local

L'application est maintenant configurée pour être accessible via l'adresse IP de votre Raspberry Pi.

- **Vite (Dev)** : Utilise `host: true` pour écouter sur `0.0.0.0`.
- **Backend (Express)** : Utilise `app.listen(PORT, '0.0.0.0')`.

Pour trouver l'IP de votre Pi, tapez `hostname -I` dans le terminal de la Pi.
L'URL sera alors `http://<VOTRE_IP>:5173` en mode dev ou `http://<VOTRE_IP>:8001` en mode production.

## 3. Stratégie de Build Efficient

Pour éviter de surcharger les ressources (CPU/RAM) de la Raspberry Pi lors du build, voici les deux approches recommandées :

### Option A : Build sur un PC plus puissant (Recommandé)
Le build (Vite + TypeScript) consomme beaucoup de RAM. Il est plus efficace de builder sur votre ordinateur principal et de ne transférer que les fichiers compilés.

1. Sur votre PC :
   ```bash
   npm run build          # Compile le frontend dans dist/client
   npm run build:server   # Compile le backend dans dist/server
   ```
2. Transférez **uniquement** `dist`, `package.json` et `package-lock.json` sur la Pi.
   ⚠️ Ne copiez **jamais** `data/` ni `assets/images/` sur une Pi déjà en service : ce sont
   les données de production (base, logs, images uploadées). Les écraser détruit la prod.
3. Sur la Pi :
   ```bash
   npm install --production
   npm start
   ```

### Option B : Build sur la Pi avec SWAP
Si vous devez builder directement sur la Pi, assurez-vous d'avoir assez de mémoire virtuelle (swap) pour éviter les plantages de Node.

1. Augmentez le swap (ex: 2Go) :
   ```bash
   sudo nano /etc/dphys-swapfile
   # Changez CONF_SWAPSIZE=100 en CONF_SWAPSIZE=2048
   sudo /etc/init.d/dphys-swapfile restart
   ```
2. Lancez le build :
   ```bash
   npm run build
   npm run build:server
   ```

## 4. Exécution en Production

En production, n'utilisez pas `npm run dev` ou `tsx`. Utilisez Node directement sur les fichiers compilés pour économiser de la RAM et du CPU.

- **Démarrage direct** : `npm start` (lance `node dist/server/server.js`)
- **Gestionnaire de services (systemd)** : Recommandé pour maintenir l'app active au redémarrage de la Raspberry Pi.
  Nous avons créé un fichier `tmc-app.service` à la racine de l'application.

  ```bash
  # 1. Copier le service dans le système
  sudo cp tmc-app.service /etc/systemd/system/

  # 2. Recharger systemd
  sudo systemctl daemon-reload

  # 3. Activer le service (démarrage automatique)
  sudo systemctl enable tmc-app

  # 4. Démarrer le service maintenant
  sudo systemctl start tmc-app

  # Pour voir le statut : sudo systemctl status tmc-app
  # Pour voir les logs : journalctl -u tmc-app -f
  ```

  Pensez aussi à installer le journal en RAM (§0.5) pour éviter que systemd n'écrive en
  continu sur la carte SD :
  ```bash
  sudo mkdir -p /etc/systemd/journald.conf.d
  sudo cp etc/systemd/journald.conf.d/tmc-volatile.conf /etc/systemd/journald.conf.d/
  sudo systemctl restart systemd-journald
  ```

## 5. Docker (Optionnel)
La Raspberry Pi 4 gère très bien Docker. Vous pouvez créer une image légère basée sur `node:20-alpine` pour isoler les dépendances et faciliter le déploiement.

---
*Note : Cette configuration a été adaptée pour une performance maximale sur architecture ARM64.*

import express, { Request, Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs/promises';
import { existsSync, readFileSync } from 'fs';
import https from 'https';
import { networkInterfaces } from 'os';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Robust root detection regardless of execution context (src/ vs dist/server/)
const PROJECT_ROOT = path.resolve(__dirname, __dirname.includes(path.join('dist', 'server')) ? '../..' : '..');

dotenv.config();

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 8001;
const HTTPS_PORT = process.env.HTTPS_PORT ? parseInt(process.env.HTTPS_PORT, 10) : 8443;
// Certificat auto-signé généré localement (voir PI_GUIDE.md) — jamais versionné (.gitignore).
// Absent en dev : le serveur tourne alors en HTTP seul, sans erreur.
const CERT_FILE = path.join(PROJECT_ROOT, 'certs/cert.pem');
const KEY_FILE = path.join(PROJECT_ROOT, 'certs/key.pem');
const DB_FILE = path.join(PROJECT_ROOT, 'data/db.json');
const DB_SEED_FILE = path.join(PROJECT_ROOT, 'data/db.example.json');
// Les logs sont stockés en JSON Lines (un objet par ligne) et non plus en tableau
// JSON classique : ça permet d'ajouter une entrée avec un simple append disque
// (pas de relecture + réécriture complète du fichier à chaque action), ce qui
// réduit fortement l'usure/risque de corruption de la carte SD sur Raspberry Pi.
const LOG_FILE_LEGACY = path.join(PROJECT_ROOT, 'data/logs.json'); // ancien format (tableau), lu une seule fois pour migration
const LOG_FILE = path.join(PROJECT_ROOT, 'data/logs.ndjson');
const MAX_LOG_ENTRIES = 1000; // au-delà, on tronque aux MAX_LOG_ENTRIES/2 plus récentes
const LOG_ROTATE_CHECK_EVERY = 200; // ne vérifie la taille que tous les N appends, pas à chaque écriture
const UPLOAD_DIR = path.join(PROJECT_ROOT, 'assets/images');

const EMPTY_DB = { chiefMessages: [], amicalistMessages: [], recruits: [], events: [], flashNews: [], sdmisNews: [] };

const TOMTOM_API_KEY = process.env.TOMTOM_API_KEY;

// Authentification par mot de passe unique (pas de comptes individuels).
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
if (!ADMIN_PASSWORD) {
    console.warn("ADMIN_PASSWORD non défini : l'édition sera impossible. Ajoutez-le dans le fichier .env");
}
// Jeton de session déterministe dérivé du mot de passe : il survit aux redémarrages
// et n'expose pas le mot de passe en clair côté client (localStorage).
const SESSION_TOKEN = ADMIN_PASSWORD
    ? crypto.createHash('sha256').update(`tmc:${ADMIN_PASSWORD}`).digest('hex')
    : '';

// Middleware
app.use(cors());
app.use(express.json());

// Ensure directories exist
fs.mkdir(UPLOAD_DIR, { recursive: true }).catch(console.error);

// Seed an empty database on a fresh install (db.json is never versioned, so a
// brand-new deployment starts without it). This NEVER overwrites an existing
// production database.
async function seedDbIfMissing() {
    await fs.mkdir(path.dirname(DB_FILE), { recursive: true });
    try {
        await fs.access(DB_FILE);
    } catch {
        let seed = JSON.stringify(EMPTY_DB, null, 2);
        try { seed = await fs.readFile(DB_SEED_FILE, 'utf-8'); } catch { /* use EMPTY_DB */ }
        await fs.writeFile(DB_FILE, seed, 'utf-8');
        console.log('Created data/db.json from seed (fresh install).');
    }
}
seedDbIfMissing().catch(console.error);

// Static file serving
app.use('/assets', express.static(path.join(PROJECT_ROOT, 'assets')));
app.use('/css', express.static(path.join(PROJECT_ROOT, 'css')));
app.use('/js', express.static(path.join(PROJECT_ROOT, 'js')));
app.use('/data', express.static(path.join(PROJECT_ROOT, 'data')));

// Upload configuration
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, UPLOAD_DIR);
    },
    filename: (req, file, cb) => {
        cb(null, file.originalname);
    }
});
const upload = multer({ storage });

// Synchronous-like file lock mechanism (simple for Node)
let isWriting = false;

// Écriture atomique : on écrit dans un fichier temporaire puis on renomme (rename
// est atomique sur le même système de fichiers). Ça évite qu'une coupure de
// courant en pleine écriture ne laisse un JSON tronqué/corrompu sur la carte SD.
async function atomicWriteFile(filePath: string, data: string) {
    const tmpFile = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    await fs.writeFile(tmpFile, data, 'utf-8');
    await fs.rename(tmpFile, filePath);
}

async function loadDb() {
    try {
        const data = await fs.readFile(DB_FILE, 'utf-8');
        return JSON.parse(data);
    } catch (e: any) {
        if (e.code === 'ENOENT') {
            return { ...EMPTY_DB };
        }
        throw e;
    }
}

async function saveDb(data: any) {
    while (isWriting) {
        await new Promise(r => setTimeout(r, 50));
    }
    isWriting = true;
    try {
        await atomicWriteFile(DB_FILE, JSON.stringify(data, null, 2));
    } finally {
        isWriting = false;
    }
}

// Migre l'ancien format (tableau JSON unique) vers le NDJSON append-only, une
// seule fois. N'écrase jamais logs.ndjson s'il existe déjà.
async function migrateLegacyLogsIfNeeded() {
    try {
        await fs.access(LOG_FILE);
        return; // le nouveau fichier existe déjà, rien à faire
    } catch { /* pas encore migré */ }

    try {
        const raw = await fs.readFile(LOG_FILE_LEGACY, 'utf-8');
        const logs = JSON.parse(raw);
        if (Array.isArray(logs) && logs.length > 0) {
            const lines = logs.map((l: any) => JSON.stringify(l)).join('\n') + '\n';
            await atomicWriteFile(LOG_FILE, lines);
            console.log(`Migrated ${logs.length} log entries from logs.json to logs.ndjson`);
        }
    } catch (e: any) {
        if (e.code !== 'ENOENT') console.error('Legacy log migration failed:', e);
    }
}
migrateLegacyLogsIfNeeded().catch(console.error);

let logWriteCounter = 0;

async function readAllLogs(): Promise<any[]> {
    try {
        const raw = await fs.readFile(LOG_FILE, 'utf-8');
        return raw.split('\n').filter(Boolean).map(line => JSON.parse(line));
    } catch (e: any) {
        if (e.code === 'ENOENT') return [];
        throw e;
    }
}

// Tronque le fichier de logs s'il dépasse MAX_LOG_ENTRIES, pour éviter une
// croissance illimitée (et donc des écritures de plus en plus lourdes) au fil
// du temps. Ne s'exécute que périodiquement, pas à chaque log.
async function rotateLogsIfNeeded() {
    const logs = await readAllLogs();
    if (logs.length <= MAX_LOG_ENTRIES) return;
    const trimmed = logs.slice(-Math.floor(MAX_LOG_ENTRIES / 2));
    const lines = trimmed.map(l => JSON.stringify(l)).join('\n') + '\n';
    await atomicWriteFile(LOG_FILE, lines);
    console.log(`Rotated logs.ndjson: kept last ${trimmed.length} of ${logs.length} entries`);
}

async function addLog(action: string, metadata: any = {}) {
    try {
        const newLog = {
            timestamp: new Date().toISOString(),
            action,
            ...metadata
        };

        // Append pur : pas de lecture ni de réécriture du fichier existant, coût
        // constant quel que soit l'historique déjà accumulé.
        await fs.appendFile(LOG_FILE, JSON.stringify(newLog) + '\n', 'utf-8');
        console.log(`Log added: ${action}`);

        logWriteCounter++;
        if (logWriteCounter >= LOG_ROTATE_CHECK_EVERY) {
            logWriteCounter = 0;
            rotateLogsIfNeeded().catch(e => console.error('Log rotation failed:', e));
        }
    } catch (e) {
        console.error("Failed to add log:", e);
    }
}

// Background Task: Cleanup expired flashNews and old events
setInterval(async () => {
    try {
        const dbData = await loadDb();
        const now = new Date();
        let changed = false;

        // Cleanup flashNews
        if (dbData.flashNews) {
            const originalCount = dbData.flashNews.length;
            dbData.flashNews = dbData.flashNews.filter((item: any) => {
                if (item.endTime) {
                    const endTime = new Date(item.endTime);
                    return endTime.getTime() > now.getTime();
                }
                return true;
            });

            if (dbData.flashNews.length !== originalCount) {
                changed = true;
                console.log('Cleaned up expired flash news');
            }
        }

        // Cleanup events (remove if older than 1 day)
        if (dbData.events) {
            const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            const originalCount = dbData.events.length;
            dbData.events = dbData.events.filter((event: any) => {
                const eventDate = new Date(event.date);
                return eventDate >= oneDayAgo;
            });

            if (dbData.events.length !== originalCount) {
                changed = true;
                console.log('Cleaned up old events');
            }
        }

        if (changed) {
            await saveDb(dbData);
        }
    } catch (e) {
        console.error("Cleanup error:", e);
    }
}, 3000000);

// --- Helper: validation du jeton de session ---
function isValidToken(req: Request): boolean {
    if (!SESSION_TOKEN) return false;
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
    const token = authHeader.split(" ")[1];
    // Comparaison à temps constant pour éviter les attaques temporelles.
    const a = Buffer.from(token);
    const b = Buffer.from(SESSION_TOKEN);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// --- Middleware: Auth ---
function authenticate(req: Request, res: Response, next: Function) {
    if (!isValidToken(req)) {
        return res.status(401).json({ detail: "Mot de passe requis ou session expirée" });
    }
    next();
}

// --- API Endpoints ---

app.post('/api/auth/login', (req: Request, res: Response) => {
    if (!SESSION_TOKEN) {
        return res.status(500).json({ detail: "ADMIN_PASSWORD non configuré sur le serveur" });
    }

    const { password } = req.body;
    if (typeof password !== 'string' || password !== ADMIN_PASSWORD) {
        return res.status(401).json({ detail: "Mot de passe incorrect" });
    }

    res.json({ access_token: SESSION_TOKEN });
    addLog('login');
});

app.get('/api/auth/session', (req: Request, res: Response) => {
    if (!isValidToken(req)) {
        return res.status(401).json({ detail: "Session invalide" });
    }
    res.json({ ok: true });
});

app.get('/api/last-modified', async (req, res) => {
    try {
        const stats = await fs.stat(DB_FILE);
        res.json({ last_modified: stats.mtimeMs / 1000 });
    } catch (e) {
        res.status(404).json({ detail: "DB not found" });
    }
});

app.post('/api/save', authenticate, async (req, res) => {
    try {
        const { category, item } = req.body;
        const dbData = await loadDb();

        if (!dbData[category]) {
            return res.status(400).json({ detail: "Invalid category" });
        }

        if (category === 'flashNews') {
            dbData[category] = [];
        }

        dbData[category].push(item);

        if (category === 'events') {
            dbData.events.sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime());
        }

        await saveDb(dbData);

        if (['chiefMessages', 'amicalistMessages', 'sdmisNews'].includes(category)) {
            addLog('message_created', { category, text: item.text?.substring(0, 50) });
        } else {
            addLog('item_added', { category, name: item.name || item.title });
        }

        res.json({ status: "success" });
    } catch (e: any) {
        res.status(500).json({ detail: e.message || String(e) });
    }
});

app.post('/api/update', authenticate, async (req, res) => {
    try {
        const { category, originalIndex, updatedItem } = req.body;
        console.log(`[update] category=${category} index=${originalIndex} updatedItem keys=${Object.keys(updatedItem || {}).join(',')}`);
        const dbData = await loadDb();

        if (!dbData[category]) {
            return res.status(400).json({ detail: "Invalid category" });
        }

        if (typeof originalIndex !== 'number' || isNaN(originalIndex) || originalIndex < 0 || originalIndex >= dbData[category].length) {
            console.error(`[update] bad index: ${originalIndex} (category length: ${dbData[category].length})`);
            return res.status(404).json({ detail: "Item not found" });
        }

        dbData[category][originalIndex] = updatedItem;

        if (category === 'events') {
            dbData.events.sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime());
        }

        await saveDb(dbData);
        addLog('item_updated', { category, name: updatedItem.name || updatedItem.title || updatedItem.text?.substring(0, 50) });

        res.json({ status: "success" });
    } catch (e: any) {
        res.status(500).json({ detail: e.message || String(e) });
    }
});

app.post('/api/delete', authenticate, async (req, res) => {
    try {
        const { category, item } = req.body;
        const dbData = await loadDb();

        if (!dbData[category]) {
            return res.status(404).json({ detail: "Category not found" });
        }

        // Simple deep equality check to find the item
        const itemIndex = dbData[category].findIndex((dbItem: any) => JSON.stringify(dbItem) === JSON.stringify(item));

        if (itemIndex === -1) {
            return res.status(404).json({ detail: "Item not found" });
        }

        dbData[category].splice(itemIndex, 1);

        const images = item.images || (item.image ? [item.image] : []);
        if (images.length > 0) {
            for (const imgPath of images) {
                const normPath = path.join(PROJECT_ROOT, imgPath);
                try {
                    await fs.unlink(normPath);
                } catch (e) {
                    // Ignore if file doesn't exist
                }
            }
        }

        await saveDb(dbData);

        if (['chiefMessages', 'amicalistMessages', 'sdmisNews'].includes(category)) {
            addLog('message_deleted', { category, text: item.text?.substring(0, 50) });
        } else {
            addLog('item_deleted', { category, name: item.name || item.title });
        }

        res.json({ status: "success" });
    } catch (e: any) {
        res.status(500).json({ detail: e.message || String(e) });
    }
});

app.post('/api/upload', authenticate, upload.array('files', 10), (req, res) => {
    if (!req.files || (req.files as Express.Multer.File[]).length === 0) {
        return res.status(400).json({ detail: "No files uploaded" });
    }
    const files = req.files as Express.Multer.File[];
    const paths = files.map(file => `assets/images/${file.originalname}`);
    res.json({ paths });
});

app.get('/api/logs', async (req: Request, res: Response) => {
    if (!isValidToken(req)) {
        return res.status(401).json({ detail: "Accès refusé" });
    }
    try {
        res.json(await readAllLogs());
    } catch (e: any) {
        res.status(500).json({ detail: e.message || String(e) });
    }
});

app.get('/api/sdmis-rss', async (req, res) => {
    try {
        const response = await fetch('https://www.sdmis.fr/feed/');
        if (!response.ok) throw new Error('Failed to fetch SDMIS feed');
        const data = await response.text();
        res.set('Content-Type', 'text/xml');
        res.send(data);
    } catch (e: any) {
        res.status(500).json({ detail: e.message || String(e) });
    }
});

app.get('/api/weather-alerts', async (req, res) => {
    try {
        // Use open-meteo hourly forecast to derive severe weather alerts
        // If weather code is severe (thunderstorm, blizzard, heavy snow, heavy rain), emit alert
        const lat = 45.641;
        const lon = 4.722;
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=weathercode&forecast_days=1&timezone=auto`;
        const response = await fetch(url);
        if (!response.ok) throw new Error('open-meteo failed');
        const data = await response.json();

        const codes: number[] = data.hourly?.weathercode || [];
        const now = new Date();
        const currentHour = now.getHours();

        // Look at current + next 6 hours
        const upcomingCodes = codes.slice(currentHour, currentHour + 6);

        const alerts: { level: string; label: string }[] = [];

        const findFirstHour = (condition: (c: number) => boolean) => {
            const index = upcomingCodes.findIndex(condition);
            if (index === -1) return null;
            return index === 0 ? 'maintenant' : `dans ${index}h`;
        };

        const tStormTime = findFirstHour((c: number) => c >= 95);
        const rainTime = findFirstHour((c: number) => (c >= 65 && c <= 67) || (c >= 80 && c <= 82));
        const snowTime = findFirstHour((c: number) => c >= 71 && c <= 77);
        const fogTime = findFirstHour((c: number) => c >= 45 && c <= 48);

        if (tStormTime) alerts.push({ level: 'orange', label: `Orages (${tStormTime})` });
        else if (rainTime) alerts.push({ level: 'yellow', label: `Pluies (${rainTime})` });
        if (snowTime) alerts.push({ level: 'orange', label: `Neige / Verglas (${snowTime})` });
        if (fogTime) alerts.push({ level: 'yellow', label: `Brouillard (${fogTime})` });

        res.json({ alerts });
    } catch (e: any) {
        console.error('Weather Alerts Error:', e.message);
        res.status(500).json({ detail: e.message || String(e) });
    }
});


app.get('/api/test', (req, res) => {
    res.json({ message: "API is working" });
});

app.get('/api/traffic-incidents', async (req, res) => {
    try {
        if (!process.env.TOMTOM_API_KEY) {
            throw new Error('TomTom API Key missing');
        }

        const bbox = '4.581,45.491,5.013,45.797';

        // 1. Demande des champs valides en v5 (from, to, roadNumbers)
        const fields = '{incidents{type,properties{iconCategory,events{description},from,to,roadNumbers},geometry{type,coordinates}}}';

        const params = new URLSearchParams({
            key: process.env.TOMTOM_API_KEY as string,
            bbox: bbox,
            fields: fields,
            language: 'fr-FR'
        });

        const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?${params.toString()}`;

        const response = await fetch(url);

        if (!response.ok) {
            const errBody = await response.text();
            return res.status(response.status).json({ error: errBody });
        }

        const data = await response.json();
        res.json(data);
    } catch (e: any) {
        res.status(500).json({ detail: e.message });
    }
});

app.get('/api/inventory-alerts', async (req, res) => {
    try {
        if (!process.env.INVENTAIRE_ALERTS_URL) {
            return res.json([]);
        }
 
        // On bypass les erreurs SSL éventuelles si le certificat est autosigné (nas)
        process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
 
        let cookieHeader = '';
 
        // Si une URL d'authentification est fournie, on va d'abord chercher le cookie
        if (process.env.INVENTAIRE_AUTH_URL) {
            const authResponse = await fetch(process.env.INVENTAIRE_AUTH_URL, {
                redirect: 'manual' // Ne pas suivre la redirection pour capturer le Set-Cookie
            });
            const setCookie = authResponse.headers.get('set-cookie');
            if (setCookie) {
                // Extraire la première partie du cookie (avant le premier point-virgule)
                cookieHeader = setCookie.split(';')[0];
            }
        }
 
        // Récupération des alertes avec le cookie si obtenu
        //
        // IMPORTANT : INVENTAIRE_ALERTS_URL doit pointer vers l'API PHP
        // (ex: https://<votre-domaine>/api/alerts.php?action=list)
        // et NON vers data/alerts.json directement. Le .htaccess racine du NAS
        // bloque tout accès direct au dossier data/ sans aucune exception
        // possible (RewriteRule ^data/ - [F,L]) — ce dossier contient aussi
        // users.json, donc ce blocage est volontaire et ne doit pas être
        // contourné. alerts.php?action=list est prévu pour l'accès public
        // en lecture (pas d'authentification requise sur cette action).
        //
        // Par ailleurs, le .htaccess du dossier api/ bloque les GET
        // "?action=..." dépourvus d'en-tête Referer (heuristique anti-scan).
        // fetch() de Node (undici) n'envoie jamais de Referer par défaut
        // contrairement à un navigateur, il faut donc le fournir explicitement.
        const fetchOptions: any = {
            headers: { 'Referer': process.env.INVENTAIRE_ALERTS_URL }
        };
        if (cookieHeader) {
            fetchOptions.headers['Cookie'] = cookieHeader;
        }
 
        const response = await fetch(process.env.INVENTAIRE_ALERTS_URL, fetchOptions);
 
        if (!response.ok) {
            console.error('Inventory API returned status', response.status);
            return res.status(response.status).json({ error: 'Failed to fetch inventory' });
        }
 
        const data = await response.json();
        res.json(data);
    } catch (e: any) {
        console.error('Inventory Fetch Error:', e.message);
        res.status(500).json({ detail: e.message });
    }
});


app.get('/api/ip', (req, res) => {
    const nets = networkInterfaces();
    let ipAddr = 'localhost';
    for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
            if (net.family === 'IPv4' && !net.internal) {
                ipAddr = net.address;
                break;
            }
        }
    }
    // Reflète le protocole/port réellement utilisés par CETTE requête (HTTP ou
    // HTTPS, selon le listener qui l'a reçue) plutôt que de supposer HTTP.
    // req.socket.localPort donne le port du listener qui a accepté la connexion.
    const protocol = req.secure ? 'https' : 'http';
    const port = req.socket.localPort;
    res.json({ ip: ipAddr, protocol, port });
});

// 1. Servez d'abord les fichiers statiques du build de Vite
app.use(express.static(path.join(PROJECT_ROOT, 'dist/client')));

// 2. Les routes API (déjà présentes dans votre code)

// 3. Le fallback pour Single Page Application (React/Vue/etc.)
app.use((req, res) => {
    // On cherche l'index.html à l'intérieur du dossier dist/client
    res.sendFile(path.join(PROJECT_ROOT, 'dist/client/index.html'));
});
app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on port ${PORT}`);
});

if (existsSync(CERT_FILE) && existsSync(KEY_FILE)) {
    const httpsOptions = { key: readFileSync(KEY_FILE), cert: readFileSync(CERT_FILE) };
    https.createServer(httpsOptions, app).listen(HTTPS_PORT, '0.0.0.0', () => {
        console.log(`Server listening (HTTPS) on port ${HTTPS_PORT}`);
    });
}

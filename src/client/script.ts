import { SdmisNewsCarousel } from './sdmisCarousel';

let currentUser: any = null;
let isUserValidated = false;
let currentEditItem: { category: string; original: any; index: number } | null = null;
let keptImages: Record<string, string[]> = {};
let trafficMapInstance: any = null;
let trafficMarkersLayer: any = null;
let trafficIncidentControl: any = null;
let trafficIncidents: any[] = [];
let currentInventoryAlerts: any[] = [];

// State for the drag-and-drop slide designer (see initLayoutDesigner and friends below).
const LAYOUT_CATEGORIES = new Set(['chiefMessages', 'amicalistMessages', 'sdmisNews']);
let layoutBoxes: { text: LayoutBox | null; images: LayoutBox[] } = { text: null, images: [] };
let layoutExtraTexts: TextZone[] = [];
let layoutImageBlobUrls: string[] = [];
let layoutUserModified = false;
let currentFormCategory = '';
let currentFormContainer: HTMLElement | null = null;

// Percentages (0-100) of the slide's width/height — same coordinate space the
// drag-and-drop layout canvas uses, so a saved box maps 1:1 onto the real slide.
interface LayoutBox {
    x: number;
    y: number;
    w: number;
    h: number;
}

interface TextZone extends LayoutBox {
    content: string;
}

interface SlideLayout {
    text?: LayoutBox;
    images?: LayoutBox[];
    extraTexts?: TextZone[];
}

interface CarouselItem {
    text?: string;
    description?: string;
    author?: string;
    title?: string;
    image?: string;
    images?: string[];
    name?: string;
    displayAuthor?: boolean;
    layout?: SlideLayout;
}

interface EventItem {
    date: string;
    title: string;
    description: string;
    image?: string;
}

interface FlashNewsItem {
    text: string;
    startTime: string;
    endTime: string;
}

interface DbData {
    chiefMessages: CarouselItem[];
    amicalistMessages: CarouselItem[];
    recruits: CarouselItem[];
    events: EventItem[];
    flashNews: FlashNewsItem[];
    sdmisNews: CarouselItem[];
}

document.addEventListener('DOMContentLoaded', () => {
    loadData();
    initAuth();
    initEditModal();
    startAutoReload();
    displayServerIP();
    fetchWeather();
    fetchWeatherAlerts();
    fetchTrafficIncidents();
    checkInitialLogsRoute();

    // Periodic Refresh for Weather and Traffic (every 5 minutes)
    setInterval(() => {
        fetchWeather();
        fetchWeatherAlerts();
        fetchTrafficIncidents();
    }, 300000);

    // Vérification des alertes d'inventaire toutes les minutes
    setInterval(async () => {
        try {
            const invResp = await fetch(`api/inventory-alerts?t=${new Date().getTime()}`);
            if (invResp.ok) {
                const newAlerts = await invResp.json();
                // Si les alertes ont changé, on recharge tout l'affichage
                if (JSON.stringify(newAlerts) !== JSON.stringify(currentInventoryAlerts)) {
                    console.log('Inventory alerts changed, reloading display...');
                    currentInventoryAlerts = newAlerts; // BUGFIX : sans cette ligne, la référence
                                                          // restait figée sur [] et une résolution
                                                          // totale des alertes n'était jamais détectée
                    loadData();
                }
            }
        } catch (error) {
            // Ignorer les erreurs silencieusement
        }
    }, 60000);

    const sdmisCarousel = new SdmisNewsCarousel('sdmis-carousel');
    sdmisCarousel.init();

    // Parse initial emojis (like the logo)
    if ((window as any).twemoji) (window as any).twemoji.parse(document.body);
});

async function checkInitialLogsRoute() {
    if (window.location.pathname.replace(/\/$/, '').endsWith('/logs')) {
        // Wait for session init
        setTimeout(() => {
            if (currentUser && isUserValidated) {
                const logsBtn = document.getElementById('logs-btn');
                if (logsBtn) logsBtn.click();
            }
        }, 1000);
    }
}

let currentFlashNews: FlashNewsItem[] = [];

async function displayServerIP() {
    try {
        const response = await fetch('api/ip');
        if (response.ok) {
            const data = await response.json();
            const footerText = document.getElementById('footer-text');
            if (footerText) {
                const isDefaultPort = (data.protocol === 'https' && data.port === 443) ||
                                       (data.protocol === 'http' && data.port === 80);
                const portSuffix = isDefaultPort ? '' : `:${data.port}`;
                footerText.innerHTML += ` | Connectez-vous : <strong>${data.protocol}://${data.ip}${portSuffix}</strong>`;
            }
        }
    } catch (error) {
        console.error('Could not fetch server IP:', error);
    }
}

async function loadData() {
    try {
        const response = await fetch(`data/db.json?t=${new Date().getTime()}`);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data: DbData = await response.json();

        let inventoryAlerts: any[] = [];
        try {
            const invResp = await fetch(`api/inventory-alerts?t=${new Date().getTime()}`);
            if (invResp.ok) {
                inventoryAlerts = await invResp.json();
            }
        } catch (e) {
            console.error('Failed to fetch inventory alerts:', e);
        }
        // Garde la référence globale synchronisée avec ce qui est réellement rendu,
        // pour que la comparaison du polling (setInterval) ne compare jamais contre
        // une valeur figée.
        currentInventoryAlerts = inventoryAlerts;

        renderMainCarousel(data, inventoryAlerts);
        fetchWeather();
        fetchWeatherAlerts();
        renderEvents(data.events);

        currentFlashNews = data.flashNews || [];
        renderFlashNews(currentFlashNews);

        // Initialize carousel logic after rendering
        initCarousel('main-carousel');

        if ((window as any).twemoji) (window as any).twemoji.parse(document.body);
    } catch (error) {
        console.error('Could not load data:', error);
    }
}

let lastModifiedTime = 0;

function startAutoReload() {
    console.log('Starting auto-reload polling...');
    setInterval(async () => {
        try {
            const response = await fetch(`api/last-modified?t=${new Date().getTime()}`);
            if (response.ok) {
                const data = await response.json();
                console.log(`Server mtime: ${data.last_modified}, Client mtime: ${lastModifiedTime}`);

                if (lastModifiedTime === 0) {
                    lastModifiedTime = data.last_modified;
                } else if (data.last_modified !== lastModifiedTime) {
                    console.log('Data changed, reloading...');
                    lastModifiedTime = data.last_modified;
                    loadData();
                }
            }
        } catch (error) {
            console.error('Error checking for updates:', error);
        }
    }, 30000); // Check every 30 seconds (limite les lectures disque côté serveur, important sur carte SD)
}

// Picks an emoji for a bag/location name based on keywords, so cards are
// visually distinguishable at a glance instead of repeating the same icon.
function getBagIcon(bagName: string): string {
    const n = bagName.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (/vehicule entier/.test(n)) return '🚒';
    if (/o2|oxygen|aerosol|respir/.test(n)) return '🫁';
    if (/trauma|attelle|immobilisation/.test(n)) return '🩹';
    if (/accouchement|naissance|bebe/.test(n)) return '👶';
    if (/reanimation|rea\b|insufflateur|rcp/.test(n)) return '🫀';
    if (/asup|anapen|allerg|anaphylact/.test(n)) return '💉';
    if (/vert|dsa|defibrillat|electrode/.test(n)) return '⚡';
    return '🎒';
}

// alert.date looks like "YYYY-MM-DD HH:MM:SS" — reformat to French DD/MM/YYYY.
function formatAlertDate(dateStr: string): string {
    const [datePart] = dateStr.split(' ');
    const [y, m, d] = datePart.split('-');
    return `${d}/${m}/${y}`;
}

// Most recent alert.date across a vehicle's alerts, used as a proxy for
// "date of the last inventory check" (the API doesn't expose that directly).
function getLatestAlertDate(alerts: any[]): string | null {
    const dates: string[] = alerts.map(a => a.date).filter(Boolean);
    if (dates.length === 0) return null;
    const latest = dates.reduce((max, d) => (d > max ? d : max));
    return formatAlertDate(latest);
}

function renderMainCarousel(data: DbData, inventoryAlerts: any[] = []) {
    const container = document.getElementById('main-carousel');
    if (!container) return;

    // Clear existing slides except indicators
    const existingSlides = container.querySelectorAll('.carousel-slide');
    existingSlides.forEach(slide => slide.remove());

    const indicators = container.querySelector('.carousel-indicators');

    // Reset traffic map instance because the DOM element is about to be replaced
    trafficMapInstance = null;
    trafficMarkersLayer = null;
    trafficIncidentControl = null;

    const slides: { title: string, content: string, type?: string, category?: string, durationMs?: number }[] = [];
	
	// NOUVEAU : Séparer les alertes classiques des alertes de désinfection
    const hardwareAlerts: any[] = [];
    const desinfectionAlerts: any[] = [];
    if (inventoryAlerts && inventoryAlerts.length > 0) {
        inventoryAlerts.forEach(alert => {
            if (alert.alert_type === 'Desinfection' || alert.alert_type === 'Désinfection') {
                desinfectionAlerts.push(alert);
            } else {
                hardwareAlerts.push(alert);
            }
        });
    }
    // NOUVEAU : Afficher les désinfections COMME des messages encadrement
    desinfectionAlerts.forEach(alert => {
        slides.push({
            title: "Rappel Protocole désinfection du VSAV", // Ou "Messages Encadrement" si tu préfères
            content: renderStandardSlide({
                title: alert.item_name, // Ex: "Protocole Désinfection du VSAV"
                text: alert.item_name + "<br>" + alert.comment,    // Ex: "Equipe 2 — A prévoir à partir du 11/09/2026"
            }),
            type: 'message', 
            category: 'desinfection' // Catégorie interne
        });
    });
    // Add Inventory Alerts — one slide per vehicle, items sub-grouped by bag/location
    if (inventoryAlerts && inventoryAlerts.length > 0) {
        const MAX_BAGS_PER_SLIDE = 9; // 3x3 grid
        const BASE_ALERT_DURATION = 5000;

        const byVehicle = new Map<string, any[]>();
        inventoryAlerts.forEach(alert => {
            const vehicle = alert.vehicle_id || 'Inconnu';
            if (!byVehicle.has(vehicle)) byVehicle.set(vehicle, []);
            byVehicle.get(vehicle)!.push(alert);
        });

        byVehicle.forEach((vehicleAlerts, vehicleName) => {
            const latestDate = getLatestAlertDate(vehicleAlerts);

            // Sub-group by bag/location, preserving first-seen order
            const byBag = new Map<string, any[]>();
            vehicleAlerts.forEach(alert => {
                const bag = alert.location_name || 'Autre';
                if (!byBag.has(bag)) byBag.set(bag, []);
                byBag.get(bag)!.push(alert);
            });

            // Chunk bag groups into slides of up to 9 bags each (3x3 grid)
            const pages: [string, any[]][][] = [];
            let currentPage: [string, any[]][] = [];
            byBag.forEach((items, bag) => {
                if (currentPage.length >= MAX_BAGS_PER_SLIDE) {
                    pages.push(currentPage);
                    currentPage = [];
                }
                currentPage.push([bag, items]);
            });
            if (currentPage.length > 0) pages.push(currentPage);

            pages.forEach((page, pageIndex) => {
                const itemCount = page.reduce((sum, [, items]) => sum + items.length, 0);
                const pageSuffix = pages.length > 1 ? ` (${pageIndex + 1}/${pages.length})` : '';
                const totalCount = vehicleAlerts.length;

                const bagsHtml = page.map(([bag, items]) => `
                    <div class="inventory-alert-bag-card">
                        <h4 class="inventory-alert-bag-name"><span class="inventory-alert-bag-icon">${getBagIcon(bag)}</span>${bag}</h4>
                        ${items.map(alert => `
                            <div class="inventory-alert-item">
                                <div class="inventory-alert-item-row">
                                    <span class="inventory-alert-item-name">⚠️ ${alert.item_name || ''}</span>
                                    <span class="inventory-alert-item-problem">${alert.alert_type || ''}</span>
                                </div>
                                ${alert.comment ? `<div class="inventory-alert-item-comment">💬 ${alert.comment}</div>` : ''}
                            </div>
                        `).join('')}
                    </div>
                `).join('');

                slides.push({
                    title: "Alerte Matériel",
                    content: `
                        <div class="carousel-slide-content inventory-alert-slide">
                            <div class="inventory-alert-vehicle-header">
                                <span class="inventory-alert-vehicle-name">🚨 ${vehicleName}${pageSuffix}</span>
                                <span class="inventory-alert-count-badge">${totalCount} anomalie${totalCount > 1 ? 's' : ''}</span>
                            </div>
                            ${latestDate ? `<div class="inventory-alert-date">Dernier inventaire : ${latestDate}</div>` : ''}
                            <div class="inventory-alert-bags">
                                ${bagsHtml}
                            </div>
                        </div>
                    `,
                    type: 'inventory-alert',
                    category: 'alerteInventaire',
                    durationMs: BASE_ALERT_DURATION + itemCount * 1200
                });
            });
        });
    }

    // Add Chief Messages
    data.chiefMessages.forEach(msg => {
        const hasImage = !!(msg.image || (msg.images && msg.images.length > 0));
        slides.push({
            title: "Messages Encadrement",
            content: renderStandardSlide(msg),
            type: hasImage ? 'message-image' : 'message',
            category: 'chief'
        });
    });

    // Add Amicalist Messages
    data.amicalistMessages.forEach(msg => {
        const hasImage = !!(msg.image || (msg.images && msg.images.length > 0));
        slides.push({
            title: "Messages Amicale",
            content: renderStandardSlide(msg),
            type: hasImage ? 'message-image' : 'message',
            category: 'amicale'
        });
    });

    // Add SDMIS News
    if (data.sdmisNews) {
        data.sdmisNews.forEach(msg => {
            const hasImage = !!(msg.image || (msg.images && msg.images.length > 0));
            slides.push({
                title: "Nouvelles du SDMIS",
                content: renderStandardSlide(msg),
                type: hasImage ? 'message-image' : 'message',
                category: 'sdmis'
            });
        });
    }

    const isMobile = window.innerWidth <= 768;
    const recruitChunkSize = isMobile ? 1 : 3;
    // Add Recruits (chunks of 3)
    const recruitChunks: CarouselItem[][] = [];
    for (let i = 0; i < data.recruits.length; i += recruitChunkSize) {
        recruitChunks.push(data.recruits.slice(i, i + recruitChunkSize));
    }

    recruitChunks.forEach(chunk => {
        slides.push({
            title: "Nouveaux Engagés",
            content: `
                <div class="recruits-row">
                    ${chunk.map(msg => `
                        <div class="recruit-card-mini">
                            <img src="${msg.image}" alt="${msg.name}">
                            <div class="recruit-info">
                                <div class="recruit-name">${msg.name}</div>
                                ${(msg.description || '').trim() ? `<p>${msg.description}</p>` : ''}
                            </div>
                        </div>
                    `).join('')}
                </div>
            `,
            type: 'recruits',
            category: 'recruits'
        });
    });

    // Add Weather Page
    slides.push({
        title: "Météo",
        content: `
            <div class="carousel-slide-content weather-slide-content">
                <div class="weather-slide-forecast">
                    <div id="carousel-weather-container" class="weather-container">
                        <div class="weather-loading">Chargement...</div>
                    </div>
                </div>
                <div id="carousel-weather-alerts" class="weather-slide-alerts"></div>
            </div>
        `,
        type: 'weather',
        category: 'weather'
    });

    // Add Traffic Page
    slides.push({
        title: "Circulation",
        content: `
            <div class="carousel-slide-content">
                <div class="traffic-container" style="height: 100%; width: 100%;">
                    <div id="traffic-map" style="width: 100%; height: 100%; border-radius: 12px; overflow: hidden;"></div>
                </div>
            </div>
        `,
        type: 'traffic',
        category: 'traffic'
    });

    slides.forEach((slideData, index) => {
        const slide = document.createElement('div');
        slide.className = `carousel-slide ${index === 0 ? 'active' : ''}`;
        if (slideData.type) slide.dataset.slideType = slideData.type;
        if (slideData.category) slide.dataset.category = slideData.category;
        if (slideData.durationMs) slide.dataset.duration = String(slideData.durationMs);
        slide.innerHTML = `
            <h2 class="carousel-section-title">${slideData.title}</h2>
            ${slideData.content}
        `;
        if (indicators) {
            container.insertBefore(slide, indicators);
        } else {
            container.appendChild(slide);
        }
    });

    // Traffic map is initialized lazily when the slide becomes visible (see initCarousel/showSlide)
    // so we don't call initTrafficMap() here to avoid zero-size initialization
}

function initTrafficMap() {
    const L = (window as any).L;
    if (!L) return;

    const trafficMapContainer = document.getElementById('traffic-map');
    if (!trafficMapContainer) return;

    // If already initialized, just return
    if (trafficMapInstance) return;

    const lat = 45.6411; // Taluyers
    const lon = 4.7214;  // Taluyers

    trafficMapInstance = L.map('traffic-map').setView([lat, lon], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap'
    }).addTo(trafficMapInstance);

    // Add TomTom Traffic Flow Layer
    const tomtomKey = 'sd4npPH6dTyPskdvxFQG0pVgnhBXrJAX';
    // Use 'relative' instead of 'relative0' for reliability, and ensuring it's the latest supported for this style
    L.tileLayer(`https://{s}.api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.png?key=${tomtomKey}`, {
        subdomains: 'abcd',
        tileSize: 256,
        zoomOffset: 0,
        opacity: 0.7
    }).addTo(trafficMapInstance);

    // Add specific points for Taluyers, Chassagny, and Montagny
    const towns = [
        { name: 'Taluyers', lat: 45.6411, lon: 4.7214 },
        { name: 'Chassagny', lat: 45.6061, lon: 4.7333 },
        { name: 'Montagny', lat: 45.6286, lon: 4.7475 }
    ];

    towns.forEach(town => {
        L.circleMarker([town.lat, town.lon], {
            radius: 8,
            fillColor: "#3388ff",
            color: "#ffffff",
            weight: 2,
            opacity: 1,
            fillOpacity: 0.8
        }).addTo(trafficMapInstance).bindTooltip(`<b>${town.name}</b>`, {
            permanent: true,
            direction: 'top',
            offset: [0, -10]
        });
    });

    trafficMarkersLayer = L.layerGroup().addTo(trafficMapInstance);
    addIncidentMarkersToMap(trafficIncidents);

    fetchTrafficIncidents();
}

function addIncidentMarkersToMap(incidents: any[]) {
    const L = (window as any).L;
    if (!L || !trafficMapInstance || !trafficMarkersLayer) return;

    trafficMarkersLayer.clearLayers();

    const categoryLabels: Record<number, string> = {
        0: 'Incident inconnu', 1: 'Accident', 2: 'Brouillard',
        3: 'Conditions dangereuses', 4: 'Pluie intense', 5: 'Verglas',
        6: 'Embouteillage', 7: 'Voie fermée', 8: 'Route fermée',
        9: 'Travaux', 10: 'Vent fort', 11: 'Inondation', 14: 'Véhicule en panne'
    };

    const getMarkerColor = (cat: number) => {
        if ([1, 8, 11].includes(cat)) return '#e53935';      // red: accident, road closed, flood
        if ([5, 7, 9, 10].includes(cat)) return '#ff6d00';   // orange: ice, lane closed, works, wind
        return '#ffd600';                                      // yellow: jam, fog, rain, unknown
    };

    incidents.forEach((f: any) => {
        const props = f.props || f.properties || {};
        const geom = f.geometry || {};

        let lat: number, lon: number;
        if (geom.type === 'Point') {
            [lon, lat] = geom.coordinates;
        } else if (geom.type === 'LineString' && geom.coordinates.length > 0) {
            const mid = Math.floor(geom.coordinates.length / 2);
            [lon, lat] = geom.coordinates[mid];
        } else {
            return; // no usable geometry
        }

        const cat = props.iconCategory;
        const color = getMarkerColor(cat);
        const label = categoryLabels[cat] || `Incident (cat. ${cat})`;
        const roads = (props.roadNumbers?.length > 0) ? ` (${props.roadNumbers.join(', ')})` : '';
        const fromTo = (props.from && props.to) ? `${props.from} → ${props.to}` : (props.from || props.to || '');
        const events = props.events || [];
        const description = events.length > 0 ? (events[0].description || '') : '';

        const icon = L.divIcon({
            className: '',
            html: `<div style="width:14px;height:14px;background:${color};border:2px solid #fff;border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,0.5);"></div>`,
            iconSize: [14, 14],
            iconAnchor: [7, 7]
        });

        const popupLines = [`<b>${label}${roads}</b>`];
        if (fromTo) popupLines.push(fromTo);
        if (description && description.toLowerCase() !== label.toLowerCase()) popupLines.push(`<i>${description}</i>`);

        L.marker([lat, lon], { icon })
            .addTo(trafficMarkersLayer)
            .bindPopup(popupLines.join('<br>'));
    });

    // Remove old control panel if present
    if (trafficIncidentControl) {
        trafficMapInstance.removeControl(trafficIncidentControl);
        trafficIncidentControl = null;
    }

    if (incidents.length === 0) return;

    // Build an always-visible overlay panel listing all incidents
    const VISIBLE_ROWS = 3;
    const needsScroll = incidents.length > VISIBLE_ROWS;
    const animDuration = Math.max(8, incidents.length * 2.5);

    const buildRows = () => incidents.map((f: any) => {
        const p = f.props || f.properties || {};
        const cat = p.iconCategory;
        const color = getMarkerColor(cat);
        const lbl = categoryLabels[cat] || `Incident (cat. ${cat})`;
        const roads = (p.roadNumbers?.length > 0) ? ` (${p.roadNumbers.join(', ')})` : '';
        const from = p.from || '';
        const to = p.to || '';
        const location = (from && to) ? `${from} → ${to}` : (from || to || '');
        return `<div class="incident-panel-row">
            <span class="incident-panel-dot" style="background:${color};"></span>
            <span class="incident-panel-text"><strong>${lbl}${roads}</strong>${location ? `<br>${location}` : ''}</span>
        </div>`;
    }).join('');

    const rowsHtml = buildRows();

    const control = L.control({ position: 'bottomleft' });
    control.onAdd = () => {
        const div = L.DomUtil.create('div', 'traffic-incident-panel');
        L.DomEvent.disableClickPropagation(div);
        div.innerHTML = `
            <div class="incident-scroll-wrapper">
                <div class="incident-scroll-track${needsScroll ? ' scrolling' : ''}"
                     ${needsScroll ? `style="animation-duration:${animDuration}s"` : ''}>
                    ${rowsHtml}
                    ${needsScroll ? rowsHtml : ''}
                </div>
            </div>`;
        return div;
    };
    control.addTo(trafficMapInstance);
    trafficIncidentControl = control;
}

async function fetchTrafficIncidents() {
    try {
        const response = await fetch('api/traffic-incidents');
        if (!response.ok) throw new Error('Traffic incidents failed');

        const data = await response.json();
        const incidents = data.incidents || data.features || [];

        if (incidents.length === 0) return;

        const centerLat = 45.6411;
        const centerLon = 4.7214;

        const processedIncidents = incidents.map((f: any) => {
            const props = f.properties || f;
            const geom = f.geometry || {};

            let lat = centerLat, lon = centerLon;
            if (geom.type === 'Point') {
                [lon, lat] = geom.coordinates;
            } else if (geom.type === 'LineString' && geom.coordinates.length > 0) {
                [lon, lat] = geom.coordinates[0];
            }

            return { ...f, distance: Math.sqrt(Math.pow(lat - centerLat, 2) + Math.pow(lon - centerLon, 2)), props };
        });

        trafficIncidents = processedIncidents
            .sort((a: any, b: any) => a.distance - b.distance)
            .slice(0, 10);

        addIncidentMarkersToMap(trafficIncidents);
    } catch (error) {
        console.error('Error fetching traffic incidents:', error);
    }
}

async function fetchWeatherAlerts() {
    const container = document.getElementById('carousel-weather-alerts');
    if (!container) return;

    try {
        const response = await fetch('api/weather-alerts');
        if (!response.ok) throw new Error('Weather alerts failed');
        const data = await response.json();

        // Server returns { alerts: [{level: 'yellow'|'orange'|'red', label: string}] }
        const alerts: { level: string; label: string }[] = data.alerts || [];

        if (alerts.length > 0) {
            container.innerHTML = alerts.map(a =>
                `<div class="weather-alert-item weather-alert-${a.level}">${a.label}</div>`
            ).join('');
        } else {
            container.innerHTML = '<div class="traffic-no-alerts">Pas d\'alertes météo en cours.</div>';
        }
    } catch (error) {
        console.error('Error fetching weather alerts:', error);
        container.innerHTML = '<div class="traffic-no-alerts">Service météo indisponible.</div>';
    }
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp)(\?.*)?$/i;

function renderStandardSlide(msg: CarouselItem): string {
    // Keep only real images so non-image attachments (e.g. PDFs) never render as broken tiles.
    const images = (msg.images || (msg.image ? [msg.image] : [])).filter(src => IMAGE_EXT.test(src));
    const hasMultipleImages = images.length > 1;
    const hasAnyImage = images.length > 0;
    const textContent = (msg.text || msg.description || '').trim();

    const citeHtml = (msg.displayAuthor !== false && (msg.author || msg.title))
        ? `<cite><strong>${msg.author || msg.title}</strong></cite>`
        : '';
    const textBlock = `
        <div class="slide-text">
            <blockquote>${textContent}</blockquote>
            ${citeHtml}
        </div>`;
    // Balanced grid: 2 imgs → 1 row, 3-4 → 2 cols, 5-9 → 3 cols, etc.
    const cols = Math.max(1, Math.ceil(Math.sqrt(images.length)));
    const gridHtml = `<div class="slide-grid" style="grid-template-columns: repeat(${cols}, 1fr)">${images.map(img => `<img src="${img}" class="grid-img" alt="">`).join('')}</div>`;
    const mediaHtml = `<figure class="slide-media"><img src="${images[0]}" class="slide-img" alt=""></figure>`;

    // A custom drag-and-drop design (see initLayoutDesigner) overrides the automatic layouts below —
    // each box is placed with the exact percentages the user chose in the editor.
    const hasFreeform = msg.layout && (msg.layout.text || (msg.layout.images && msg.layout.images.length) || (msg.layout.extraTexts && msg.layout.extraTexts.length));
    if (hasFreeform) {
        const boxStyle = (box: LayoutBox) => `left:${box.x}%;top:${box.y}%;width:${box.w}%;height:${box.h}%;`;
        const freeTextHtml = (textContent && msg.layout!.text)
            ? `<div class="slide-text freeform-box" style="${boxStyle(msg.layout!.text!)}"><blockquote>${textContent}</blockquote>${citeHtml}</div>`
            : '';
        const freeImagesHtml = images.map((img, i) => {
            const box = msg.layout!.images && msg.layout!.images[i];
            if (!box) return '';
            return `<figure class="slide-media freeform-box" style="${boxStyle(box)}"><img src="${img}" class="slide-img" alt=""></figure>`;
        }).join('');
        const freeExtraTextsHtml = (msg.layout!.extraTexts || [])
            .map(zone => `<div class="slide-text freeform-box" style="${boxStyle(zone)}"><blockquote>${zone.content}</blockquote></div>`)
            .join('');
        return `<div class="carousel-slide-content layout-freeform">${freeTextHtml}${freeImagesHtml}${freeExtraTextsHtml}</div>`;
    }

    // Each branch produces a bounded, fully-visible layout (see styles.css).
    if (textContent && hasMultipleImages) {
        // text + gallery
        return `<div class="carousel-slide-content layout-gallery">${textBlock}${gridHtml}</div>`;
    }
    if (textContent && hasAnyImage) {
        // text + single image, side-by-side
        return `<div class="carousel-slide-content layout-split">${mediaHtml}${textBlock}</div>`;
    }
    if (textContent) {
        // text only
        return `<div class="carousel-slide-content layout-text">${textBlock}</div>`;
    }
    if (hasMultipleImages) {
        // gallery, no text
        return `<div class="carousel-slide-content layout-image layout-gallery">${gridHtml}</div>`;
    }
    if (hasAnyImage) {
        // single image, no text
        return `<div class="carousel-slide-content layout-image">${mediaHtml}</div>`;
    }
    return `<div class="carousel-slide-content layout-text"><div class="slide-text"><blockquote></blockquote></div></div>`;
}

/**
 * Shrink each .slide-text block's font until it fits its bounded box, so long
 * messages stay fully visible on any screen and never scroll or clip. Short
 * messages keep their large CSS size. Re-derives the CSS max each call so text
 * can also grow back when more room is available.
 */
function fitSlideText(slide: Element): void {
    const minPx = 12;
    const MAX_PX = 60; // texte jamais plus gros que ça, même s'il reste de la place

    // Largest font in [minPx, hi] for which `test()` holds. Leaves that size applied.
    const search = (test: () => boolean, apply: (px: number) => void, hi: number) => {
        let lo = minPx, best = minPx;
        for (let i = 0; i < 16; i++) {
            const mid = (lo + hi) / 2;
            apply(mid);
            if (test()) { best = mid; lo = mid; } else { hi = mid; }
        }
        apply(best);
        return best;
    };

    const regions = slide.querySelectorAll<HTMLElement>('.slide-text');
    regions.forEach(region => {
        const bq = region.querySelector<HTMLElement>('blockquote');
        if (!bq) return;

        // Reset any previous fitting.
        region.classList.remove('is-columns');
        bq.style.fontSize = '';
        bq.style.columnCount = '';

        const setPx = (px: number) => { bq.style.fontSize = px + 'px'; };

        // --- Text-only slides: GROW the font to fill the bounded box ---
        // The text box (.slide-text) auto-sizes to its content, so we must
        // measure against the real bounded parent (.carousel-slide-content)
        // to know how much room there is. Short messages then grow large and
        // centered; only genuinely long text falls back to newspaper columns.
        const box = region.closest<HTMLElement>('.carousel-slide-content');
        if (region.closest('.layout-text') && box) {
            // Slide not laid out yet (hidden): keep the CSS size, refit later.
            if (box.clientHeight < 4 || region.clientWidth < 4) return;

            const cs = getComputedStyle(box);
            const availH = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
            const availW = region.clientWidth;

            const fitsSingle = () =>
                region.scrollHeight <= availH + 1 && region.scrollWidth <= availW + 1;

            // Grow up to MAX_PX; geometry (width wrapping / box height) caps the rest.
            const hardMax = MAX_PX;
            const best = search(fitsSingle, setPx, hardMax);

            // A comfortable single-column size → keep it (covers all short text).
            const COMFORT = 22;
            if (best >= COMFORT) return;

            // Single column would force a tiny font → spread long text into
            // 2-3 newspaper columns instead, then grow within them.
            const gap = 40, target = 360;
            const cols = Math.max(1, Math.min(3, Math.floor((availW + gap) / (target + gap))));
            if (cols >= 2) {
                region.classList.add('is-columns');
                bq.style.columnCount = String(cols);
                search(() => region.scrollHeight <= availH + 1, setPx, hardMax);
            }
            return;
        }

        // --- Other layouts (split/gallery): GROW to fill the allocated text box ---
        // Here .slide-text is bounded by its flex slot (full height for split,
        // capped at 32% for gallery), so the region's own overflow is a reliable
        // bound: grow the font until the content would overflow that slot. This
        // lets short captions use the available room instead of staying small.
        if (!box || box.clientHeight < 4 || region.clientHeight < 4 || region.clientWidth < 4) return;
        const fitsBox = () =>
            region.scrollHeight <= region.clientHeight + 1 &&
            region.scrollWidth <= region.clientWidth + 1;
        search(fitsBox, setPx, MAX_PX);
    });
}

/** Fit the currently-active slide of the main carousel (after layout settles). */
function fitActiveMainSlide(): void {
    const active = document.querySelector('#main-carousel .carousel-slide.active');
    if (active) requestAnimationFrame(() => fitSlideText(active));
}

let fitListenersBound = false;
function bindFitListeners(): void {
    if (fitListenersBound) return;
    fitListenersBound = true;
    let t: number | undefined;
    window.addEventListener('resize', () => {
        if (t) clearTimeout(t);
        t = window.setTimeout(fitActiveMainSlide, 150);
    });
    // Re-fit once web fonts have loaded (metrics change on swap).
    if ((document as any).fonts?.ready) {
        (document as any).fonts.ready.then(fitActiveMainSlide);
    }
}

// function renderRecruits(recruits: CarouselItem[]) { ... } // No longer used

function renderEvents(events: EventItem[]) {
    const carousel = document.getElementById('events-carousel');
    if (!carousel) return;

    if (!events || events.length === 0) {
        carousel.innerHTML = '<p class="events-empty">Aucun événement prévu.</p>';
        return;
    }

    const sortedEvents = [...events].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    // Render every event into one measuring page, then split into pages that
    // fit the column height so all events are shown across auto-rotating pages.
    carousel.innerHTML = `
        <div class="carousel-slide events-page active" id="events-measure">
            ${sortedEvents.map(renderEventCard).join('')}
        </div>
        <div class="carousel-indicators event-indicators"></div>
    `;

    requestAnimationFrame(() => paginateEvents(carousel, sortedEvents));
}

/** Split events into pages that fit the column, then auto-rotate through them. */
function paginateEvents(carousel: HTMLElement, events: EventItem[]) {
    const measure = document.getElementById('events-measure');
    // On narrow screens the page scrolls naturally — keep one page with all events.
    if (!measure || window.innerWidth <= 1024) return;

    // Wait for affiche images to load before measuring, otherwise their cards are
    // measured too short and the pages overflow (clipping the text below a poster).
    const pendingImgs = (Array.from(measure.querySelectorAll('img')) as HTMLImageElement[])
        .filter(img => !img.complete || img.naturalHeight === 0);
    if (pendingImgs.length) {
        let remaining = pendingImgs.length;
        const onSettled = () => { if (--remaining === 0) paginateEvents(carousel, events); };
        pendingImgs.forEach(img => {
            img.addEventListener('load', onSettled, { once: true });
            img.addEventListener('error', onSettled, { once: true });
        });
        return;
    }

    const avail = measure.clientHeight;
    if (avail <= 0) return;
    const gap = parseFloat(getComputedStyle(measure).rowGap) || 0;
    const cards = Array.from(measure.children) as HTMLElement[];

    // Pack events by their natural height into pages that fit the column. Events
    // with an affiche are naturally tall (see styles.css), so a poster takes
    // roughly two events' worth of room without ever overflowing.
    const pages: EventItem[][] = [];
    let current: EventItem[] = [];
    let used = 0;
    events.forEach((event, i) => {
        const h = cards[i].offsetHeight;
        const add = h + (current.length ? gap : 0);
        if (current.length && used + add > avail) {
            pages.push(current);
            current = [];
            used = 0;
        }
        used += h + (current.length ? gap : 0);
        current.push(event);
    });
    if (current.length) pages.push(current);

    carousel.innerHTML = `
        ${pages.map((page, idx) => `
            <div class="carousel-slide events-page ${idx === 0 ? 'active' : ''}">
                ${page.map(renderEventCard).join('')}
            </div>`).join('')}
        <div class="carousel-indicators event-indicators"></div>
    `;

    // Only auto-rotate when there is more than one page.
    if (pages.length > 1) initCarousel('events-carousel');
}

function renderEventCard(event: EventItem): string {
    let formattedDate = event.date;
    try {
        const dateObj = new Date(event.date);
        const options: Intl.DateTimeFormatOptions = {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit'
        };
        formattedDate = new Intl.DateTimeFormat('fr-FR', options).format(dateObj);
        formattedDate = formattedDate.replace(',', ' -');
    } catch (e) {
        console.error("Error formatting date:", e);
    }

    const meta = `
        <div class="event-date">${formattedDate}</div>
        ${event.title ? `<h3 class="event-title">${event.title}</h3>` : ''}`;

    // Event with a poster: the affiche dominates the card, date + title beneath.
    if (event.image && IMAGE_EXT.test(event.image)) {
        return `
            <div class="event-card has-affiche">
                <img class="event-affiche" src="${event.image}" alt="${event.title || 'Affiche'}">
                <div class="event-meta">${meta}</div>
            </div>
        `;
    }

    return `
        <div class="event-card">
            ${meta}
            ${(event.description || '').trim() ? `<p class="event-desc">${event.description}</p>` : ''}
        </div>
    `;
}

function renderFlashNews(newsItems: FlashNewsItem[]) {
    const container = document.getElementById('flash-news-container');
    if (!container) return;
    const content = container.querySelector('.flash-news-content');
    if (!content) return;

    if (!newsItems || newsItems.length === 0) {
        container.style.display = 'none';
        document.body.classList.remove('flash-active');
        return;
    }

    const now = new Date();
    // Find the first valid news item
    const activeNews = newsItems.find(item => {
        const start = new Date(item.startTime);
        const end = new Date(item.endTime);
        return now >= start && now <= end;
    });

    if (activeNews) {
        content.textContent = activeNews.text;
        container.style.display = 'block';
        document.body.classList.add('flash-active');
    } else {
        container.style.display = 'none';
        document.body.classList.remove('flash-active');
    }
}

// Global state for carousels to manage auto-play and current index across re-renders
const carouselStates: Record<string, { interval: any, currentIndex: number }> = {};

function initCarousel(carouselId: string) {
    const container = document.getElementById(carouselId);
    if (!container) return;

    bindFitListeners();

    const slides = container.querySelectorAll('.carousel-slide');
    if (slides.length === 0) return;

    const indicatorsContainer = container.querySelector('.carousel-indicators');

    // Clear existing interval if it exists
    if (carouselStates[carouselId]) {
        clearInterval(carouselStates[carouselId].interval);
    } else {
        carouselStates[carouselId] = { interval: null, currentIndex: 0 };
    }

    const state = carouselStates[carouselId];
    if (state.currentIndex >= slides.length) {
        state.currentIndex = 0;
    }

    // Generate Indicators
    if (indicatorsContainer) {
        indicatorsContainer.innerHTML = ''; // Clear existing
        slides.forEach((slide, index) => {
            const indicator = document.createElement('div');
            indicator.className = `indicator ${index === 0 ? 'active' : ''}`;
            // Tint the dot by the slide's info category (see styles.css).
            const cat = (slide as HTMLElement).dataset.category;
            if (cat) indicator.dataset.cat = cat;
            indicator.addEventListener('click', () => {
                state.currentIndex = index;
                showSlide(state.currentIndex);
                startAutoPlay();
            });
            indicatorsContainer.appendChild(indicator);
        });
    }

    function showSlide(index: number) {
        let isTrafficSlide = false;
        slides.forEach((slide, i) => {
            slide.classList.remove('active');
            if (i === index) {
                slide.classList.add('active');
                if ((slide as HTMLElement).dataset.slideType === 'traffic') {
                    isTrafficSlide = true;
                }
                // Fix for Leaflet map: init on first view, then invalidateSize
                if (slide.querySelector('#traffic-map')) {
                    if (!trafficMapInstance && (window as any).L) {
                        // Initialize map now that the container is visible
                        // Wait for CSS transition to complete before init
                        setTimeout(() => initTrafficMap(), 850);
                    } else if (trafficMapInstance) {
                        // Resize after the expanding CSS transition ends (800ms)
                        setTimeout(() => trafficMapInstance.invalidateSize(), 850);
                    }
                }
            }
        });

        // Update indicators
        if (indicatorsContainer) {
            const indicators = indicatorsContainer.querySelectorAll('.indicator');
            indicators.forEach((ind, i) => {
                ind.classList.remove('active');
                if (i === index) {
                    ind.classList.add('active');
                }
            });
        }

        // Apply expand animation class (main carousel only — the events
        // carousel must not touch the left column's map state).
        if (carouselId === 'main-carousel') {
            const leftColumn = document.querySelector('.left-column');
            if (leftColumn) {
                if (isTrafficSlide) {
                    leftColumn.classList.add('map-active');
                } else {
                    leftColumn.classList.remove('map-active');
                }
            }
        }

        // Auto-fit text of the newly active slide once layout settles.
        const activeSlide = slides[index];
        if (activeSlide) requestAnimationFrame(() => fitSlideText(activeSlide));
    }

    const BASE_DURATION = 5000;

    function getSlideDuration(index: number): number {
        const slide = slides[index] as HTMLElement;
        const customDuration = slide?.dataset?.duration ? parseInt(slide.dataset.duration, 10) : NaN;
        if (!isNaN(customDuration)) return customDuration;
        const type = slide?.dataset?.slideType || '';
        if (type === 'traffic' || type === 'recruits' || type === 'weather') return BASE_DURATION * 2;
        if (type === 'message-image') return BASE_DURATION * 1.5;
        return BASE_DURATION;
    }

    function nextSlide() {
        state.currentIndex = (state.currentIndex + 1) % slides.length;
        showSlide(state.currentIndex);
        scheduleNext();
    }

    function scheduleNext() {
        if (state.interval) clearTimeout(state.interval);
        state.interval = setTimeout(nextSlide, getSlideDuration(state.currentIndex));
    }

    function startAutoPlay() {
        if (state.interval) clearTimeout(state.interval);
        scheduleNext();
    }

    function stopAutoPlay() {
        if (state.interval) clearTimeout(state.interval);
    }

    container.addEventListener('mouseenter', stopAutoPlay);
    container.addEventListener('mouseleave', startAutoPlay);

    showSlide(state.currentIndex);
    startAutoPlay();
}

/* --- Edit Modal Logic --- */

function initEditModal() {
    const modal = document.getElementById('edit-modal');
    const editBtn = document.getElementById('edit-btn') as HTMLButtonElement;
    const closeBtn = document.querySelector('.close-btn');
    const cancelBtn = document.getElementById('cancel-btn');
    const saveBtn = document.getElementById('save-btn') as HTMLButtonElement;
    const categorySelect = document.getElementById('category-select') as HTMLSelectElement;
    const dynamicForm = document.getElementById('dynamic-form');

    if (!modal || !editBtn || !saveBtn || !categorySelect || !dynamicForm) return;

    // Open Edit Modal directly (auth is handled by button visibility/state)
    editBtn.addEventListener('click', () => {
        modal.style.display = 'block';
    });

    const modalTitle = modal.querySelector('h2');

    // Close Modal
    function closeModal() {
        if (modal) modal.style.display = 'none';
        if (categorySelect) categorySelect.value = "";
        if (dynamicForm) dynamicForm.innerHTML = "";
        if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Sauvegarder'; }
        if (modalTitle) modalTitle.textContent = 'Ajouter un nouvel élément';
        currentEditItem = null;
        keptImages = {};
        layoutImageBlobUrls.forEach(u => URL.revokeObjectURL(u));
        layoutImageBlobUrls = [];
        layoutBoxes = { text: null, images: [] };
        layoutExtraTexts = [];
        layoutUserModified = false;
        const existing = document.getElementById('existing-items-container');
        if (existing) existing.remove();
    }

    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal);

    // Will be handled globally or we can keep this, but let's be careful with multiple modals.
    // For now, keep it on modal itself.
    window.addEventListener('click', (event) => {
        if (event.target === modal) {
            closeModal();
        }
    });

    // Handle Category Selection
    categorySelect.addEventListener('change', async (e) => {
        const target = e.target as HTMLSelectElement;
        const category = target.value;
        dynamicForm.innerHTML = "";
        const existingItemsContainer = document.getElementById('existing-items-container');
        if (existingItemsContainer) existingItemsContainer.remove();

        if (category) {
            saveBtn.disabled = false;
            renderFormFields(category, dynamicForm);

            // Fetch and display existing items
            try {
                const response = await fetch(`data/db.json?t=${new Date().getTime()}`);
                if (response.ok) {
                    const data = await response.json();
                    if (data[category]) {
                        renderExistingItems(category, data[category], dynamicForm);
                    }
                }
            } catch (error) {
                console.error('Error fetching existing items:', error);
            }
        } else {
            saveBtn.disabled = true;
        }
    });

    // Handle Save
    saveBtn.addEventListener('click', async () => {
        const category = categorySelect.value;
        if (!category || !dynamicForm) return;

        const formData: Record<string, any> = {};
        const inputs = dynamicForm.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');

        // Handle File Upload first if present
        const fileInputs = dynamicForm.querySelectorAll<HTMLInputElement>('input[type="file"]');
        let uploadedPaths: string[] = [];

        for (const fileInput of Array.from(fileInputs)) {
            if (fileInput && fileInput.files && fileInput.files.length > 0) {
                try {
                    const formDataUpload = new FormData();
                    // Append all files from this input
                    Array.from(fileInput.files).forEach(file => {
                        formDataUpload.append('files', file);
                    });

                    const token = localStorage.getItem('access_token');
                    const uploadResponse = await fetch('api/upload', {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${token}`
                        },
                        body: formDataUpload
                    });

                    if (uploadResponse.ok) {
                        const uploadData = await uploadResponse.json();
                        uploadedPaths = uploadedPaths.concat(uploadData.paths);
                    } else {
                        const err = await uploadResponse.json();
                        alert('Échec du téléchargement : ' + (err.detail || 'Erreur inconnue'));
                        return;
                    }
                } catch (error) {
                    console.error('Error uploading images:', error);
                    alert('Erreur lors du téléchargement des images.');
                    return;
                }
            }
        }

        inputs.forEach(input => {
            if (input.type === 'file') {
                if (uploadedPaths.length > 0) {
                    // Decide whether to store as string (legacy) or array
                    if (input.name === 'images') {
                        formData[input.name] = uploadedPaths;
                    } else {
                        formData[input.name] = uploadedPaths[0]; // Legacy fallback
                    }
                }
            } else if (input.type === 'checkbox') {
                formData[input.name] = (input as HTMLInputElement).checked;
            } else {
                formData[input.name] = input.value;
            }
        });

        // Auto-set startTime for flashNews
        if (category === 'flashNews') {
            const now = new Date();
            const year = now.getFullYear();
            const month = String(now.getMonth() + 1).padStart(2, '0');
            const day = String(now.getDate()).padStart(2, '0');
            const hours = String(now.getHours()).padStart(2, '0');
            const minutes = String(now.getMinutes()).padStart(2, '0');
            formData['startTime'] = `${year}-${month}-${day}T${hours}:${minutes}`;
        }

        // In edit mode: use kept images (thumbnails not removed by user)
        if (currentEditItem && uploadedPaths.length === 0) {
            for (const [fieldName, paths] of Object.entries(keptImages)) {
                if (paths.length > 0) {
                    formData[fieldName] = fieldName === 'images' ? paths : paths[0];
                }
            }
        }

        // Basic Validation (skip photo check in edit mode — existing photo is kept)
        if (!currentEditItem && category === 'recruits' && (!uploadedPaths || uploadedPaths.length === 0)) {
            alert('La photo est obligatoire pour une nouvelle recrue !');
            return;
        }

        // Only persist a custom design if the user actually dragged/resized a box —
        // otherwise the item keeps its automatic layout (see renderStandardSlide).
        if (layoutUserModified && LAYOUT_CATEGORIES.has(category)) {
            formData.layout = {
                text: layoutBoxes.text || undefined,
                images: layoutBoxes.images.length ? layoutBoxes.images : undefined,
                extraTexts: layoutExtraTexts.length ? layoutExtraTexts : undefined
            };
        }

        // Send to Server
        try {
            const token = localStorage.getItem('access_token');
            const isEdit = !!currentEditItem;
            const url = isEdit ? 'api/update' : 'api/save';
            const body = isEdit
                ? { category, originalIndex: currentEditItem!.index, updatedItem: formData }
                : { category, item: formData };

            if (isEdit) {
                console.log('[save] edit mode — index:', currentEditItem!.index, 'formData keys:', Object.keys(formData), 'formData:', JSON.stringify(formData));
            }

            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                body: JSON.stringify(body)
            });

            if (response.ok) {
                alert(isEdit ? 'Élément mis à jour !' : 'Item ajouté avec succès !');
                closeModal();
                loadData();
            } else {
                alert(isEdit ? 'Impossible de mettre à jour.' : 'Impossible d\'ajouter cette donnée.');
            }
        } catch (error) {
            console.error('Error saving data:', error);
            alert('Erreur lors de l\'enregistrement.');
        }
    });
}

function clampBox(v: number, min: number, max: number): number {
    return Math.min(Math.max(v, min), max);
}

function applyBoxStyle(el: HTMLElement, box: LayoutBox) {
    el.style.left = box.x + '%';
    el.style.top = box.y + '%';
    el.style.width = box.w + '%';
    el.style.height = box.h + '%';
}

// Stacks boxes evenly top-to-bottom by default — a sensible starting point
// (matches "texte en haut / image en bas") that the user can then drag freely.
function defaultLayoutBox(index: number, total: number): LayoutBox {
    const h = 100 / total;
    return { x: 4, y: index * h + 1, w: 92, h: h - 2 };
}

function attachDragResize(el: HTMLElement, handle: HTMLElement, canvas: HTMLElement, getBox: () => LayoutBox, onChange: (box: LayoutBox) => void) {
    let mode: 'move' | 'resize' | null = null;
    let startX = 0, startY = 0;
    let startBox: LayoutBox = getBox();

    const onPointerMove = (e: PointerEvent) => {
        if (!mode) return;
        const rect = canvas.getBoundingClientRect();
        const dx = ((e.clientX - startX) / rect.width) * 100;
        const dy = ((e.clientY - startY) / rect.height) * 100;
        const box: LayoutBox = mode === 'move'
            ? { ...startBox, x: clampBox(startBox.x + dx, 0, 100 - startBox.w), y: clampBox(startBox.y + dy, 0, 100 - startBox.h) }
            : { ...startBox, w: clampBox(startBox.w + dx, 8, 100 - startBox.x), h: clampBox(startBox.h + dy, 8, 100 - startBox.y) };
        applyBoxStyle(el, box);
        onChange(box);
    };
    const onPointerUp = () => {
        mode = null;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
    };
    el.addEventListener('pointerdown', (e) => {
        mode = e.target === handle ? 'resize' : 'move';
        startX = e.clientX;
        startY = e.clientY;
        startBox = { ...getBox() };
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        e.preventDefault();
    });
}

interface LayoutBoxOptions {
    label: string;
    box: LayoutBox;
    canvas: HTMLElement;
    onChange: (box: LayoutBox) => void;
    backgroundImage?: string;
    /** Editable live-text preview (main message box or an extra text zone). */
    editableContent?: { html: string; onInput: (html: string) => void };
    onRemove?: () => void;
}

function createLayoutBoxEl(opts: LayoutBoxOptions): HTMLElement {
    const el = document.createElement('div');
    el.className = 'layout-box';
    applyBoxStyle(el, opts.box);
    if (opts.backgroundImage) el.style.backgroundImage = `url("${opts.backgroundImage}")`;

    if (opts.editableContent) {
        el.classList.add('layout-box-text');

        // A dedicated grip bar to move the box — the content area below it stays
        // plain contenteditable (click-to-place-caret would otherwise fight with drag).
        const dragHandle = document.createElement('div');
        dragHandle.className = 'layout-box-draghandle';
        dragHandle.title = 'Déplacer';
        dragHandle.textContent = '⠿⠿⠿';
        el.appendChild(dragHandle);

        const editable = document.createElement('div');
        editable.className = 'layout-box-editable';
        editable.contentEditable = 'true';
        editable.innerHTML = opts.editableContent.html;
        // Typing repositions the caret if we re-render on every keystroke, so only
        // propagate the change outward — the box itself is left alone here.
        editable.addEventListener('input', () => opts.editableContent!.onInput(editable.innerHTML));
        // Let clicks inside place the caret normally — only the grip bar above drags the box.
        editable.addEventListener('pointerdown', (e) => e.stopPropagation());
        el.appendChild(editable);
    } else {
        const tag = document.createElement('span');
        tag.className = 'layout-box-label';
        tag.textContent = opts.label;
        el.appendChild(tag);
    }

    if (opts.onRemove) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'layout-box-remove';
        removeBtn.innerHTML = '&times;';
        removeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        removeBtn.addEventListener('click', () => opts.onRemove!());
        el.appendChild(removeBtn);
    }

    const handle = document.createElement('span');
    handle.className = 'layout-box-resize';
    el.appendChild(handle);

    let current = opts.box;
    attachDragResize(el, handle, opts.canvas, () => current, (b) => { current = b; layoutUserModified = true; opts.onChange(b); });
    return el;
}

function renderLayoutCanvas(canvas: HTMLElement, imageUrls: string[], mainTextHtml: string | null) {
    canvas.innerHTML = '';
    const total = (mainTextHtml !== null ? 1 : 0) + imageUrls.length + layoutExtraTexts.length;
    if (total === 0) return;

    let i = 0;
    if (mainTextHtml !== null) {
        // Not yet dragged by the user: recompute the default every render so it keeps
        // making room as images/zones are added, instead of freezing at its first size.
        const box = layoutBoxes.text || defaultLayoutBox(i, total);
        canvas.appendChild(createLayoutBoxEl({
            label: 'Texte', box, canvas,
            onChange: b => { layoutBoxes.text = b; },
            editableContent: { html: mainTextHtml, onInput: html => syncMainTextFromCanvas(html) }
        }));
        i++;
    }

    layoutBoxes.images.length = imageUrls.length;
    imageUrls.forEach((url, idx) => {
        const box = layoutBoxes.images[idx] || defaultLayoutBox(i + idx, total);
        canvas.appendChild(createLayoutBoxEl({
            label: `Image ${idx + 1}`, box, canvas, backgroundImage: url,
            onChange: b => { layoutBoxes.images[idx] = b; }
        }));
    });
    i += imageUrls.length;

    layoutExtraTexts.forEach((zone, idx) => {
        canvas.appendChild(createLayoutBoxEl({
            label: `Zone ${idx + 1}`, box: zone, canvas,
            onChange: b => { Object.assign(layoutExtraTexts[idx], b); },
            editableContent: {
                html: zone.content,
                onInput: html => { layoutExtraTexts[idx].content = html; layoutUserModified = true; }
            },
            onRemove: () => {
                layoutExtraTexts.splice(idx, 1);
                layoutUserModified = true;
                refreshLayoutCanvasFromContainer();
            }
        }));
    });
}

// Writes a canvas edit of the main text back into the real rich-text field
// (source of truth for item.text), so the two stay in sync either direction.
function syncMainTextFromCanvas(html: string) {
    if (!currentFormContainer) return;
    const editor = currentFormContainer.querySelector<HTMLElement>('.rich-editor-content[data-for="text"]');
    const textarea = currentFormContainer.querySelector<HTMLTextAreaElement>('#text');
    if (editor) editor.innerHTML = html;
    if (textarea) textarea.value = html;
}

function refreshLayoutCanvasFromContainer() {
    if (currentFormContainer) refreshLayoutCanvas(currentFormCategory, currentFormContainer);
}

// Recomputes the preview images (newly-picked files, or existing kept images
// when editing) and re-renders the canvas boxes against them.
function refreshLayoutCanvas(category: string, container: HTMLElement) {
    if (!LAYOUT_CATEGORIES.has(category)) return;
    const canvas = container.querySelector<HTMLElement>('#layout-canvas');
    if (!canvas) return;

    const fileInput = container.querySelector<HTMLInputElement>('#images');
    let urls: string[];
    if (fileInput && fileInput.files && fileInput.files.length > 0) {
        layoutImageBlobUrls.forEach(u => URL.revokeObjectURL(u));
        layoutImageBlobUrls = Array.from(fileInput.files).map(f => URL.createObjectURL(f));
        urls = layoutImageBlobUrls;
    } else {
        urls = keptImages['images'] || [];
    }

    const editor = container.querySelector<HTMLElement>('.rich-editor-content[data-for="text"]');
    renderLayoutCanvas(canvas, urls, editor ? editor.innerHTML : null);
}

function initLayoutDesigner(category: string, container: HTMLElement) {
    currentFormCategory = category;
    currentFormContainer = container;
    layoutBoxes = { text: null, images: [] };
    layoutExtraTexts = [];
    layoutImageBlobUrls.forEach(u => URL.revokeObjectURL(u));
    layoutImageBlobUrls = [];
    layoutUserModified = false;

    if (!LAYOUT_CATEGORIES.has(category)) return;

    // The plain "Message" field still exists in the DOM (it's what actually gets
    // saved), but the canvas below is now the only visible way to write and place it.
    const textFieldGroup = container.querySelector<HTMLElement>('.form-group[data-field="text"]');
    if (textFieldGroup) textFieldGroup.style.display = 'none';

    const designer = document.createElement('div');
    designer.className = 'form-group layout-designer';
    designer.innerHTML = `
        <label>Message</label>
        <p class="layout-designer-hint">Écrivez et mettez en forme le texte directement dans sa case ci-dessous, ajoutez des images, puis faites glisser chaque élément où vous voulez qu'il apparaisse. Tirez le coin en bas à droite pour redimensionner.</p>
        <div class="rich-editor-toolbar layout-designer-toolbar">
            <button type="button" class="rich-editor-btn" data-cmd="bold" title="Gras"><b>B</b></button>
            <button type="button" class="rich-editor-btn" data-cmd="italic" title="Italique"><i>I</i></button>
            <button type="button" class="rich-editor-btn" data-cmd="underline" title="Souligné"><u>U</u></button>
            <button type="button" class="rich-editor-btn" data-cmd="insertUnorderedList" title="Liste à puces">&#8226; Liste</button>
            <button type="button" class="rich-editor-btn" data-cmd="insertOrderedList" title="Liste numérotée">1. Liste</button>
        </div>
        <div class="layout-canvas" id="layout-canvas"></div>
        <div class="layout-designer-actions">
            <button type="button" id="layout-add-text-btn" class="btn-secondary">+ Zone de texte</button>
            <button type="button" id="layout-reset-btn" class="btn-secondary">Réinitialiser le design</button>
        </div>
    `;
    // Right below the category picker, above Signature/Images/etc.
    container.prepend(designer);

    const imagesInput = container.querySelector<HTMLInputElement>('#images');
    if (imagesInput) {
        imagesInput.addEventListener('change', () => refreshLayoutCanvas(category, container));
    }
    // Formatting applies to whichever canvas text box the user is currently
    // editing (main message or an extra zone) — mousedown+preventDefault keeps
    // that box focused instead of the toolbar button stealing it.
    designer.querySelectorAll<HTMLButtonElement>('.layout-designer-toolbar .rich-editor-btn').forEach(btn => {
        btn.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const active = document.activeElement as HTMLElement | null;
            if (!active || !active.classList.contains('layout-box-editable')) return;
            document.execCommand(btn.dataset.cmd!, false);
            active.dispatchEvent(new Event('input', { bubbles: true }));
        });
    });
    designer.querySelector<HTMLButtonElement>('#layout-add-text-btn')!.addEventListener('click', () => {
        layoutExtraTexts.push({ x: 10, y: 10, w: 40, h: 20, content: 'Nouveau texte' });
        layoutUserModified = true;
        refreshLayoutCanvas(category, container);
    });
    designer.querySelector<HTMLButtonElement>('#layout-reset-btn')!.addEventListener('click', () => {
        layoutBoxes = { text: null, images: [] };
        layoutExtraTexts = [];
        layoutUserModified = false;
        refreshLayoutCanvas(category, container);
    });

    refreshLayoutCanvas(category, container);
}

function renderFormFields(category: string, container: HTMLElement) {
    let fields: any[] = [];

    switch (category) {
        case 'chiefMessages':
            fields = [
                { name: 'text', label: 'Message', type: 'textarea' },
                { name: 'images', label: 'Images (Optionnel)', type: 'file', multiple: true }
            ];
            break;
        case 'amicalistMessages':
            fields = [
                { name: 'text', label: 'Message', type: 'textarea' },
                { name: 'images', label: 'Images (Optionnel)', type: 'file', multiple: true }
            ];
            break;
        case 'recruits':
            fields = [
                { name: 'name', label: 'Nom', type: 'text' },
                { name: 'image', label: 'Image', type: 'file' },
                { name: 'description', label: 'Description', type: 'textarea' }
            ];
            break;
        case 'events':
            fields = [
                { name: 'date', label: 'Date et Heure', type: 'datetime-local' },
                { name: 'title', label: 'Titre', type: 'text' },
                { name: 'description', label: 'Description', type: 'textarea' },
                { name: 'image', label: 'Affiche (Optionnel)', type: 'file' }
            ];
            break;
        case 'flashNews':
            fields = [
                { name: 'text', label: 'Message Flash', type: 'textarea' },
                { name: 'endTime', label: 'Date et Heure de fin', type: 'datetime-local' }
            ];
            break;
        case 'sdmisNews':
            fields = [
                { name: 'text', label: 'Description', type: 'textarea' },
                { name: 'images', label: 'Images (Optionnel)', type: 'file', multiple: true }
            ];
            break;
    }

    const html = fields.map(field => `
        <div class="form-group" data-field="${field.name}">
            <label for="${field.name}">${field.label}</label>
            ${field.type === 'textarea'
            ? `<div class="rich-editor-toolbar">
                    <button type="button" class="rich-editor-btn" data-cmd="bold" title="Gras"><b>B</b></button>
                    <button type="button" class="rich-editor-btn" data-cmd="italic" title="Italique"><i>I</i></button>
                    <button type="button" class="rich-editor-btn" data-cmd="underline" title="Souligné"><u>U</u></button>
                    <button type="button" class="rich-editor-btn" data-cmd="insertUnorderedList" title="Liste à puces">&#8226; Liste</button>
                    <button type="button" class="rich-editor-btn" data-cmd="insertOrderedList" title="Liste numérotée">1. Liste</button>
               </div>
               <div class="rich-editor-content" contenteditable="true" data-for="${field.name}" spellcheck="true"></div>
               <textarea id="${field.name}" name="${field.name}" style="display:none;"></textarea>`
            : field.type === 'file'
            ? `<input type="file" id="${field.name}" name="${field.name}" ${field.multiple ? 'multiple' : ''}>
               <div class="image-thumbnails-preview" data-field="${field.name}"></div>`
            : `<input type="${field.type}" id="${field.name}" name="${field.name}"
                value="${field.value || ''}"
                ${field.multiple ? 'multiple' : ''}
                ${field.type === 'checkbox' && field.value ? 'checked' : ''}>`
        }
        </div>
    `).join('');

    container.innerHTML = html;

    // Wire up rich text editors: sync contenteditable → hidden textarea
    container.querySelectorAll<HTMLElement>('.rich-editor-content').forEach(editor => {
        const targetName = editor.dataset.for!;
        const textarea = container.querySelector<HTMLTextAreaElement>(`#${targetName}`)!;
        editor.addEventListener('input', () => { textarea.value = editor.innerHTML; });

        const toolbar = editor.previousElementSibling!;
        toolbar.querySelectorAll<HTMLButtonElement>('.rich-editor-btn').forEach(btn => {
            btn.addEventListener('mousedown', (e) => {
                e.preventDefault(); // keep editor focused
                document.execCommand(btn.dataset.cmd!, false);
                textarea.value = editor.innerHTML;
            });
        });
    });

    initLayoutDesigner(category, container);
}

function renderExistingItems(category: string, items: any[], container: HTMLElement) {
    const listContainer = document.createElement('div');
    listContainer.id = 'existing-items-container';
    listContainer.style.marginTop = '20px';
    listContainer.style.borderTop = '1px solid #eee';
    listContainer.style.paddingTop = '10px';

    const title = document.createElement('h3');
    title.textContent = 'Éléments existants :';
    listContainer.appendChild(title);

    const list = document.createElement('ul');
    list.style.listStyle = 'none';
    list.style.padding = '0';

    items.forEach((item, index) => {
        const li = document.createElement('li');
        li.style.display = 'flex';
        li.style.justifyContent = 'space-between';
        li.style.alignItems = 'center';
        li.style.padding = '5px 0';
        li.style.borderBottom = '1px solid #f0f0f0';

        let label = '';
        if (item.title) label = item.title;
        else if (item.name) label = item.name;
        else if (item.text) label = item.text.replace(/<[^>]*>/g, '').substring(0, 40) + '...';

        const span = document.createElement('span');
        span.textContent = label;
        span.style.flex = '1';
        span.style.marginRight = '8px';
        span.style.overflow = 'hidden';
        span.style.textOverflow = 'ellipsis';
        span.style.whiteSpace = 'nowrap';
        li.appendChild(span);

        const btnGroup = document.createElement('div');
        btnGroup.style.display = 'flex';
        btnGroup.style.gap = '6px';
        btnGroup.style.flexShrink = '0';

        // Edit (pen) button
        const editBtn = document.createElement('button');
        editBtn.innerHTML = '<i class="fas fa-pen"></i>';
        editBtn.className = 'item-action-btn item-edit-btn';
        editBtn.title = 'Modifier';
        editBtn.addEventListener('click', () => {
            currentEditItem = { category, original: item, index };
            const modalTitle = document.querySelector('#edit-modal h2');
            const saveBtn = document.getElementById('save-btn') as HTMLButtonElement;
            if (modalTitle) modalTitle.textContent = 'Modifier un élément';
            if (saveBtn) saveBtn.textContent = 'Mettre à jour';
            resetFormFields(container);
            populateFormFields(item, container, category);
            container.scrollIntoView({ behavior: 'smooth' });
        });

        // Delete button
        const deleteBtn = document.createElement('button');
        deleteBtn.innerHTML = '<i class="fas fa-trash"></i>';
        deleteBtn.className = 'item-action-btn item-delete-btn';
        deleteBtn.title = 'Supprimer';
        deleteBtn.addEventListener('click', async () => {
            if (confirm('Supprimer cet élément ?')) {
                await deleteItem(category, item);
            }
        });

        btnGroup.appendChild(editBtn);
        btnGroup.appendChild(deleteBtn);
        li.appendChild(btnGroup);
        list.appendChild(li);
    });

    listContainer.appendChild(list);
    if (container.parentNode) {
        container.parentNode.insertBefore(listContainer, container.nextSibling);
    }
}

function resetFormFields(container: HTMLElement) {
    keptImages = {};

    container.querySelectorAll<HTMLInputElement>('input:not([type="file"])').forEach(input => {
        if (input.type === 'checkbox') input.checked = false;
        else input.value = '';
    });

    container.querySelectorAll<HTMLElement>('.rich-editor-content').forEach(editor => {
        editor.innerHTML = '';
        const textarea = container.querySelector<HTMLTextAreaElement>(`#${editor.dataset.for}`);
        if (textarea) textarea.value = '';
    });

    container.querySelectorAll<HTMLElement>('.image-thumbnails-preview').forEach(p => { p.innerHTML = ''; });
    container.querySelectorAll<HTMLInputElement>('input[type="file"]').forEach(input => { input.value = ''; });

    layoutBoxes = { text: null, images: [] };
    layoutExtraTexts = [];
    layoutUserModified = false;
    const canvas = container.querySelector<HTMLElement>('#layout-canvas');
    if (canvas) canvas.innerHTML = '';
}

function populateFormFields(item: any, container: HTMLElement, category: string) {
    currentFormCategory = category;
    currentFormContainer = container;

    // Plain inputs
    container.querySelectorAll<HTMLInputElement>('input:not([type="file"])').forEach(input => {
        const val = item[input.name];
        if (val === undefined) return;
        if (input.type === 'checkbox') {
            input.checked = !!val;
        } else {
            input.value = String(val);
        }
    });

    // Rich text editors
    container.querySelectorAll<HTMLElement>('.rich-editor-content').forEach(editor => {
        const name = editor.dataset.for!;
        const val = item[name];
        if (val !== undefined) {
            editor.innerHTML = val;
            const textarea = container.querySelector<HTMLTextAreaElement>(`#${name}`);
            if (textarea) textarea.value = val;
        }
    });

    // Image thumbnails
    container.querySelectorAll<HTMLElement>('.image-thumbnails-preview').forEach(preview => {
        const fieldName = preview.dataset.field!;
        const raw = item[fieldName];
        if (!raw) return;
        const paths: string[] = Array.isArray(raw) ? raw : [raw];
        keptImages[fieldName] = [...paths];
        renderImageThumbnails(preview, fieldName);
    });

    // Custom design, if this item was saved with one (see initLayoutDesigner).
    if (item.layout) {
        layoutBoxes = { text: item.layout.text || null, images: item.layout.images ? [...item.layout.images] : [] };
        layoutExtraTexts = item.layout.extraTexts ? item.layout.extraTexts.map((z: TextZone) => ({ ...z })) : [];
        layoutUserModified = true;
    }
    refreshLayoutCanvas(category, container);
}

function renderImageThumbnails(container: HTMLElement, fieldName: string) {
    container.innerHTML = '';
    (keptImages[fieldName] || []).forEach(src => {
        const wrapper = document.createElement('div');
        wrapper.className = 'thumb-wrapper';

        const img = document.createElement('img');
        img.src = src;
        img.className = 'thumb-img';
        img.alt = '';

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'thumb-remove';
        removeBtn.innerHTML = '&times;';
        removeBtn.addEventListener('click', () => {
            keptImages[fieldName] = keptImages[fieldName].filter(p => p !== src);
            wrapper.remove();
            if (fieldName === 'images' && currentFormContainer) refreshLayoutCanvas(currentFormCategory, currentFormContainer);
        });

        wrapper.appendChild(img);
        wrapper.appendChild(removeBtn);
        container.appendChild(wrapper);
    });
}

async function deleteItem(category: string, item: any) {
    try {
        const token = localStorage.getItem('access_token');
        const response = await fetch('api/delete', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
                category: category,
                item: item
            })
        });

        if (response.ok) {
            alert('Item supprimé!');
            // Refresh the list
            const categorySelect = document.getElementById('category-select') as HTMLSelectElement;
            if (categorySelect) categorySelect.dispatchEvent(new Event('change'));
            loadData(); // Refresh main view
        } else {
            alert('Impossible de supprimer cet item.');
        }
    } catch (error) {
        console.error('Error deleting item:', error);
        alert('Erreur en supprimant cet item.');
    }
}

/* --- Weather Widget Logic --- */

async function fetchWeather() {
    const container = document.getElementById('carousel-weather-container');
    if (!container) return;

    // Millery coordinates
    const lat = 45.644;
    const lon = 4.797;

    try {
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weathercode,temperature_2m_max,temperature_2m_min&timezone=auto`);
        if (!response.ok) throw new Error('Weather API failed');
        const data = await response.json();

        const daily = data.daily;
        const days = ['Auj.', 'Dem.'];

        let html = '';
        for (let i = 0; i < 2; i++) {
            const code = daily.weathercode[i];
            const maxTemp = Math.round(daily.temperature_2m_max[i]);
            const minTemp = Math.round(daily.temperature_2m_min[i]);
            const icon = getWeatherIcon(code);
            const desc = getWeatherDesc(code);

            html += `
                <div class="weather-day">
                    <div class="weather-date">${days[i]}</div>
                    <div class="weather-icon" title="${desc}">${icon}</div>
                    <div class="weather-temp">${minTemp}° / ${maxTemp}°</div>
                    <!-- <div class="weather-desc">${desc}</div> -->
                </div>
            `;
        }

        container.innerHTML = html;
        if ((window as any).twemoji) (window as any).twemoji.parse(container);

    } catch (error) {
        console.error('Error fetching weather:', error);
        container.innerHTML = '<div class="weather-loading">Météo indisponible</div>';
    }
}

function getWeatherIcon(code: number): string {
    if (code === 0) return '☀️';
    if (code >= 1 && code <= 3) return '⛅';
    if (code >= 45 && code <= 48) return '🌫️';
    if (code >= 51 && code <= 67) return '🌧️';
    if (code >= 71 && code <= 77) return '❄️';
    if (code >= 80 && code <= 82) return '🌦️';
    if (code >= 85 && code <= 86) return '🌨️';
    if (code >= 95 && code <= 99) return '⛈️';
    return '❓';
}

function getWeatherDesc(code: number): string {
    if (code === 0) return 'Ensoleillé';
    if (code >= 1 && code <= 3) return 'Nuageux';
    if (code >= 45 && code <= 48) return 'Brouillard';
    if (code >= 51 && code <= 67) return 'Pluie';
    if (code >= 71 && code <= 77) return 'Neige';
    if (code >= 80 && code <= 82) return 'Averses';
    if (code >= 85 && code <= 86) return 'Averses de neige';
    if (code >= 95 && code <= 99) return 'Orage';
    return 'Inconnu';
}

/* --- Auth (mot de passe unique) --- */

async function initAuth() {
    const token = localStorage.getItem('access_token');
    if (token) {
        try {
            const response = await fetch('api/auth/session', {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (response.ok) {
                setLoggedIn();
            } else {
                localStorage.removeItem('access_token');
                updateAuthUI();
            }
        } catch (error) {
            console.error('Session check failed', error);
            updateAuthUI();
        }
    } else {
        // Version en ligne : le mot de passe d'entrée suffit, le serveur valide
        // la session sans jeton. Sur le Pi, il répond 401 et rien ne change.
        try {
            const response = await fetch('api/auth/session');
            if (response.ok) setLoggedIn();
            else updateAuthUI();
        } catch {
            updateAuthUI();
        }
    }
    setupAuthModals();
    setupLogsModal();
}

function setLoggedIn() {
    currentUser = { username: 'admin' };
    isUserValidated = true;
    updateAuthUI();
}

function updateAuthUI() {
    const loginBtn = document.getElementById('login-btn');
    const logoutBtn = document.getElementById('logout-btn');
    const editBtn = document.getElementById('edit-btn') as HTMLButtonElement;
    const logsBtn = document.getElementById('logs-btn');

    if (currentUser) {
        if (loginBtn) loginBtn.style.display = 'none';
        if (logoutBtn) logoutBtn.style.display = 'block';
        if (editBtn) {
            editBtn.style.display = 'block';
            editBtn.disabled = false;
            editBtn.title = '';
        }
        if (logsBtn) logsBtn.style.display = 'block';
    } else {
        if (loginBtn) loginBtn.style.display = 'block';
        if (logoutBtn) logoutBtn.style.display = 'none';
        if (editBtn) editBtn.style.display = 'none';
        if (logsBtn) logsBtn.style.display = 'none';
    }
}

function setupAuthModals() {
    const loginModal = document.getElementById('login-modal');
    const loginBtn = document.getElementById('login-btn');
    const logoutBtn = document.getElementById('logout-btn');
    const closeBtns = document.querySelectorAll('.close-btn');

    if (loginBtn && loginModal) {
        loginBtn.addEventListener('click', () => loginModal.style.display = 'block');
    }
    if (logoutBtn) {
        logoutBtn.addEventListener('click', () => {
            localStorage.removeItem('access_token');
            currentUser = null;
            isUserValidated = false;
            updateAuthUI();
        });
    }

    const closeLogin = () => { if (loginModal) loginModal.style.display = 'none'; };
    closeBtns.forEach(btn => btn.addEventListener('click', closeLogin));
    document.querySelector('.close-login-btn')?.addEventListener('click', closeLogin);
    document.getElementById('login-cancel-btn')?.addEventListener('click', closeLogin);

    window.addEventListener('click', (event) => {
        if (event.target === loginModal) closeLogin();
    });

    // Handle Form
    const loginForm = document.getElementById('login-form') as HTMLFormElement;

    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const password = (document.getElementById('login-password') as HTMLInputElement).value;

            try {
                const response = await fetch('api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password })
                });
                const data = await response.json();
                if (response.ok) {
                    localStorage.setItem('access_token', data.access_token);
                    setLoggedIn();
                    loginForm.reset();
                    if (loginModal) loginModal.style.display = 'none';
                } else {
                    alert(data.detail);
                }
            } catch (error) {
                console.error('Login failed', error);
            }
        });
    }
}

function setupLogsModal() {
    const logsModal = document.getElementById('logs-modal');
    const logsBtn = document.getElementById('logs-btn');
    const logsContent = document.getElementById('logs-list');
    const closeBtn = logsModal?.querySelector('.close-logs-btn');
    const closeFooterBtn = document.getElementById('close-logs-footer-btn');

    if (logsBtn && logsModal) {
        logsBtn.addEventListener('click', async () => {
            logsModal.style.display = 'block';
            if (logsContent) logsContent.innerHTML = 'Chargement...';
            try {
                const token = localStorage.getItem('access_token');
                const response = await fetch('api/logs', {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (response.ok) {
                    const logs = await response.json();
                    if (logsContent) {
                        logsContent.innerHTML = logs.map((log: any) => `
                        <div class="log-entry" style="border-bottom: 1px solid #444; padding: 10px 0;">
                            <span style="color: #666; font-size: 0.8em;">${new Date(log.timestamp).toLocaleString()}</span>
                            <span style="margin: 0 10px;">${log.action}</span>
                            <div style="font-size: 0.9em; color: #aaa; margin-top: 5px;">${JSON.stringify(log.details)}</div>
                        </div>
                    `).join('');
                    }
                }
            } catch (error) {
                console.error('Logs fetch failed', error);
                if (logsContent) logsContent.innerHTML = 'Erreur lors du chargement des logs.';
            }
        });
    }

    if (logsModal) {
        const closeLogs = () => { logsModal.style.display = 'none'; };
        closeBtn?.addEventListener('click', closeLogs);
        closeFooterBtn?.addEventListener('click', closeLogs);
        window.addEventListener('click', (event) => {
            if (event.target === logsModal) closeLogs();
        });
    }
}

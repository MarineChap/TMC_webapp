/**
 * Helper WebSocket — connexion même-origine, dispatch par type, buffer avant ouverture.
 */

type Handler = (payload: any) => void;

export class GameWS {
    private ws: WebSocket;
    private handlers: Map<string, Handler[]> = new Map();
    private sendBuffer: string[] = [];
    public onOpen: (() => void) | null = null;

    constructor() {
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        this.ws = new WebSocket(`${proto}://${location.host}/ws`);

        this.ws.addEventListener('open', () => {
            // Vider le buffer accumulé avant l'ouverture.
            for (const msg of this.sendBuffer) {
                this.ws.send(msg);
            }
            this.sendBuffer = [];
            if (this.onOpen) this.onOpen();
        });

        this.ws.addEventListener('message', (evt) => {
            let msg: any;
            try {
                msg = JSON.parse(evt.data);
            } catch {
                return;
            }
            const type: string = msg?.type;
            if (!type) return;
            const list = this.handlers.get(type);
            if (list) {
                for (const fn of list) fn(msg);
            }
            // Wildcard listeners (type = '*')
            const wild = this.handlers.get('*');
            if (wild) {
                for (const fn of wild) fn(msg);
            }
        });

        this.ws.addEventListener('error', (e) => {
            console.error('[GameWS] erreur', e);
        });
    }

    send(type: string, payload: Record<string, unknown> = {}): void {
        const msg = JSON.stringify({ type, ...payload });
        if (this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(msg);
        } else {
            this.sendBuffer.push(msg);
        }
    }

    on(type: string, handler: Handler): void {
        if (!this.handlers.has(type)) this.handlers.set(type, []);
        this.handlers.get(type)!.push(handler);
    }

    off(type: string, handler: Handler): void {
        const list = this.handlers.get(type);
        if (!list) return;
        const idx = list.indexOf(handler);
        if (idx !== -1) list.splice(idx, 1);
    }

    close(): void {
        this.ws.close();
    }
}

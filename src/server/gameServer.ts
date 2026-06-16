import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'http';
import type { QuizQuestion } from './quizMistral.js';

/**
 * Serveur de jeu « Quiz Live » (façon Kahoot).
 * Une seule partie active à la fois, état entièrement en mémoire (perte au reboot
 * acceptée). Attaché au serveur HTTP Express via un WebSocketServer sur /ws.
 */

const QUESTION_DURATION_MS = 20_000;

type Phase = 'lobby' | 'question' | 'reveal' | 'podium';

interface Player {
    id: string;
    pseudo: string;
    score: number;
    socket: WebSocket;
    answeredIndex: number | null; // index de question répondue (anti double-réponse)
    lastPoints: number;
    lastCorrect: boolean;
}

interface Game {
    pin: string;
    quiz: QuizQuestion[];
    phase: Phase;
    currentQ: number;          // index de la question courante (-1 en lobby)
    questionStartedAt: number; // timestamp ms
    questionTimer: NodeJS.Timeout | null;
    players: Map<string, Player>;
    tv: WebSocket | null;
    host: WebSocket | null;
}

let game: Game | null = null;

// Le jeton hôte est injecté depuis server.ts (dérivé de QUIZ_HOST_CODE).
let hostToken = '';
export function setHostToken(token: string) {
    hostToken = token;
}

function genPin(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

function genId(): string {
    return Math.random().toString(36).slice(2, 10);
}

function send(socket: WebSocket | null | undefined, type: string, payload: any = {}) {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type, ...payload }));
    }
}

function broadcast(g: Game, type: string, payload: any = {}) {
    send(g.tv, type, payload);
    send(g.host, type, payload);
    for (const p of g.players.values()) send(p.socket, type, payload);
}

function leaderboard(g: Game) {
    return [...g.players.values()]
        .sort((a, b) => b.score - a.score)
        .map((p, i) => ({ rank: i + 1, pseudo: p.pseudo, score: p.score }));
}

function lobbyPlayers(g: Game) {
    return [...g.players.values()].map(p => ({ pseudo: p.pseudo }));
}

function clearQuestionTimer(g: Game) {
    if (g.questionTimer) {
        clearTimeout(g.questionTimer);
        g.questionTimer = null;
    }
}

function endGame(notifyReturn = true) {
    if (!game) return;
    clearQuestionTimer(game);
    if (notifyReturn) send(game.tv, 'game_over');
    game = null;
}

function startQuestion(g: Game, index: number) {
    clearQuestionTimer(g);
    g.currentQ = index;
    g.phase = 'question';
    g.questionStartedAt = Date.now();
    for (const p of g.players.values()) {
        p.answeredIndex = null;
        p.lastPoints = 0;
        p.lastCorrect = false;
    }
    const q = g.quiz[index];
    broadcast(g, 'question', {
        index,
        total: g.quiz.length,
        question: q.question,
        choices: q.choices,
        durationMs: QUESTION_DURATION_MS,
    });
    g.questionTimer = setTimeout(() => revealQuestion(g), QUESTION_DURATION_MS);
}

function revealQuestion(g: Game) {
    if (g.phase !== 'question') return;
    clearQuestionTimer(g);
    g.phase = 'reveal';
    const q = g.quiz[g.currentQ];

    // Feedback individuel à chaque joueur (score + bonne réponse).
    for (const p of g.players.values()) {
        send(p.socket, 'reveal', {
            correctIndex: q.correctIndex,
            yourCorrect: p.lastCorrect,
            yourPoints: p.lastPoints,
            yourScore: p.score,
            explanation: q.explanation,
            leaderboard: leaderboard(g),
        });
    }
    // TV + hôte : bonne réponse, explication et classement.
    const shared = {
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        leaderboard: leaderboard(g),
        isLast: g.currentQ >= g.quiz.length - 1,
    };
    send(g.tv, 'reveal', shared);
    send(g.host, 'reveal', shared);
}

function showPodium(g: Game) {
    clearQuestionTimer(g);
    g.phase = 'podium';
    broadcast(g, 'podium', { leaderboard: leaderboard(g) });
}

function handleAnswer(g: Game, player: Player, idx: number, ts: number) {
    if (g.phase !== 'question') return;
    if (player.answeredIndex === g.currentQ) return; // déjà répondu
    const elapsed = (ts || Date.now()) - g.questionStartedAt;
    if (elapsed < 0 || elapsed > QUESTION_DURATION_MS) return; // hors fenêtre

    player.answeredIndex = g.currentQ;
    const correct = idx === g.quiz[g.currentQ].correctIndex;
    const points = correct
        ? Math.round(1000 * (1 - 0.5 * (elapsed / QUESTION_DURATION_MS)))
        : 0;
    player.lastCorrect = correct;
    player.lastPoints = points;
    player.score += points;

    // Accusé de réception immédiat (verrouille l'UI joueur).
    send(player.socket, 'answer_ack', {});

    // Si tout le monde a répondu, révéler sans attendre le timer.
    const allAnswered = [...g.players.values()].every(p => p.answeredIndex === g.currentQ);
    if (allAnswered) revealQuestion(g);
}

function handleMessage(socket: WebSocket, raw: any) {
    let msg: any;
    try {
        msg = JSON.parse(raw.toString());
    } catch {
        return;
    }
    const type = msg?.type;

    if (type === 'answer') {
        if (!game) return;
        const id = (socket as any)._playerId;
        const player = id ? game.players.get(id) : null;
        if (!player) return;
        handleAnswer(game, player, Number(msg.idx), Number(msg.ts));
        return;
    }

    switch (type) {
        case 'tv_register': {
            // La TV s'enregistre. Si une partie existe déjà, la lui renvoyer.
            if (game) {
                game.tv = socket;
                send(socket, 'game_created', { pin: game.pin });
                if (game.phase === 'lobby') {
                    send(socket, 'lobby_update', { players: lobbyPlayers(game) });
                }
            }
            (socket as any)._role = 'tv';
            break;
        }

        case 'create': {
            if (msg.token !== hostToken || !hostToken) {
                send(socket, 'error', { message: 'Code hôte invalide.' });
                return;
            }
            const quiz: QuizQuestion[] = Array.isArray(msg.quiz) ? msg.quiz : [];
            if (quiz.length === 0) {
                send(socket, 'error', { message: 'Quiz vide.' });
                return;
            }
            // Une seule partie : on remplace l'ancienne.
            if (game) endGame(false);
            game = {
                pin: genPin(),
                quiz,
                phase: 'lobby',
                currentQ: -1,
                questionStartedAt: 0,
                questionTimer: null,
                players: new Map(),
                tv: game ? (game as Game).tv : null,
                host: socket,
            };
            (socket as any)._role = 'host';
            send(socket, 'game_created', { pin: game.pin, total: quiz.length });
            // Prévenir la TV (si déjà connectée) de basculer en mode jeu.
            send(game.tv, 'game_created', { pin: game.pin });
            send(game.tv, 'lobby_update', { players: [] });
            break;
        }

        case 'join': {
            if (!game || game.phase !== 'lobby') {
                send(socket, 'error', { message: 'Aucune partie ouverte.' });
                return;
            }
            if (String(msg.pin) !== game.pin) {
                send(socket, 'error', { message: 'PIN incorrect.' });
                return;
            }
            const pseudo = String(msg.pseudo || '').trim().slice(0, 20) || 'Anonyme';
            const id = genId();
            const player: Player = {
                id, pseudo, score: 0, socket,
                answeredIndex: null, lastPoints: 0, lastCorrect: false,
            };
            game.players.set(id, player);
            (socket as any)._role = 'player';
            (socket as any)._playerId = id;
            send(socket, 'joined', { id, pseudo, total: game.quiz.length });
            broadcast(game, 'lobby_update', { players: lobbyPlayers(game) });
            break;
        }

        case 'start': {
            if (!game || socket !== game.host) return;
            if (game.players.size === 0) {
                send(socket, 'error', { message: 'Aucun joueur connecté.' });
                return;
            }
            startQuestion(game, 0);
            break;
        }

        case 'next': {
            if (!game || socket !== game.host) return;
            // Depuis 'question' : forcer la révélation. Depuis 'reveal' : question suivante.
            if (game.phase === 'question') {
                revealQuestion(game);
            } else if (game.phase === 'reveal') {
                if (game.currentQ >= game.quiz.length - 1) {
                    showPodium(game);
                } else {
                    startQuestion(game, game.currentQ + 1);
                }
            }
            break;
        }

        case 'reveal': {
            if (!game || socket !== game.host) return;
            if (game.phase === 'question') revealQuestion(game);
            break;
        }

        case 'end': {
            if (!game || socket !== game.host) return;
            endGame(true);
            break;
        }
    }
}

function handleClose(socket: WebSocket) {
    if (!game) return;
    const role = (socket as any)._role;
    if (role === 'tv' && socket === game.tv) {
        game.tv = null;
        // La TV est l'écran principal : sa fermeture termine la partie.
        endGame(false);
        return;
    }
    if (role === 'host' && socket === game.host) {
        game.host = null;
        return;
    }
    if (role === 'player') {
        const id = (socket as any)._playerId;
        if (id && game.players.has(id)) {
            game.players.delete(id);
            if (game.phase === 'lobby') {
                broadcast(game, 'lobby_update', { players: lobbyPlayers(game) });
            }
        }
    }
}

export function attachGameServer(server: Server) {
    const wss = new WebSocketServer({ server, path: '/ws' });
    wss.on('connection', (socket: WebSocket) => {
        socket.on('message', (raw) => handleMessage(socket, raw));
        socket.on('close', () => handleClose(socket));
        socket.on('error', () => handleClose(socket));
    });
    console.log('WebSocket game server attached on /ws');
}

/**
 * TV board — se connecte au WS comme « tv », bascule entre carrousel et plateau Quiz Live.
 * Appelé depuis src/client/script.ts au DOMContentLoaded.
 */

import QRCode from 'qrcode';
import { GameWS } from './ws.js';

export function initTvBoard(): void {
    const ws = new GameWS();

    ws.onOpen = () => {
        ws.send('tv_register');
    };

    ws.on('game_created', (msg) => {
        activateBoard();
        renderQrLobby(msg.pin as string);
    });

    ws.on('lobby_update', (msg) => {
        const players: Array<{ pseudo: string }> = msg.players || [];
        const list = document.getElementById('tv-lobby-players');
        if (list) {
            list.innerHTML = players.length === 0
                ? '<li class="quiz-muted">En attente de joueurs…</li>'
                : players.map(p => `<li><i class="fas fa-user"></i> ${p.pseudo}</li>`).join('');
        }
    });

    ws.on('question', (msg) => {
        renderTvQuestion(msg);
    });

    ws.on('reveal', (msg) => {
        renderTvReveal(msg);
    });

    ws.on('podium', (msg) => {
        renderTvPodium(msg.leaderboard as Array<{ rank: number; pseudo: string; score: number }>);
    });

    ws.on('game_over', () => {
        deactivateBoard();
    });
}

// ── Helpers visibilité ────────────────────────────────────────────────────────

function activateBoard(): void {
    document.body.classList.add('quiz-live-active');
    let board = document.getElementById('tv-quiz-board');
    if (!board) {
        board = document.createElement('div');
        board.id = 'tv-quiz-board';
        board.className = 'tv-quiz-board';
        document.body.appendChild(board);
    }
    board.style.display = 'flex';
    board.innerHTML = '';
}

function deactivateBoard(): void {
    document.body.classList.remove('quiz-live-active');
    const board = document.getElementById('tv-quiz-board');
    if (board) board.style.display = 'none';
}

function board(): HTMLElement {
    return document.getElementById('tv-quiz-board')!;
}

// ── Écrans TV ─────────────────────────────────────────────────────────────────

async function renderQrLobby(pin: string): Promise<void> {
    let joinUrl = `/jeu?game=${pin}`;
    try {
        const resp = await fetch('/api/ip');
        if (resp.ok) {
            const { ip, port } = await resp.json();
            joinUrl = `http://${ip}:${port}/jeu?game=${pin}`;
        }
    } catch {
        /* garde l'URL relative si l'API est indisponible */
    }

    const b = board();
    b.innerHTML = `
        <div class="tv-lobby-layout">
            <div class="tv-lobby-left">
                <div class="tv-pin-block">
                    <div class="tv-pin-label">PIN de la partie</div>
                    <div class="tv-pin-number">${pin}</div>
                </div>
                <div class="tv-join-url">${joinUrl}</div>
                <canvas id="tv-qr-canvas" class="tv-qr-canvas"></canvas>
            </div>
            <div class="tv-lobby-right">
                <h2 class="tv-section-title"><i class="fas fa-users"></i> Joueurs</h2>
                <ul class="quiz-players-list tv-players-list" id="tv-lobby-players">
                    <li class="quiz-muted">En attente de joueurs…</li>
                </ul>
            </div>
        </div>
    `;

    const canvas = document.getElementById('tv-qr-canvas') as HTMLCanvasElement;
    try {
        await QRCode.toCanvas(canvas, joinUrl, {
            width: 220,
            margin: 2,
            color: { dark: '#1a1a1a', light: '#f5f5f0' },
        });
    } catch (e) {
        console.error('[tvBoard] QR error', e);
    }
}

function renderTvQuestion(msg: any): void {
    const { index, total, question, choices, durationMs } = msg;
    const startTs = Date.now();

    const SHAPES = ['▲', '◆', '●', '■'];
    const COLORS = ['quiz-btn-triangle', 'quiz-btn-diamond', 'quiz-btn-circle', 'quiz-btn-square'];

    const b = board();
    b.innerHTML = `
        <div class="tv-question-screen">
            <div class="tv-question-header">
                <span class="quiz-question-counter">Question ${index + 1} / ${total}</span>
                <div class="quiz-timer-ring tv-timer-ring">
                    <svg viewBox="0 0 36 36" class="quiz-timer-svg">
                        <circle class="quiz-timer-bg" cx="18" cy="18" r="15.9"/>
                        <circle class="quiz-timer-arc" cx="18" cy="18" r="15.9" id="tv-timer-arc"/>
                    </svg>
                    <span class="quiz-timer-label" id="tv-timer-label"></span>
                </div>
            </div>
            <div class="tv-question-text">${question}</div>
            <div class="tv-answers-grid">
                ${choices.map((c: string, i: number) => `
                    <div class="tv-answer-tile ${COLORS[i]}">
                        <span class="tv-answer-shape">${SHAPES[i]}</span>
                        <span class="tv-answer-text">${c}</span>
                    </div>
                `).join('')}
            </div>
        </div>
    `;

    // Timer
    const arc = b.querySelector<SVGCircleElement>('#tv-timer-arc')!;
    const label = b.querySelector<HTMLElement>('#tv-timer-label')!;
    const circumference = 2 * Math.PI * 15.9;
    arc.style.strokeDasharray = `${circumference}`;
    const tick = () => {
        const elapsed = Date.now() - startTs;
        const ratio = Math.max(0, 1 - elapsed / durationMs);
        arc.style.strokeDashoffset = String(circumference * (1 - ratio));
        label.textContent = String(Math.max(0, Math.ceil((durationMs - elapsed) / 1000)));
        if (ratio > 0) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

function renderTvReveal(msg: any): void {
    const { correctIndex, explanation, leaderboard } = msg;
    const lb: Array<{ rank: number; pseudo: string; score: number }> = leaderboard || [];
    const SHAPES = ['▲', '◆', '●', '■'];
    const COLORS = ['quiz-btn-triangle', 'quiz-btn-diamond', 'quiz-btn-circle', 'quiz-btn-square'];

    const b = board();
    b.innerHTML = `
        <div class="tv-reveal-screen">
            <div class="tv-correct-badge ${COLORS[correctIndex as number]}">
                <span>${SHAPES[correctIndex as number]}</span>
                Bonne réponse : Choix ${(correctIndex as number) + 1}
            </div>
            ${explanation ? `<div class="tv-explanation">${explanation}</div>` : ''}
            <div class="tv-leaderboard">
                <h2 class="tv-section-title"><i class="fas fa-medal"></i> Classement</h2>
                <ol class="quiz-lb-list tv-lb-list">
                    ${lb.slice(0, 5).map(p => `
                        <li class="quiz-lb-row tv-lb-row">
                            <span class="quiz-lb-rank">#${p.rank}</span>
                            <span class="quiz-lb-pseudo">${p.pseudo}</span>
                            <span class="quiz-lb-score">${p.score} pts</span>
                        </li>
                    `).join('')}
                </ol>
            </div>
        </div>
    `;
}

function renderTvPodium(leaderboard: Array<{ rank: number; pseudo: string; score: number }>): void {
    const top3 = leaderboard.slice(0, 3);
    // Ordre podium visuel : 2e à gauche, 1er au centre, 3e à droite.
    const order = [top3[1], top3[0], top3[2]].filter(Boolean);

    const b = board();
    b.innerHTML = `
        <div class="tv-podium-screen">
            <h1 class="tv-podium-title"><i class="fas fa-trophy"></i> Podium final</h1>
            <div class="quiz-podium-row tv-podium-row">
                ${order.map(p => `
                    <div class="quiz-podium-step quiz-podium-rank${p.rank} tv-podium-step">
                        <div class="quiz-podium-pseudo">${p.pseudo}</div>
                        <div class="quiz-podium-score">${p.score} pts</div>
                        <div class="quiz-podium-place">${p.rank}</div>
                    </div>
                `).join('')}
            </div>
            ${leaderboard.length > 3 ? `
                <ol class="quiz-lb-list tv-lb-list tv-lb-rest">
                    ${leaderboard.slice(3).map(p => `
                        <li class="quiz-lb-row tv-lb-row">
                            <span class="quiz-lb-rank">#${p.rank}</span>
                            <span class="quiz-lb-pseudo">${p.pseudo}</span>
                            <span class="quiz-lb-score">${p.score} pts</span>
                        </li>
                    `).join('')}
                </ol>
            ` : ''}
        </div>
    `;
}

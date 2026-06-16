/**
 * Écran joueur — jeu.html?game=PIN
 * Pseudo → join → attente → 4 boutons réponse (formes Kahoot) → feedback + rang → podium.
 */

import { GameWS } from './ws.js';

const SHAPES = [
    { label: '▲', cls: 'quiz-btn-triangle' },
    { label: '◆', cls: 'quiz-btn-diamond' },
    { label: '●', cls: 'quiz-btn-circle' },
    { label: '■', cls: 'quiz-btn-square' },
];

export function startPlayer(pin: string, root: HTMLElement): void {
    root.innerHTML = '';
    renderPseudoForm(pin, root);
}

function renderPseudoForm(pin: string, root: HTMLElement): void {
    root.innerHTML = `
        <div class="quiz-card quiz-pseudo-form">
            <div class="quiz-pin-badge">PIN : <strong>${pin}</strong></div>
            <h2>Rejoindre la partie</h2>
            <form id="pseudo-form">
                <input
                    type="text"
                    id="pseudo-input"
                    class="quiz-input"
                    maxlength="20"
                    placeholder="Ton pseudo"
                    autocomplete="off"
                    required
                >
                <button type="submit" class="quiz-submit-btn">
                    <i class="fas fa-play"></i> Rejoindre
                </button>
            </form>
        </div>
    `;

    const form = root.querySelector<HTMLFormElement>('#pseudo-form')!;
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        const pseudo = (root.querySelector<HTMLInputElement>('#pseudo-input')!).value.trim();
        if (!pseudo) return;
        startGame(pin, pseudo, root);
    });

    root.querySelector<HTMLInputElement>('#pseudo-input')?.focus();
}

function startGame(pin: string, pseudo: string, root: HTMLElement): void {
    const ws = new GameWS();
    let locked = false;

    ws.onOpen = () => {
        ws.send('join', { pin, pseudo });
    };

    ws.on('error', (msg) => {
        showError(root, msg.message || 'Erreur de connexion.');
    });

    ws.on('joined', (msg) => {
        renderWaiting(root, msg.pseudo as string, msg.total as number);
    });

    ws.on('question', (msg) => {
        locked = false;
        renderQuestion(root, msg, ws, () => { locked = true; });
    });

    ws.on('answer_ack', () => {
        locked = true;
        // Griser les boutons jusqu'au reveal
        root.querySelectorAll<HTMLButtonElement>('.quiz-answer-btn').forEach(btn => {
            btn.disabled = true;
            btn.classList.add('quiz-btn-locked');
        });
        const hint = root.querySelector<HTMLElement>('.quiz-answer-hint');
        if (hint) hint.textContent = 'Réponse enregistrée — attends les résultats !';
    });

    ws.on('reveal', (msg) => {
        renderReveal(root, msg);
    });

    ws.on('podium', (msg) => {
        renderPodium(root, msg.leaderboard as Array<{ rank: number; pseudo: string; score: number }>);
        ws.close();
    });
}

function renderWaiting(root: HTMLElement, pseudo: string, total: number): void {
    root.innerHTML = `
        <div class="quiz-card quiz-waiting">
            <div class="quiz-spinner"></div>
            <h2>Bienvenue, <span class="quiz-pseudo">${pseudo}</span> !</h2>
            <p>Quiz de <strong>${total}</strong> question${total > 1 ? 's' : ''}.</p>
            <p class="quiz-muted">En attente du lancement par l'hôte…</p>
        </div>
    `;
}

function renderQuestion(
    root: HTMLElement,
    msg: any,
    ws: GameWS,
    onAnswer: () => void,
): void {
    const { index, total, question, choices, durationMs } = msg;
    const startTs = Date.now();

    root.innerHTML = `
        <div class="quiz-question-screen">
            <div class="quiz-question-header">
                <span class="quiz-question-counter">${index + 1} / ${total}</span>
                <div class="quiz-timer-ring">
                    <svg viewBox="0 0 36 36" class="quiz-timer-svg">
                        <circle class="quiz-timer-bg" cx="18" cy="18" r="15.9"/>
                        <circle class="quiz-timer-arc" cx="18" cy="18" r="15.9" id="timer-arc"/>
                    </svg>
                    <span class="quiz-timer-label" id="timer-label"></span>
                </div>
            </div>
            <div class="quiz-question-text">${question}</div>
            <div class="quiz-answers-grid">
                ${choices.map((c: string, i: number) => `
                    <button class="quiz-answer-btn ${SHAPES[i].cls}" data-idx="${i}">
                        <span class="quiz-answer-shape">${SHAPES[i].label}</span>
                        <span class="quiz-answer-text">${c}</span>
                    </button>
                `).join('')}
            </div>
            <div class="quiz-answer-hint"></div>
        </div>
    `;

    // Timer visuel
    const arc = root.querySelector<SVGCircleElement>('#timer-arc')!;
    const label = root.querySelector<HTMLElement>('#timer-label')!;
    const circumference = 2 * Math.PI * 15.9;
    arc.style.strokeDasharray = `${circumference}`;

    const tick = () => {
        const elapsed = Date.now() - startTs;
        const ratio = Math.max(0, 1 - elapsed / durationMs);
        arc.style.strokeDashoffset = String(circumference * (1 - ratio));
        const secs = Math.ceil((durationMs - elapsed) / 1000);
        label.textContent = String(Math.max(0, secs));
        if (ratio > 0) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    // Boutons réponse
    root.querySelectorAll<HTMLButtonElement>('.quiz-answer-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.disabled) return;
            const idx = Number(btn.dataset.idx);
            ws.send('answer', { idx, ts: Date.now() });
            onAnswer();
        });
    });
}

function renderReveal(root: HTMLElement, msg: any): void {
    const { correctIndex, yourCorrect, yourPoints, yourScore, explanation, leaderboard } = msg;
    const lb: Array<{ rank: number; pseudo: string; score: number }> = leaderboard || [];

    // Cherche mon rang dans le classement
    const myRank = lb.length > 0 ? lb[0].rank : '?'; // Le serveur renvoie déjà trié

    root.innerHTML = `
        <div class="quiz-card quiz-reveal">
            <div class="quiz-reveal-result ${yourCorrect ? 'quiz-correct' : 'quiz-wrong'}">
                ${yourCorrect
                    ? `<i class="fas fa-check-circle"></i> Bonne réponse ! <strong>+${yourPoints} pts</strong>`
                    : `<i class="fas fa-times-circle"></i> Raté…`
                }
            </div>
            <div class="quiz-score-badge">Score : <strong>${yourScore ?? 0}</strong></div>
            ${explanation ? `<div class="quiz-explanation">${explanation}</div>` : ''}
            <div class="quiz-leaderboard-mini">
                <h3>Classement</h3>
                <ol class="quiz-lb-list">
                    ${lb.slice(0, 5).map(p => `
                        <li class="quiz-lb-row">
                            <span class="quiz-lb-rank">#${p.rank}</span>
                            <span class="quiz-lb-pseudo">${p.pseudo}</span>
                            <span class="quiz-lb-score">${p.score}</span>
                        </li>
                    `).join('')}
                </ol>
            </div>
            <p class="quiz-muted">En attente de la prochaine question…</p>
        </div>
    `;
    void myRank; // suppress unused warning
}

function renderPodium(root: HTMLElement, leaderboard: Array<{ rank: number; pseudo: string; score: number }>): void {
    const top3 = leaderboard.slice(0, 3);
    // Ordre podium : 2e, 1er, 3e
    const order = [top3[1], top3[0], top3[2]].filter(Boolean);

    root.innerHTML = `
        <div class="quiz-card quiz-podium">
            <h2><i class="fas fa-trophy"></i> Podium final</h2>
            <div class="quiz-podium-row">
                ${order.map(p => `
                    <div class="quiz-podium-step quiz-podium-rank${p.rank}">
                        <div class="quiz-podium-pseudo">${p.pseudo}</div>
                        <div class="quiz-podium-score">${p.score} pts</div>
                        <div class="quiz-podium-place">${p.rank}</div>
                    </div>
                `).join('')}
            </div>
            ${leaderboard.length > 3 ? `
                <ol class="quiz-lb-list quiz-lb-rest">
                    ${leaderboard.slice(3).map(p => `
                        <li class="quiz-lb-row">
                            <span class="quiz-lb-rank">#${p.rank}</span>
                            <span class="quiz-lb-pseudo">${p.pseudo}</span>
                            <span class="quiz-lb-score">${p.score}</span>
                        </li>
                    `).join('')}
                </ol>
            ` : ''}
        </div>
    `;
}

function showError(root: HTMLElement, msg: string): void {
    root.innerHTML = `
        <div class="quiz-card quiz-error">
            <i class="fas fa-exclamation-triangle"></i>
            <p>${msg}</p>
            <button class="quiz-submit-btn" onclick="location.reload()">Recommencer</button>
        </div>
    `;
}

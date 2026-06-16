/**
 * Écran hôte — gère génération du quiz, lobby, contrôles Start/Suivant/Révéler.
 */

import { GameWS } from './ws.js';

interface QuizQuestion {
    question: string;
    choices: string[];
    correctIndex: number;
    explanation: string;
}

export function startHost(token: string, root: HTMLElement): void {
    root.innerHTML = '';
    renderGenerateForm(token, root);
}

// ── 1. Formulaire de génération ──────────────────────────────────────────────

function renderGenerateForm(token: string, root: HTMLElement): void {
    root.innerHTML = `
        <div class="quiz-card quiz-host-form">
            <h2><i class="fas fa-brain"></i> Générer un quiz</h2>
            <form id="gen-form">
                <div class="quiz-field">
                    <label for="theme">Thème</label>
                    <input type="text" id="theme" class="quiz-input" placeholder="ex. lots de sauvetage" required>
                </div>
                <div class="quiz-field quiz-field-row">
                    <div>
                        <label for="numq">Nombre de questions</label>
                        <input type="number" id="numq" class="quiz-input" value="5" min="3" max="10">
                    </div>
                    <div>
                        <label for="diff">Difficulté</label>
                        <select id="diff" class="quiz-input">
                            <option value="facile">Facile</option>
                            <option value="moyen" selected>Moyen</option>
                            <option value="difficile">Difficile</option>
                        </select>
                    </div>
                </div>
                <button type="submit" class="quiz-submit-btn" id="gen-btn">
                    <i class="fas fa-magic"></i> Générer via IA
                </button>
            </form>
        </div>
    `;

    root.querySelector<HTMLFormElement>('#gen-form')!.addEventListener('submit', async (e) => {
        e.preventDefault();
        const theme = (root.querySelector<HTMLInputElement>('#theme')!).value.trim();
        const numQuestions = Number((root.querySelector<HTMLInputElement>('#numq')!).value) || 5;
        const difficulty = (root.querySelector<HTMLSelectElement>('#diff')!).value;
        const btn = root.querySelector<HTMLButtonElement>('#gen-btn')!;

        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Génération via IA… (quelques secondes)';

        try {
            const resp = await fetch('/api/quiz/generate', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({ theme, numQuestions, difficulty }),
            });
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.detail || `Erreur ${resp.status}`);
            }
            const { quiz } = await resp.json();
            renderQuizReview(token, quiz as QuizQuestion[], root);
        } catch (err: any) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-magic"></i> Générer via IA';
            showHostError(root, err.message || String(err));
        }
    });
}

// ── 2. Relecture du quiz ──────────────────────────────────────────────────────

function renderQuizReview(token: string, quiz: QuizQuestion[], root: HTMLElement): void {
    root.innerHTML = `
        <div class="quiz-card quiz-review">
            <h2><i class="fas fa-list-check"></i> Quiz généré (${quiz.length} questions)</h2>
            <div class="quiz-review-list">
                ${quiz.map((q, i) => `
                    <details class="quiz-review-item">
                        <summary>Q${i + 1} : ${q.question}</summary>
                        <ul class="quiz-review-choices">
                            ${q.choices.map((c, ci) => `
                                <li class="${ci === q.correctIndex ? 'quiz-correct-choice' : ''}">
                                    ${ci === q.correctIndex ? '✓ ' : ''}${c}
                                </li>
                            `).join('')}
                        </ul>
                        <p class="quiz-review-explanation"><em>${q.explanation}</em></p>
                    </details>
                `).join('')}
            </div>
            <div class="quiz-host-actions">
                <button class="quiz-submit-btn" id="create-btn">
                    <i class="fas fa-gamepad"></i> Créer la partie
                </button>
                <button class="quiz-cancel-btn" id="regen-btn">
                    <i class="fas fa-redo"></i> Régénérer
                </button>
            </div>
            <div id="host-error" class="quiz-host-error" style="display:none;"></div>
        </div>
    `;

    root.querySelector('#regen-btn')!.addEventListener('click', () => {
        renderGenerateForm(token, root);
    });

    root.querySelector('#create-btn')!.addEventListener('click', () => {
        startGameSession(token, quiz, root);
    });
}

// ── 3. Session de jeu (WS) ───────────────────────────────────────────────────

function startGameSession(token: string, quiz: QuizQuestion[], root: HTMLElement): void {
    const ws = new GameWS();

    ws.onOpen = () => {
        ws.send('create', { token, quiz });
    };

    ws.on('error', (msg) => {
        showHostError(root, msg.message || 'Erreur WS');
    });

    ws.on('game_created', (msg) => {
        renderLobby(root, msg.pin as string, ws);
    });

    ws.on('lobby_update', (msg) => {
        const players: Array<{ pseudo: string }> = msg.players || [];
        const list = root.querySelector<HTMLElement>('#lobby-players');
        if (list) {
            list.innerHTML = players.length === 0
                ? '<li class="quiz-muted">En attente de joueurs…</li>'
                : players.map(p => `<li><i class="fas fa-user"></i> ${p.pseudo}</li>`).join('');
        }
        const badge = root.querySelector<HTMLElement>('#player-count');
        if (badge) badge.textContent = String(players.length);

        // Activer le bouton démarrer si au moins 1 joueur
        const startBtn = root.querySelector<HTMLButtonElement>('#start-btn');
        if (startBtn) startBtn.disabled = players.length === 0;
    });

    ws.on('question', (msg) => {
        renderHostQuestion(root, msg, ws);
    });

    ws.on('reveal', (msg) => {
        renderHostReveal(root, msg, ws);
    });

    ws.on('podium', (msg) => {
        renderHostPodium(root, msg.leaderboard as Array<{ rank: number; pseudo: string; score: number }>, ws);
    });
}

function renderLobby(root: HTMLElement, pin: string, ws: GameWS): void {
    root.innerHTML = `
        <div class="quiz-card quiz-lobby">
            <h2><i class="fas fa-door-open"></i> Salle d'attente</h2>
            <div class="quiz-pin-display">
                <span class="quiz-pin-label">PIN</span>
                <span class="quiz-pin-number">${pin}</span>
            </div>
            <p class="quiz-muted">Joueurs connectés : <span id="player-count">0</span></p>
            <ul class="quiz-players-list" id="lobby-players">
                <li class="quiz-muted">En attente de joueurs…</li>
            </ul>
            <button class="quiz-submit-btn" id="start-btn" disabled>
                <i class="fas fa-play"></i> Démarrer la partie
            </button>
        </div>
    `;

    root.querySelector('#start-btn')!.addEventListener('click', () => {
        ws.send('start');
    });
}

function renderHostQuestion(root: HTMLElement, msg: any, ws: GameWS): void {
    const { index, total, question, choices, durationMs } = msg;
    const startTs = Date.now();

    root.innerHTML = `
        <div class="quiz-card quiz-host-question">
            <div class="quiz-question-header">
                <span class="quiz-question-counter">Q${index + 1} / ${total}</span>
                <div class="quiz-timer-ring">
                    <svg viewBox="0 0 36 36" class="quiz-timer-svg">
                        <circle class="quiz-timer-bg" cx="18" cy="18" r="15.9"/>
                        <circle class="quiz-timer-arc" cx="18" cy="18" r="15.9" id="timer-arc"/>
                    </svg>
                    <span class="quiz-timer-label" id="timer-label"></span>
                </div>
            </div>
            <div class="quiz-question-text">${question}</div>
            <div class="quiz-choices-preview">
                ${choices.map((c: string, i: number) => `
                    <div class="quiz-choice-tag quiz-choice-${i}">${c}</div>
                `).join('')}
            </div>
            <div class="quiz-host-actions">
                <button class="quiz-submit-btn" id="reveal-btn">
                    <i class="fas fa-eye"></i> Révéler maintenant
                </button>
            </div>
        </div>
    `;

    // Timer
    const arc = root.querySelector<SVGCircleElement>('#timer-arc')!;
    const label = root.querySelector<HTMLElement>('#timer-label')!;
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

    root.querySelector('#reveal-btn')!.addEventListener('click', () => {
        ws.send('next');
    });
}

function renderHostReveal(root: HTMLElement, msg: any, ws: GameWS): void {
    const { correctIndex, explanation, leaderboard, isLast } = msg;
    const lb: Array<{ rank: number; pseudo: string; score: number }> = leaderboard || [];

    root.innerHTML = `
        <div class="quiz-card quiz-host-reveal">
            <h2><i class="fas fa-check"></i> Réponse correcte : choix ${(correctIndex as number) + 1}</h2>
            ${explanation ? `<p class="quiz-explanation">${explanation}</p>` : ''}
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
            <button class="quiz-submit-btn" id="next-btn">
                ${isLast
                    ? '<i class="fas fa-flag-checkered"></i> Voir le podium'
                    : '<i class="fas fa-forward"></i> Question suivante'
                }
            </button>
        </div>
    `;

    root.querySelector('#next-btn')!.addEventListener('click', () => {
        ws.send('next');
    });
}

function renderHostPodium(
    root: HTMLElement,
    leaderboard: Array<{ rank: number; pseudo: string; score: number }>,
    ws: GameWS,
): void {
    const top3 = leaderboard.slice(0, 3);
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
            <button class="quiz-submit-btn" id="end-btn">
                <i class="fas fa-times"></i> Terminer
            </button>
        </div>
    `;

    root.querySelector('#end-btn')!.addEventListener('click', () => {
        ws.send('end');
        ws.close();
        root.innerHTML = '<div class="quiz-card quiz-muted"><p>Partie terminée. Merci !</p></div>';
    });
}

function showHostError(root: HTMLElement, message: string): void {
    // Afficher dans le conteneur d'erreur existant ou en haut de root.
    const errEl = root.querySelector<HTMLElement>('#host-error');
    if (errEl) {
        errEl.style.display = 'block';
        errEl.textContent = message;
    } else {
        const div = document.createElement('div');
        div.className = 'quiz-host-error';
        div.textContent = message;
        root.prepend(div);
    }
}

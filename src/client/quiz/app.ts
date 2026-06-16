/**
 * Point d'entrée de jeu.html.
 * - ?game=PIN  → écran joueur.
 * - Sinon      → geste caché (5 taps sur logo en <3s) + code → écran hôte.
 *   Mobile uniquement (window.innerWidth <= 768).
 */

import { startPlayer } from './player.js';
import { startHost } from './host.js';

const root = document.getElementById('quiz-root')!;
const logo = document.getElementById('quiz-logo')!;

const pin = new URLSearchParams(location.search).get('game');

if (pin) {
    // ── Mode joueur ────────────────────────────────────────────────────────────
    logo.style.display = 'none';
    startPlayer(pin, root);
} else {
    // ── Mode hôte caché (mobile seulement) ────────────────────────────────────
    const isMobile = window.innerWidth <= 768;

    if (!isMobile) {
        // Sur desktop : rien de visible — page blanche, accès non prévu.
        logo.style.display = 'none';
        root.innerHTML = '';
    } else {
        // Le logo est déjà visible (dans le HTML). On écoute les taps.
        let tapCount = 0;
        let tapTimer: ReturnType<typeof setTimeout> | null = null;

        logo.addEventListener('click', () => {
            tapCount++;
            if (tapCount === 1) {
                tapTimer = setTimeout(() => {
                    tapCount = 0;
                }, 3000);
            }
            if (tapCount >= 5) {
                if (tapTimer) clearTimeout(tapTimer);
                tapCount = 0;
                showCodeInput();
            }
        });
    }
}

function showCodeInput(): void {
    // Le logo reste visible mais on injecte le formulaire de code en dessous.
    root.innerHTML = `
        <div class="quiz-card quiz-host-unlock">
            <h3><i class="fas fa-lock"></i> Accès hôte</h3>
            <form id="code-form">
                <input
                    type="password"
                    id="host-code-input"
                    class="quiz-input"
                    placeholder="Code hôte"
                    autocomplete="off"
                    required
                >
                <button type="submit" class="quiz-submit-btn">
                    <i class="fas fa-unlock"></i> Valider
                </button>
            </form>
            <div id="code-error" class="quiz-host-error" style="display:none;"></div>
        </div>
    `;

    (root.querySelector<HTMLInputElement>('#host-code-input'))?.focus();

    root.querySelector<HTMLFormElement>('#code-form')!.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = (root.querySelector<HTMLInputElement>('#host-code-input')!).value;
        const errEl = root.querySelector<HTMLElement>('#code-error')!;
        errEl.style.display = 'none';

        try {
            const resp = await fetch('/api/quiz/host-auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code }),
            });
            if (!resp.ok) {
                const data = await resp.json().catch(() => ({}));
                errEl.textContent = (data as any).detail || 'Code incorrect';
                errEl.style.display = 'block';
                return;
            }
            const { token } = await resp.json();
            // Succès : masquer le logo et démarrer l'écran hôte.
            logo.style.display = 'none';
            startHost(token as string, root);
        } catch (err: any) {
            errEl.textContent = err.message || 'Erreur réseau';
            errEl.style.display = 'block';
        }
    });
}

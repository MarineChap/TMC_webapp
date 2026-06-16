import{G as y}from"./ws-CgJk7aho.js";const f=[{label:"▲",cls:"quiz-btn-triangle"},{label:"◆",cls:"quiz-btn-diamond"},{label:"●",cls:"quiz-btn-circle"},{label:"■",cls:"quiz-btn-square"}];function x(t,e){e.innerHTML="",S(t,e)}function S(t,e){e.innerHTML=`
        <div class="quiz-card quiz-pseudo-form">
            <div class="quiz-pin-badge">PIN : <strong>${t}</strong></div>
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
    `,e.querySelector("#pseudo-form").addEventListener("submit",s=>{s.preventDefault();const n=e.querySelector("#pseudo-input").value.trim();n&&k(t,n,e)}),e.querySelector("#pseudo-input")?.focus()}function k(t,e,i){const s=new y;s.onOpen=()=>{s.send("join",{pin:t,pseudo:e})},s.on("error",n=>{H(i,n.message||"Erreur de connexion.")}),s.on("joined",n=>{L(i,n.pseudo,n.total)}),s.on("question",n=>{M(i,n,s)}),s.on("answer_ack",()=>{i.querySelectorAll(".quiz-answer-btn").forEach(a=>{a.disabled=!0,a.classList.add("quiz-btn-locked")});const n=i.querySelector(".quiz-answer-hint");n&&(n.textContent="Réponse enregistrée — attends les résultats !")}),s.on("reveal",n=>{T(i,n)}),s.on("podium",n=>{E(i,n.leaderboard),s.close()})}function L(t,e,i){t.innerHTML=`
        <div class="quiz-card quiz-waiting">
            <div class="quiz-spinner"></div>
            <h2>Bienvenue, <span class="quiz-pseudo">${e}</span> !</h2>
            <p>Quiz de <strong>${i}</strong> question${i>1?"s":""}.</p>
            <p class="quiz-muted">En attente du lancement par l'hôte…</p>
        </div>
    `}function M(t,e,i,s){const{index:n,total:a,question:r,choices:l,durationMs:c}=e,u=Date.now();t.innerHTML=`
        <div class="quiz-question-screen">
            <div class="quiz-question-header">
                <span class="quiz-question-counter">${n+1} / ${a}</span>
                <div class="quiz-timer-ring">
                    <svg viewBox="0 0 36 36" class="quiz-timer-svg">
                        <circle class="quiz-timer-bg" cx="18" cy="18" r="15.9"/>
                        <circle class="quiz-timer-arc" cx="18" cy="18" r="15.9" id="timer-arc"/>
                    </svg>
                    <span class="quiz-timer-label" id="timer-label"></span>
                </div>
            </div>
            <div class="quiz-question-text">${r}</div>
            <div class="quiz-answers-grid">
                ${l.map((o,d)=>`
                    <button class="quiz-answer-btn ${f[d].cls}" data-idx="${d}">
                        <span class="quiz-answer-shape">${f[d].label}</span>
                        <span class="quiz-answer-text">${o}</span>
                    </button>
                `).join("")}
            </div>
            <div class="quiz-answer-hint"></div>
        </div>
    `;const v=t.querySelector("#timer-arc"),z=t.querySelector("#timer-label"),m=2*Math.PI*15.9;v.style.strokeDasharray=`${m}`;const q=()=>{const o=Date.now()-u,d=Math.max(0,1-o/c);v.style.strokeDashoffset=String(m*(1-d));const w=Math.ceil((c-o)/1e3);z.textContent=String(Math.max(0,w)),d>0&&requestAnimationFrame(q)};requestAnimationFrame(q),t.querySelectorAll(".quiz-answer-btn").forEach(o=>{o.addEventListener("click",()=>{if(o.disabled)return;const d=Number(o.dataset.idx);i.send("answer",{idx:d,ts:Date.now()})})})}function T(t,e){const{correctIndex:i,yourCorrect:s,yourPoints:n,yourScore:a,explanation:r,leaderboard:l}=e,c=l||[];c.length>0&&c[0].rank,t.innerHTML=`
        <div class="quiz-card quiz-reveal">
            <div class="quiz-reveal-result ${s?"quiz-correct":"quiz-wrong"}">
                ${s?`<i class="fas fa-check-circle"></i> Bonne réponse ! <strong>+${n} pts</strong>`:'<i class="fas fa-times-circle"></i> Raté…'}
            </div>
            <div class="quiz-score-badge">Score : <strong>${a??0}</strong></div>
            ${r?`<div class="quiz-explanation">${r}</div>`:""}
            <div class="quiz-leaderboard-mini">
                <h3>Classement</h3>
                <ol class="quiz-lb-list">
                    ${c.slice(0,5).map(u=>`
                        <li class="quiz-lb-row">
                            <span class="quiz-lb-rank">#${u.rank}</span>
                            <span class="quiz-lb-pseudo">${u.pseudo}</span>
                            <span class="quiz-lb-score">${u.score}</span>
                        </li>
                    `).join("")}
                </ol>
            </div>
            <p class="quiz-muted">En attente de la prochaine question…</p>
        </div>
    `}function E(t,e){const i=e.slice(0,3),s=[i[1],i[0],i[2]].filter(Boolean);t.innerHTML=`
        <div class="quiz-card quiz-podium">
            <h2><i class="fas fa-trophy"></i> Podium final</h2>
            <div class="quiz-podium-row">
                ${s.map(n=>`
                    <div class="quiz-podium-step quiz-podium-rank${n.rank}">
                        <div class="quiz-podium-pseudo">${n.pseudo}</div>
                        <div class="quiz-podium-score">${n.score} pts</div>
                        <div class="quiz-podium-place">${n.rank}</div>
                    </div>
                `).join("")}
            </div>
            ${e.length>3?`
                <ol class="quiz-lb-list quiz-lb-rest">
                    ${e.slice(3).map(n=>`
                        <li class="quiz-lb-row">
                            <span class="quiz-lb-rank">#${n.rank}</span>
                            <span class="quiz-lb-pseudo">${n.pseudo}</span>
                            <span class="quiz-lb-score">${n.score}</span>
                        </li>
                    `).join("")}
                </ol>
            `:""}
        </div>
    `}function H(t,e){t.innerHTML=`
        <div class="quiz-card quiz-error">
            <i class="fas fa-exclamation-triangle"></i>
            <p>${e}</p>
            <button class="quiz-submit-btn" onclick="location.reload()">Recommencer</button>
        </div>
    `}function j(t,e){e.innerHTML="",$(t,e)}function $(t,e){e.innerHTML=`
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
    `,e.querySelector("#gen-form").addEventListener("submit",async i=>{i.preventDefault();const s=e.querySelector("#theme").value.trim(),n=Number(e.querySelector("#numq").value)||5,a=e.querySelector("#diff").value,r=e.querySelector("#gen-btn");r.disabled=!0,r.innerHTML='<i class="fas fa-spinner fa-spin"></i> Génération via IA… (quelques secondes)';try{const l=await fetch("/api/quiz/generate",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${t}`},body:JSON.stringify({theme:s,numQuestions:n,difficulty:a})});if(!l.ok){const u=await l.json().catch(()=>({}));throw new Error(u.detail||`Erreur ${l.status}`)}const{quiz:c}=await l.json();C(t,c,e)}catch(l){r.disabled=!1,r.innerHTML='<i class="fas fa-magic"></i> Générer via IA',g(e,l.message||String(l))}})}function C(t,e,i){i.innerHTML=`
        <div class="quiz-card quiz-review">
            <h2><i class="fas fa-list-check"></i> Quiz généré (${e.length} questions)</h2>
            <div class="quiz-review-list">
                ${e.map((s,n)=>`
                    <details class="quiz-review-item">
                        <summary>Q${n+1} : ${s.question}</summary>
                        <ul class="quiz-review-choices">
                            ${s.choices.map((a,r)=>`
                                <li class="${r===s.correctIndex?"quiz-correct-choice":""}">
                                    ${r===s.correctIndex?"✓ ":""}${a}
                                </li>
                            `).join("")}
                        </ul>
                        <p class="quiz-review-explanation"><em>${s.explanation}</em></p>
                    </details>
                `).join("")}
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
    `,i.querySelector("#regen-btn").addEventListener("click",()=>{$(t,i)}),i.querySelector("#create-btn").addEventListener("click",()=>{P(t,e,i)})}function P(t,e,i){const s=new y;s.onOpen=()=>{s.send("create",{token:t,quiz:e})},s.on("error",n=>{g(i,n.message||"Erreur WS")}),s.on("game_created",n=>{D(i,n.pin,s)}),s.on("lobby_update",n=>{const a=n.players||[],r=i.querySelector("#lobby-players");r&&(r.innerHTML=a.length===0?'<li class="quiz-muted">En attente de joueurs…</li>':a.map(u=>`<li><i class="fas fa-user"></i> ${u.pseudo}</li>`).join(""));const l=i.querySelector("#player-count");l&&(l.textContent=String(a.length));const c=i.querySelector("#start-btn");c&&(c.disabled=a.length===0)}),s.on("question",n=>{I(i,n,s)}),s.on("reveal",n=>{A(i,n,s)}),s.on("podium",n=>{R(i,n.leaderboard,s)})}function D(t,e,i){t.innerHTML=`
        <div class="quiz-card quiz-lobby">
            <h2><i class="fas fa-door-open"></i> Salle d'attente</h2>
            <div class="quiz-pin-display">
                <span class="quiz-pin-label">PIN</span>
                <span class="quiz-pin-number">${e}</span>
            </div>
            <p class="quiz-muted">Joueurs connectés : <span id="player-count">0</span></p>
            <ul class="quiz-players-list" id="lobby-players">
                <li class="quiz-muted">En attente de joueurs…</li>
            </ul>
            <button class="quiz-submit-btn" id="start-btn" disabled>
                <i class="fas fa-play"></i> Démarrer la partie
            </button>
        </div>
    `,t.querySelector("#start-btn").addEventListener("click",()=>{i.send("start")})}function I(t,e,i){const{index:s,total:n,question:a,choices:r,durationMs:l}=e,c=Date.now();t.innerHTML=`
        <div class="quiz-card quiz-host-question">
            <div class="quiz-question-header">
                <span class="quiz-question-counter">Q${s+1} / ${n}</span>
                <div class="quiz-timer-ring">
                    <svg viewBox="0 0 36 36" class="quiz-timer-svg">
                        <circle class="quiz-timer-bg" cx="18" cy="18" r="15.9"/>
                        <circle class="quiz-timer-arc" cx="18" cy="18" r="15.9" id="timer-arc"/>
                    </svg>
                    <span class="quiz-timer-label" id="timer-label"></span>
                </div>
            </div>
            <div class="quiz-question-text">${a}</div>
            <div class="quiz-choices-preview">
                ${r.map((q,o)=>`
                    <div class="quiz-choice-tag quiz-choice-${o}">${q}</div>
                `).join("")}
            </div>
            <div class="quiz-host-actions">
                <button class="quiz-submit-btn" id="reveal-btn">
                    <i class="fas fa-eye"></i> Révéler maintenant
                </button>
            </div>
        </div>
    `;const u=t.querySelector("#timer-arc"),v=t.querySelector("#timer-label"),z=2*Math.PI*15.9;u.style.strokeDasharray=`${z}`;const m=()=>{const q=Date.now()-c,o=Math.max(0,1-q/l);u.style.strokeDashoffset=String(z*(1-o)),v.textContent=String(Math.max(0,Math.ceil((l-q)/1e3))),o>0&&requestAnimationFrame(m)};requestAnimationFrame(m),t.querySelector("#reveal-btn").addEventListener("click",()=>{i.send("next")})}function A(t,e,i){const{correctIndex:s,explanation:n,leaderboard:a,isLast:r}=e,l=a||[];t.innerHTML=`
        <div class="quiz-card quiz-host-reveal">
            <h2><i class="fas fa-check"></i> Réponse correcte : choix ${s+1}</h2>
            ${n?`<p class="quiz-explanation">${n}</p>`:""}
            <div class="quiz-leaderboard-mini">
                <h3>Classement</h3>
                <ol class="quiz-lb-list">
                    ${l.slice(0,5).map(c=>`
                        <li class="quiz-lb-row">
                            <span class="quiz-lb-rank">#${c.rank}</span>
                            <span class="quiz-lb-pseudo">${c.pseudo}</span>
                            <span class="quiz-lb-score">${c.score}</span>
                        </li>
                    `).join("")}
                </ol>
            </div>
            <button class="quiz-submit-btn" id="next-btn">
                ${r?'<i class="fas fa-flag-checkered"></i> Voir le podium':'<i class="fas fa-forward"></i> Question suivante'}
            </button>
        </div>
    `,t.querySelector("#next-btn").addEventListener("click",()=>{i.send("next")})}function R(t,e,i){const s=e.slice(0,3),n=[s[1],s[0],s[2]].filter(Boolean);t.innerHTML=`
        <div class="quiz-card quiz-podium">
            <h2><i class="fas fa-trophy"></i> Podium final</h2>
            <div class="quiz-podium-row">
                ${n.map(a=>`
                    <div class="quiz-podium-step quiz-podium-rank${a.rank}">
                        <div class="quiz-podium-pseudo">${a.pseudo}</div>
                        <div class="quiz-podium-score">${a.score} pts</div>
                        <div class="quiz-podium-place">${a.rank}</div>
                    </div>
                `).join("")}
            </div>
            ${e.length>3?`
                <ol class="quiz-lb-list quiz-lb-rest">
                    ${e.slice(3).map(a=>`
                        <li class="quiz-lb-row">
                            <span class="quiz-lb-rank">#${a.rank}</span>
                            <span class="quiz-lb-pseudo">${a.pseudo}</span>
                            <span class="quiz-lb-score">${a.score}</span>
                        </li>
                    `).join("")}
                </ol>
            `:""}
            <button class="quiz-submit-btn" id="end-btn">
                <i class="fas fa-times"></i> Terminer
            </button>
        </div>
    `,t.querySelector("#end-btn").addEventListener("click",()=>{i.send("end"),i.close(),t.innerHTML='<div class="quiz-card quiz-muted"><p>Partie terminée. Merci !</p></div>'})}function g(t,e){const i=t.querySelector("#host-error");if(i)i.style.display="block",i.textContent=e;else{const s=document.createElement("div");s.className="quiz-host-error",s.textContent=e,t.prepend(s)}}const p=document.getElementById("quiz-root"),b=document.getElementById("quiz-logo"),h=new URLSearchParams(location.search).get("game");if(h)b.style.display="none",x(h,p);else if(!(window.innerWidth<=768))b.style.display="none",p.innerHTML="";else{let e=0,i=null;b.addEventListener("click",()=>{e++,e===1&&(i=setTimeout(()=>{e=0},3e3)),e>=5&&(i&&clearTimeout(i),e=0,B())})}function B(){p.innerHTML=`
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
    `,p.querySelector("#host-code-input")?.focus(),p.querySelector("#code-form").addEventListener("submit",async t=>{t.preventDefault();const e=p.querySelector("#host-code-input").value,i=p.querySelector("#code-error");i.style.display="none";try{const s=await fetch("/api/quiz/host-auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:e})});if(!s.ok){const a=await s.json().catch(()=>({}));i.textContent=a.detail||"Code incorrect",i.style.display="block";return}const{token:n}=await s.json();b.style.display="none",j(n,p)}catch(s){i.textContent=s.message||"Erreur réseau",i.style.display="block"}})}

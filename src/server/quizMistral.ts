import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Détection de racine robuste selon le contexte d'exécution.
// Dev (tsx)   : src/server/quizMistral.ts        → __dirname = src/server      → ../..
// Build (node): dist/server/server/quizMistral.js → __dirname = dist/server/server → ../../..
const PROJECT_ROOT = path.resolve(
    __dirname,
    __dirname.includes(path.join('dist', 'server')) ? '../../..' : '../..'
);
const AGENT_CACHE_FILE = path.join(PROJECT_ROOT, 'data/quiz-agent.json');

const MISTRAL_BASE = 'https://api.mistral.ai/v1';
const MISTRAL_MODEL = 'mistral-medium-2505';

export interface QuizQuestion {
    question: string;
    choices: string[];      // exactement 4
    correctIndex: number;   // 0-3
    explanation: string;
}

export interface GenerateQuizParams {
    theme: string;
    numQuestions: number;
    difficulty?: string;
}

function getApiKey(): string {
    const key = process.env.MISTRAL_API_KEY;
    if (!key) throw new Error('MISTRAL_API_KEY non configuré sur le serveur.');
    return key;
}

function getLibraryId(): string {
    const id = process.env.MISTRAL_LIBRARY_ID;
    if (!id) throw new Error('MISTRAL_LIBRARY_ID non configuré sur le serveur.');
    return id;
}

async function mistralFetch(endpoint: string, body: any): Promise<any> {
    const res = await fetch(`${MISTRAL_BASE}${endpoint}`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${getApiKey()}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json',
        },
        body: JSON.stringify(body),
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Mistral ${endpoint} a échoué (${res.status}): ${text.slice(0, 300)}`);
    }
    return res.json();
}

/**
 * Renvoie l'id de l'agent Quiz, en le créant si besoin.
 * Priorité : env MISTRAL_AGENT_ID → cache data/quiz-agent.json → création.
 */
async function ensureAgent(): Promise<string> {
    if (process.env.MISTRAL_AGENT_ID) return process.env.MISTRAL_AGENT_ID;

    try {
        const cached = JSON.parse(await fs.readFile(AGENT_CACHE_FILE, 'utf-8'));
        if (cached?.agentId) return cached.agentId as string;
    } catch {
        /* pas de cache : on crée l'agent */
    }

    const agent = await mistralFetch('/agents', {
        model: MISTRAL_MODEL,
        name: 'Quiz SDMIS',
        description: 'Génère des QCM de formation à partir des protocoles SDMIS.',
        instructions:
            "Tu es un formateur sapeur-pompier. Utilise exclusivement la bibliothèque de " +
            "protocoles SDMIS fournie pour créer des QCM fidèles, précis et pédagogiques. " +
            "Réponds toujours en français.",
        tools: [{ type: 'document_library', library_ids: [getLibraryId()] }],
        completion_args: { temperature: 0.4 },
    });

    const agentId: string | undefined = agent?.id;
    if (!agentId) throw new Error('Création de l\'agent Mistral : id manquant dans la réponse.');

    try {
        await fs.mkdir(path.dirname(AGENT_CACHE_FILE), { recursive: true });
        await fs.writeFile(AGENT_CACHE_FILE, JSON.stringify({ agentId }, null, 2), 'utf-8');
    } catch (e) {
        console.warn('Impossible de mettre en cache l\'agent quiz :', e);
    }
    return agentId;
}

function buildPrompt({ theme, numQuestions, difficulty }: GenerateQuizParams): string {
    const diff = difficulty ? ` Niveau de difficulté : ${difficulty}.` : '';
    return [
        `Crée un quiz QCM de ${numQuestions} questions sur le thème : « ${theme} ».${diff}`,
        'Fonde-toi uniquement sur les protocoles SDMIS de la bibliothèque.',
        'Réponds EXCLUSIVEMENT avec un tableau JSON valide, sans texte autour, sans bloc de code.',
        'Chaque élément du tableau a exactement cette forme :',
        '{ "question": string, "choices": [string, string, string, string], "correctIndex": number (0-3), "explanation": string }',
        'Les 4 choix doivent être plausibles et distincts. "explanation" justifie brièvement la bonne réponse. Tout est en français.',
    ].join('\n');
}

/**
 * Extrait le texte d'une réponse de l'API conversations de façon tolérante :
 * la forme exacte peut varier, on parcourt donc récursivement les segments
 * texte plutôt que de supposer un chemin unique.
 */
function extractText(payload: any): string {
    if (payload == null) return '';
    if (typeof payload === 'string') return payload;
    if (Array.isArray(payload)) return payload.map(extractText).join('');

    // Champs texte directs les plus courants.
    if (typeof payload.text === 'string') return payload.text;
    if (typeof payload.content === 'string') return payload.content;

    let out = '';
    if (Array.isArray(payload.outputs)) out += extractText(payload.outputs);
    if (Array.isArray(payload.messages)) out += extractText(payload.messages);
    if (Array.isArray(payload.content)) out += extractText(payload.content);
    if (payload.message) out += extractText(payload.message);
    return out;
}

function parseQuiz(raw: string, expected: number): QuizQuestion[] {
    let s = raw.trim();
    // Retirer d'éventuelles fences ```json ... ```
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    // Isoler le tableau JSON si du texte parasite l'entoure.
    const start = s.indexOf('[');
    const end = s.lastIndexOf(']');
    if (start !== -1 && end !== -1 && end > start) {
        s = s.slice(start, end + 1);
    }

    const data = JSON.parse(s);
    if (!Array.isArray(data) || data.length === 0) {
        throw new Error('Le quiz généré n\'est pas un tableau JSON non vide.');
    }

    const questions: QuizQuestion[] = data.map((q: any, i: number) => {
        if (!q || typeof q.question !== 'string' || !Array.isArray(q.choices) || q.choices.length !== 4) {
            throw new Error(`Question ${i} invalide (question/choices manquants ou != 4 choix).`);
        }
        const idx = Number(q.correctIndex);
        if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
            throw new Error(`Question ${i} : correctIndex hors plage (0-3).`);
        }
        return {
            question: String(q.question),
            choices: q.choices.map((c: any) => String(c)),
            correctIndex: idx,
            explanation: typeof q.explanation === 'string' ? q.explanation : '',
        };
    });

    if (questions.length < expected) {
        console.warn(`Quiz généré : ${questions.length}/${expected} questions.`);
    }
    return questions;
}

async function callGenerate(agentId: string, prompt: string): Promise<string> {
    const resp = await mistralFetch('/conversations', {
        agent_id: agentId,
        inputs: prompt,
        stream: false,
    });
    return extractText(resp);
}

/**
 * Génère un quiz validé via l'agent RAG Mistral. 1 retry si le parsing échoue
 * (en renforçant la consigne JSON).
 */
export async function generateQuiz(params: GenerateQuizParams): Promise<QuizQuestion[]> {
    const numQuestions = Math.max(1, Math.min(15, Math.floor(params.numQuestions || 5)));
    const agentId = await ensureAgent();
    const basePrompt = buildPrompt({ ...params, numQuestions });

    try {
        const text = await callGenerate(agentId, basePrompt);
        return parseQuiz(text, numQuestions);
    } catch (firstErr) {
        console.warn('Parsing du quiz échoué, retry :', (firstErr as Error).message);
        const retryPrompt =
            basePrompt +
            '\n\nIMPORTANT : ta réponse précédente était invalide. Renvoie UNIQUEMENT le tableau JSON, ' +
            'rien d\'autre, en commençant par "[" et en terminant par "]".';
        const text = await callGenerate(agentId, retryPrompt);
        return parseQuiz(text, numQuestions);
    }
}

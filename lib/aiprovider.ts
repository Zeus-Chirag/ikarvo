// Resolves which OpenAI-compatible chat provider is in use, and in what order to try its models.
// Kept separate from lib/ai.ts and lib/env.ts so both can import it without a cycle.
import { envValue } from '@/lib/envcore';

export const DEFAULT_OPENROUTER = 'https://openrouter.ai/api/v1';
export const DEFAULT_INCEPTION = 'https://api.inceptionlabs.ai/v1';
/** Mercury ships a small, fast chain: strong reasoner first, then cheaper fallbacks. */
export const INCEPTION_CHAIN = ['mercury-3', 'mercury-2', 'mercury-coder-small'];
const GEMINI_CHAIN = ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest'];

export type AiProvider = {
  /** Stable id for copy and tests. */
  id: 'openrouter' | 'inception' | 'gemini' | 'openai-compatible';
  /** Human name shown in Settings and /api/status. */
  name: string;
  /** Base URL, no trailing slash. */
  base: string;
  key: string;
  /** Primary model first, then fallbacks, de-duplicated. */
  chain: string[];
};

const v = (k: string) => (envValue(k) || '').trim();
const csv = (k: string) => v(k).split(',').map(s => s.trim()).filter(Boolean);
const trimBase = (s: string) => s.replace(/\/+$/, '');
const dedupe = (xs: string[]) => xs.filter((x, i, a) => x && a.indexOf(x) === i);

/** Gemini's OpenAI-compatible endpoint only knows bare gemini-* ids: strip "google/" and drop other vendors' ids. */
export function normModel(model: string | undefined, gemini: boolean) {
  const m = (model || '').trim();
  if (!m) return '';
  if (!gemini) return m;
  const id = m.replace(/^(google|models)\//, '');
  return /^gemini-/.test(id) ? id : '';
}

/**
 * Precedence:
 *  1. An explicit `AI_API_KEY` (with optional `AI_BASE_URL`) always wins — this is the documented path.
 *  2. `INCEPTION_API_KEY` (Mercury) — what the hosted app runs on.
 *  3. `GEMINI_API_KEY` — bare Google AI Studio key against the Gemini OpenAI-compatible endpoint.
 * Returns null when nothing is configured, so callers can show a setup message instead of failing cryptically.
 */
export function aiProvider(): AiProvider | null {
  const explicitKey = v('AI_API_KEY');
  const explicitBase = trimBase(v('AI_BASE_URL'));
  const model = v('AI_MODEL');
  const fallbacks = csv('AI_FALLBACK_MODELS');

  if (explicitKey) {
    const gemini = explicitBase.includes('generativelanguage.googleapis.com');
    const chain = [normModel(model, gemini) || (gemini ? 'gemini-2.5-flash' : 'openai/gpt-4o-mini')];
    chain.push(...fallbacks.map(m => normModel(m, gemini)));
    if (gemini) chain.push(...GEMINI_CHAIN);
    return {
      id: gemini ? 'gemini' : explicitBase ? 'openai-compatible' : 'openrouter',
      name: gemini ? 'Google Gemini' : explicitBase ? 'OpenAI-compatible' : 'OpenRouter',
      base: explicitBase || DEFAULT_OPENROUTER,
      key: explicitKey,
      chain: dedupe(chain),
    };
  }

  const inceptionKey = v('INCEPTION_API_KEY');
  if (inceptionKey) {
    return {
      id: 'inception',
      name: v('INCEPTION_DISPLAY_NAME') || 'Inception Mercury',
      base: trimBase(v('INCEPTION_BASE_URL') || DEFAULT_INCEPTION),
      key: inceptionKey,
      chain: dedupe([model || INCEPTION_CHAIN[0], ...fallbacks, ...INCEPTION_CHAIN]),
    };
  }

  const geminiKey = v('GEMINI_API_KEY');
  if (geminiKey) {
    return {
      id: 'gemini',
      name: 'Google Gemini',
      base: 'https://generativelanguage.googleapis.com/v1beta/openai',
      key: geminiKey,
      chain: dedupe([normModel(model, true) || 'gemini-2.5-flash', ...fallbacks.map(m => normModel(m, true)), ...GEMINI_CHAIN]),
    };
  }

  return null;
}

/** Safe summary for /api/status and Settings: provider name and model order, never the key or base URL. */
export function aiSummary() {
  const p = aiProvider();
  if (!p) return null;
  return { provider: p.name, primary: p.chain[0], fallbacks: p.chain.slice(1), chain: p.chain };
}

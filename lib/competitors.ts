/**
 * Competitor discovery: turn live web-search hits into real, verified company domains, then let the model rank
 * only that verified shortlist. Nothing the model names can enter the result unless a live homepage fetch proved
 * the domain exists — so the API can never return an invented competitor as "verified".
 *
 * The logic is dependency-injected (search / fetchHome / model) so it can be unit-tested with plain node and
 * stubs. `serverDeps()` lazily wires the real production adapters (Serper/Brave search, safeFetch, Inception).
 */
export type Hit = { title: string; url: string; snippet: string };
export type Home = { url: string; status: number; title: string; description: string; h1?: string };
export type Candidate = { domain: string; hits: number; titles: string[]; snippets: string[] };
export type Verified = Candidate & { home: Home; name: string };
export type Competitor = { name: string; domain: string; why: string; verified: boolean };
export type Source = 'live search' | 'model';
export type Result = {
  competitors: Competitor[];
  source: Source;
  verified: boolean;
  /** Candidate domains whose homepage we actually fetched. */
  checked: number;
  /** How many of those resolved to a plausible live site. */
  candidates: number;
  modelUsed: boolean;
  engine?: string;
  note?: string;
};
export type Input = { name: string; category?: string; domain?: string; brief?: string };
export type Deps = {
  search: (q: string, n?: number) => Promise<Hit[]>;
  fetchHome: (domain: string) => Promise<Home | null>;
  model: (o: { system: string; user: string; maxTokens?: number; temperature?: number }) => Promise<string>;
  /** Label for the search backend in use (serper, brave, free-web), for diagnostics. */
  engine?: string;
};

/** Directories, social, app stores, review sites and press: useful for context, never a direct competitor. */
const BLOCKED = new Set([
  'reddit.com', 'twitter.com', 'x.com', 'linkedin.com', 'youtube.com', 'youtu.be', 'facebook.com', 'instagram.com', 'tiktok.com', 'pinterest.com',
  'wikipedia.org', 'wikidata.org', 'medium.com', 'substack.com', 'dev.to', 'hashnode.com', 'quora.com', 'stackoverflow.com', 'stackexchange.com', 'news.ycombinator.com', 'ycombinator.com',
  'g2.com', 'capterra.com', 'producthunt.com', 'crunchbase.com', 'getapp.com', 'softwareadvice.com', 'softwaresuggest.com', 'saasworthy.com', 'alternativeto.net', 'slant.co', 'sourceforge.net',
  'github.com', 'gitlab.com', 'bitbucket.org', 'npmjs.com', 'pypi.org', 'apps.apple.com', 'play.google.com', 'amazon.com', 'trustpilot.com', 'glassdoor.com', 'indeed.com', 'upwork.com', 'fiverr.com',
  'techcrunch.com', 'forbes.com', 'nytimes.com', 'wired.com', 'theverge.com', 'gartner.com', 'businessinsider.com', 'bloomberg.com',
]);
/** Hosts where we only exclude our own exact hostname, never the whole platform (ikarvo.vercel.app must not hide vercel.app). */
const SHARED_HOSTS = new Set(['vercel.app', 'netlify.app', 'github.io', 'web.app', 'firebaseapp.com', 'herokuapp.com', 'onrender.com', 'fly.dev', 'pages.dev']);
/** Second-level labels under country TLDs (example.co.uk -> example.co.uk, not co.uk). */
const SECOND_LEVEL = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'co.in', 'net.in', 'org.in', 'co.jp', 'or.jp', 'ne.jp', 'co.kr', 'com.au', 'net.au', 'org.au', 'co.nz',
  'com.br', 'com.mx', 'co.za', 'com.tr', 'com.cn', 'com.sg', 'com.hk', 'com.my', 'co.id', 'co.th', 'com.ph', 'com.vn', 'com.pk', 'com.bd',
  'co.il', 'com.ar', 'com.co', 'com.pe', 'com.tw', 'com.ua', 'co.ke', 'com.ng', 'com.eg',
]);
const BLOG_PATH = /^\/(blog|blogs|articles?|best|best-of|news|posts?|listicles?|reviews?|roundups?)(\/|$)/i;

const clip = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const hostOf = (raw: string): string => {
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    return u.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  } catch { return ''; }
};
/** Registrable domain ("app.vercel.app" -> "vercel.app", "acme.co.uk" -> "acme.co.uk"). */
export function registrableDomain(hostname: string): string {
  const h = hostOf(hostname) || hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (!h || /^\d+(\.\d+){3}$/.test(h)) return '';
  const parts = h.split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const last2 = parts.slice(-2).join('.');
  return SECOND_LEVEL.has(last2) ? parts.slice(-3).join('.') : last2;
}
function blockedHost(host: string): boolean {
  if (!host || !host.includes('.')) return false;
  for (const b of BLOCKED) if (host === b || host.endsWith(`.${b}`)) return true;
  return false;
}
/** A search result URL we are willing to treat as evidence of a company: returns its domain, else null. */
export function companyDomain(raw: string, selfDomain = ''): string | null {
  const host = hostOf(raw);
  if (!host || !host.includes('.') || blockedHost(host)) return null;
  try {
    const path = new URL(raw).pathname;
    if (BLOG_PATH.test(path) || /\.(pdf|xml|rss|atom)$/i.test(path)) return null;
  } catch { return null; }
  const self = hostOf(selfDomain);
  if (self) {
    if (host === self || host.endsWith(`.${self}`) || self.endsWith(`.${host}`)) return null;
    const selfReg = registrableDomain(self);
    if (!SHARED_HOSTS.has(selfReg) && registrableDomain(host) === selfReg) return null;
  }
  const dom = registrableDomain(host);
  return dom && dom.includes('.') ? dom : null;
}
/** Collapse raw hits into one candidate per registrable domain, most-mentioned first. */
export function harvestCandidates(hits: Hit[], selfDomain = '', limit = 24): Candidate[] {
  const byDomain = new Map<string, Candidate>();
  for (const h of hits) {
    const domain = companyDomain(String(h?.url ?? ''), selfDomain);
    if (!domain) continue;
    const c = byDomain.get(domain) ?? { domain, hits: 0, titles: [], snippets: [] };
    c.hits += 1;
    const title = clip(h.title, 140), snippet = clip(h.snippet, 240);
    if (title && !c.titles.includes(title)) c.titles.push(title);
    if (snippet && !c.snippets.includes(snippet)) c.snippets.push(snippet);
    byDomain.set(domain, c);
  }
  return [...byDomain.values()].sort((a, b) => b.hits - a.hits || a.domain.localeCompare(b.domain)).slice(0, limit);
}
/** Search variants that surface "alternatives", competitors and category tools for any product. */
export function searchQueries(name: string, category = ''): string[] {
  const n = clip(name, 80), c = clip(category, 80);
  if (!n) return [];
  const qs = [`${n} alternatives`, `${n} competitors`, `software like ${n}`, c ? `best ${c} tools` : `${n} similar software`, c ? `${c} software` : `${n} comparison`];
  return [...new Set(qs)];
}
/** Pull 4-8 ranked direct competitors out of the model answer. Domains it hallucinates are dropped. */
export function parseModelCompetitors(text: string): { domain: string; name: string; why: string }[] {
  let raw = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) raw = raw.slice(start, end + 1);
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return []; }
  const arr = Array.isArray(data) ? data : (data as { competitors?: unknown })?.competitors;
  if (!Array.isArray(arr)) return [];
  const out: { domain: string; name: string; why: string }[] = [];
  for (const item of arr.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const raw = clip(o.domain ?? o.url ?? o.website, 300);
    const domain = registrableDomain(hostOf(raw) || raw);
    if (!domain || !domain.includes('.')) continue;
    out.push({ domain, name: clip(o.name, 100), why: clip(o.why ?? o.reason, 240) });
  }
  return out;
}
/** Human name from a homepage title ("Acme — AI CMO" -> "Acme"), falling back to the domain label. */
export function displayName(title: string, domain: string): string {
  const t = clip(title, 160);
  const head = t.split(/\s+[|–—]\s+|\s+::\s+/)[0]?.trim() ?? '';
  if (head.length >= 2 && head.length <= 60) return head;
  const label = domain.split('.').slice(0, -1).pop() ?? domain;
  return label.charAt(0).toUpperCase() + label.slice(1);
}
const plausible = (home: Home | null): home is Home => !!home && home.status >= 200 && home.status < 300
  && clip(home.title, 200).length >= 2
  && !/(domain (is )?for sale|buy this domain|parked|coming soon|access denied|attention required|just a moment|403 forbidden|404|page not found)/i.test(home.title);

async function mapLimit<T, R>(xs: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(xs.length); let next = 0;
  const worker = async () => { while (next < xs.length) { const i = next++; out[i] = await fn(xs[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, xs.length) }, worker));
  return out;
}
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p, new Promise<null>(r => setTimeout(() => r(null), ms))]);

function rankPrompt(input: Input, verified: Verified[]) {
  const list = verified.slice(0, 16).map((v, i) => `${i + 1}. ${v.domain} — ${clip(v.home.title, 90)}${v.home.description ? ` — ${clip(v.home.description, 120)}` : ''}`).join('\n');
  const system = `You are a competitive analyst. From the VERIFIED candidate list, pick the 4-8 that most directly compete with the product and say why in one concrete line each. Rules: use only domains from the list - never invent or add a company; "why" names the shared buyer and shared job, max 140 chars; drop companies that are only loosely similar. Return strict JSON only: {"competitors":[{"domain":string,"name":string,"why":string}]}. Be specific and plain; no hype.`;
  const user = `Product: ${clip(input.name, 100)}${input.category ? ` (${clip(input.category, 100)})` : ''}${input.domain ? ` — site: ${clip(input.domain, 200)}` : ''}\n${input.brief ? `What it does: ${clip(input.brief, 700)}\n` : ''}\nVERIFIED CANDIDATES:\n${list}\n\nReturn 4-8 ranked direct competitors, all domains from the list above.`;
  return { system, user };
}
const heuristicWhy = (v: Verified) => clip(v.home.description || v.home.title || `${v.domain} appears alongside ${v.name} in live search results.`, 200);

function merge(ranked: { domain: string; name: string; why: string }[], verified: Verified[], min = 4, max = 8): Competitor[] {
  const byDomain = new Map(verified.map(v => [v.domain, v]));
  const used = new Set<string>(); const out: Competitor[] = [];
  for (const r of ranked) {
    const v = byDomain.get(r.domain);
    if (!v || used.has(v.domain)) continue;
    used.add(v.domain);
    out.push({ name: clip(r.name, 80) || v.name, domain: v.domain, why: clip(r.why, 220) || heuristicWhy(v), verified: true });
    if (out.length >= max) break;
  }
  const target = Math.min(max, Math.max(Math.min(min, verified.length), out.length));
  for (const v of verified) {
    if (out.length >= target) break;
    if (used.has(v.domain)) continue;
    used.add(v.domain);
    out.push({ name: v.name, domain: v.domain, why: heuristicWhy(v), verified: true });
  }
  return out;
}

async function modelOnly(input: Input, hits: Hit[], self: string, deps: Deps): Promise<Competitor[]> {
  const seen = hits.slice(0, 24).map(h => `- ${clip(h.title, 100)} | ${clip(h.url, 140)} | ${clip(h.snippet, 140)}`).join('\n');
  const system = `You identify real direct competitors. Only name companies you are confident exist, with their real registrable domain (example.com), never a directory, blog, app store or social profile. Never invent a company. Return strict JSON only: {"competitors":[{"name":string,"domain":string,"why":string}]} with 4-8 items, best first; "why" max 140 chars, naming the shared buyer and job. No hype.`;
  const user = `Product: ${clip(input.name, 100)}${input.category ? ` (${clip(input.category, 100)})` : ''}${input.domain ? ` — site: ${clip(input.domain, 200)}` : ''}\n${input.brief ? `What it does: ${clip(input.brief, 700)}\n` : ''}${seen ? `Search results (context only; their domains may be directories or articles):\n${seen.slice(0, 2400)}\n` : ''}\nList 4-8 real, distinct direct competitors.`;
  const text = await deps.model({ system, user, maxTokens: 900, temperature: 0.2 });
  const out: Competitor[] = [];
  for (const c of parseModelCompetitors(text)) {
    if (out.some(x => x.domain === c.domain)) continue;
    if (companyDomain(`https://${c.domain}`, self) === null) continue;
    out.push({ name: c.name || displayName('', c.domain), domain: c.domain, why: c.why || `AI suggestion — not verified against a live site.`, verified: false });
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * Discover competitors: live search -> registrable domains (junk filtered, self excluded, deduped) -> homepage
 * verification -> model ranks the verified shortlist only. If nothing verifies, model-only names are returned
 * with verified:false so the caller can label them honestly.
 */
export async function discoverCompetitors(input: Input, deps: Deps): Promise<Result> {
  const name = clip(input.name, 100);
  if (!name) throw new Error('Need the product name (write the strategy brief first).');
  const category = clip(input.category, 100), self = clip(input.domain, 200);
  const queries = searchQueries(name, category);
  const hitLists = await Promise.all(queries.map(q => deps.search(q, 10).catch(() => [])));
  const hits = hitLists.flat();
  const candidates = harvestCandidates(hits, self, 20);
  const fetched = await mapLimit(candidates, 6, async c => {
    const home = await withTimeout(deps.fetchHome(c.domain), 6500).catch(() => null);
    return plausible(home) ? { ...c, home, name: displayName(home.title, c.domain) } : null;
  });
  const verified = fetched.filter((v): v is Verified => !!v);
  const checked = candidates.length;

  if (verified.length) {
    let ranked: { domain: string; name: string; why: string }[] = []; let modelUsed = false;
    try {
      const { system, user } = rankPrompt({ ...input, name, category, domain: self }, verified);
      const text = await deps.model({ system, user, maxTokens: 900, temperature: 0.2 });
      ranked = parseModelCompetitors(text); modelUsed = true;
    } catch { /* ranking is best-effort: verified companies are still returned honestly */ }
    const competitors = merge(ranked, verified);
    return {
      competitors, source: 'live search', verified: true, checked, candidates: verified.length, modelUsed, engine: deps.engine,
      ...(ranked.length ? {} : { note: 'Search verified these companies live; AI ranking was unavailable, so they are ordered by search prominence.' }),
    };
  }

  const competitors = await modelOnly({ ...input, name, category, domain: self }, hits, self, deps);
  return {
    competitors, source: 'model', verified: false, checked, candidates: 0, modelUsed: true, engine: deps.engine,
    note: 'Live search found no verifiable company homepages. These are AI suggestions - confirm each before relying on them.',
  };
}

/** Production adapters: Serper/Brave/free search, SSRF-safe homepage fetch, Inception/OpenRouter/Gemini chat. */
export async function serverDeps(): Promise<Deps> {
  const [{ webSearch, searchSource }, site, ai] = await Promise.all([import('@/lib/search'), import('@/lib/site'), import('@/lib/ai')]);
  const engine = searchSource();
  return {
    search: (q, n = 10) => webSearch(q, n),
    engine,
    fetchHome: async (domain: string) => {
      try {
        const { res, url } = await site.safeFetch(site.normalizeUrl(`https://${domain}`), 6000, 2);
        if (!res.ok) return null;
        const html = (await res.text()).slice(0, 400_000);
        const clean = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d))).replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
        const meta = (key: string) => html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]*>`, 'i'))?.[0].match(/content=["']([^"']*)/i)?.[1] ?? '';
        return {
          url: url.toString(), status: res.status,
          title: clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ''),
          description: clean(meta('description') || meta('og:description')),
          h1: clean(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? ''),
        };
      } catch { return null; }
    },
    model: async (o) => (await ai.chat({ json: true, system: o.system, user: o.user, maxTokens: o.maxTokens ?? 900, temperature: o.temperature ?? 0.2 })).content,
  };
}

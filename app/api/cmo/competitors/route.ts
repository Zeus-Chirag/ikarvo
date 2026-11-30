import { NextResponse } from 'next/server';
import { requireActor, consumeQuota } from '@/lib/auth';
import { AiError } from '@/lib/ai';
import { refund } from '@/lib/credits';
import { aiProvider } from '@/lib/aiprovider';
import { briefText } from '@/lib/growth';
import { fail, readJson, str } from '@/lib/http';
import { discoverCompetitors, serverDeps } from '@/lib/competitors';
export const runtime = 'nodejs';
export const maxDuration = 60;
/**
 * Auto-find competitors. Candidates come from live search, are resolved to real company domains and verified by
 * fetching their homepage; the model only ranks that verified shortlist. If nothing verifies, model-only names are
 * returned with verified:false, never presented as confirmed.
 */
export async function POST(req: Request) {
  const actor = await requireActor(); if (actor instanceof NextResponse) return actor;
  const b = await readJson(req);
  const name = str(b?.name, 100), category = str(b?.category, 100);
  const domain = str(b?.domain, 200).replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  if (!name) return fail(400, 'Need the product name (write the strategy brief first).');
  if (!aiProvider()) return fail(503, 'Finding competitors needs an AI provider.', ['AI_API_KEY or INCEPTION_API_KEY']);
  const limited = await consumeQuota(actor, 30, 'competitors'); if (limited) return limited;
  try {
    const result = await discoverCompetitors({ name, category, domain, brief: briefText(b?.brief) }, await serverDeps());
    if (!result.competitors.length) {
      if (result.modelUsed) await refund(actor, 'competitors');
      return fail(422, 'No verifiable competitors found. Search returned only directories or articles — try a more specific category, or add a competitor manually.');
    }
    if (!result.modelUsed) await refund(actor, 'competitors');
    return NextResponse.json(result);
  } catch (e) {
    await refund(actor, 'competitors');
    const err = e instanceof AiError ? e : new AiError(e instanceof Error ? e.message : String(e));
    return fail(err.status, err.message);
  }
}

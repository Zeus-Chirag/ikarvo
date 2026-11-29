import { NextResponse } from 'next/server';
import { featureStatus } from '@/lib/env';
import { sanitize } from '@/lib/publicStatus';
import { aiHealth } from '@/lib/aiprovider';
export const dynamic = 'force-dynamic';
// Reports which features are available. Only booleans are meaningful; configuration details are stripped.
// When AI is configured we also report (cached, 5 min) which model actually answered, so "configured" can be
// distinguished from "reachable" without the caller spending credits.
export async function GET() {
  const status = featureStatus();
  if (status.ai.ok) {
    const health = await aiHealth();
    status.ai.answering = health.answering;
    status.ai.answeringAt = health.answeringAt;
  }
  return NextResponse.json(sanitize(status));
}

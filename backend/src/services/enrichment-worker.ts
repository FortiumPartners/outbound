import { prisma } from '../lib/prisma.js';
import { getRecommendationEngine } from './recommendation-engine.js';
import { buildOpportunityContext } from './signal-enrichment.js';
import type { Prisma } from '@prisma/client';

/**
 * Enriches a signal with recommendation data.
 * Called asynchronously after signal creation.
 *
 * This worker:
 * 1. Fetches the signal by ID
 * 2. Validates it's still in 'pending' status (skip if already processed)
 * 3. Builds an OpportunityContext from the signal payload
 * 4. Generates a strategic recommendation using the recommendation engine
 * 5. Updates the signal with status='ready' and stores the recommendation
 *
 * Errors are logged but not thrown - the signal remains in 'pending' status
 * for manual retry if enrichment fails.
 */
/** Generate a signal's recommendation as plain JSON (the engine's Dates serialised). Throws on failure. */
export async function buildRecommendationJson(
  signal: Parameters<typeof buildOpportunityContext>[0],
): Promise<Prisma.InputJsonValue> {
  const recommendation = await getRecommendationEngine().generateRecommendation(buildOpportunityContext(signal));
  return JSON.parse(JSON.stringify(recommendation)) as Prisma.InputJsonValue;
}

export async function enrichSignal(signalId: string): Promise<void> {
  try {
    const signal = await prisma.signal.findUnique({ where: { id: signalId } });
    if (!signal) {
      console.error(`[enrichment-worker] Signal ${signalId} not found for enrichment`);
      return;
    }

    if (signal.status !== 'pending') {
      console.log(`[enrichment-worker] Signal ${signalId} already processed (status: ${signal.status})`);
      return;
    }

    console.log(`[enrichment-worker] Starting enrichment for signal ${signalId}...`);

    const recommendationJson = await buildRecommendationJson(signal);

    // Conditional on the signal still being pending: a re-enrich (POST /:id/enrich), a push or an
    // archive that finished while this ran wins, and is never reset to ready or overwritten.
    const { count } = await prisma.signal.updateMany({
      where: { id: signalId, status: 'pending' },
      data: {
        status: 'ready',
        recommendation: recommendationJson,
      },
    });

    if (count === 0) {
      console.log(`[enrichment-worker] Signal ${signalId} changed during enrichment; result discarded`);
      return;
    }
    console.log(`[enrichment-worker] Signal ${signalId} enriched successfully`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[enrichment-worker] ENRICHMENT FAILED signalId=${signalId} status=left_pending error=${message}`);
    if (error instanceof Error && error.stack) console.error(error.stack);
    // Leave as pending - the daily digest counts these so a failed day is visible
  }
}

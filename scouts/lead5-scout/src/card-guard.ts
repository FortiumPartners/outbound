/**
 * Guards for the click-through loop (issue #19).
 *
 * Lead5 cards can land on the wrong detail page (a text-prefix click matched
 * another card, or the page was read before navigation finished). Reading
 * contacts from the wrong page attaches another company's people to a signal.
 * These pure functions decide whether a detail page may be trusted.
 */

export type GuardResult = { ok: true } | { ok: false; reason: string };

const COMPANY_SUFFIXES = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|plc|gmbh|holdings|group)\b/g;

export function normalizeCompany(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(COMPANY_SUFFIXES, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalized with all whitespace removed, so "Weave Communications" matches textContent that glued "WeaveCommunications". */
function compact(name: string): string {
  return normalizeCompany(name).replace(/\s+/g, '');
}

/**
 * Tracks detail URLs per run. check() asks whether a URL may be processed;
 * accept() records it once the page has passed every guard. A card rejected
 * for any other reason must not poison its URL, or the correct card for that
 * page would later be dropped as a duplicate.
 * (Unchanged-URL detection is done by page.waitForURL in main.ts, which
 * throws when the URL never leaves the list page.)
 */
export class UrlTracker {
  private readonly seen = new Set<string>();

  check(detailUrl: string): GuardResult {
    if (!detailUrl.includes('ArticleDetails')) return { ok: false, reason: 'not-detail-page' };
    if (this.seen.has(detailUrl)) return { ok: false, reason: 'duplicate-url' };
    return { ok: true };
  }

  accept(detailUrl: string): void {
    this.seen.add(detailUrl);
  }
}

/**
 * The detail page must be about the card's company. Compares the parsed detail
 * company when present, otherwise looks for the card company in the page text.
 * An unknown card company cannot be verified and passes.
 */
export function checkCompanyMatch(
  cardCompany: string,
  detailCompany: string | undefined,
  detailText?: string
): GuardResult {
  const card = compact(cardCompany);
  if (!card) return { ok: true };

  const detail = compact(detailCompany ?? '');
  if (detail === card) return { ok: true };
  // A parsed name that contains the card name, or is contained by it, names a
  // different company ("Acme" vs "Acme Health Systems"). The page text would
  // contain "Acme" either way, so it cannot settle it: reject.
  if (detail && (detail.includes(card) || card.includes(detail))) {
    return { ok: false, reason: 'company-mismatch' };
  }

  // The parsed company can be wrong (loose regex), so consult the page text before rejecting.
  if (detailText) {
    return compact(detailText).includes(card) ? { ok: true } : { ok: false, reason: 'company-mismatch' };
  }

  // Nothing to compare against when the parsed company is absent; a wrong parsed company with no text is a mismatch.
  return detail ? { ok: false, reason: 'company-mismatch' } : { ok: true };
}

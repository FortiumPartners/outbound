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

/** The detail URL must be a new ArticleDetails page: changed since the previous card and unseen this run. */
export function checkDetailUrl(
  detailUrl: string,
  previousUrl: string | null,
  seenUrls: ReadonlySet<string>
): GuardResult {
  if (!detailUrl.includes('ArticleDetails')) return { ok: false, reason: 'not-detail-page' };
  if (previousUrl !== null && detailUrl === previousUrl) return { ok: false, reason: 'url-unchanged' };
  if (seenUrls.has(detailUrl)) return { ok: false, reason: 'duplicate-url' };
  return { ok: true };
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
  const card = normalizeCompany(cardCompany);
  if (!card) return { ok: true };

  const detail = normalizeCompany(detailCompany ?? '');
  if (detail) {
    return detail.includes(card) || card.includes(detail)
      ? { ok: true }
      : { ok: false, reason: 'company-mismatch' };
  }

  if (detailText) {
    return normalizeCompany(detailText).includes(card)
      ? { ok: true }
      : { ok: false, reason: 'company-mismatch' };
  }

  return { ok: true };
}

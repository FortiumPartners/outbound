/**
 * Company-name parsing for Lead5 cards (issue #37).
 *
 * Lead5 titles name the company in a few fixed shapes:
 *   "CTO Opening at iCIMS, Inc"            -> "iCIMS, Inc"
 *   "CTO Vacancy at 66degrees"             -> "66degrees"
 *   "Potential CIO Opportunity with Elite Consulting Partners" -> "Elite Consulting Partners"
 *   "Foot Locker Seeks CTO"                -> "Foot Locker"
 *   "Acme Corp CIO Vacancy"                -> "Acme Corp"
 * When unsure, every parser returns '' so the caller can try the next source.
 * An empty card company is unverifiable but harmless; a wrong one gets the card
 * skipped by the guard or posted under the wrong name.
 */

const ROLE = String.raw`(?:CIO|CTO|CFO|CEO|CISO|CDO|COO|Chief|VP|Vice|Director|President|Head)`;

/** Words that describe the role or posting, never a company. Any of them in a leading prefix rejects it. */
const DESCRIPTOR_WORDS = new Set([
  'potential', 'new', 'interim', 'urgent', 'open', 'opening', 'seeking', 'confidential', 'senior',
  'acting', 'fractional', 'executive', 'global', 'pe-backed', 'part-time', 'full-time', 'temporary',
  'role', 'position', 'vacancy', 'opportunity', 'search',
]);

/** Detail-page section headings and placeholders that a loose parse can mistake for a company. */
const NOT_A_COMPANY = new Set([
  'executive moves', 'related opportunities', 'pe contacts', 'contacts', 'summary',
  'company', 'overview', 'details', 'unknown', 'unknown company',
]);

/**
 * Cut trailing qualifiers off an "at X" / "with X" capture: "Acme Corp - Boston", "Acme as Interim".
 * Case-sensitive on purpose: a capitalised "In" / "To" belongs to a name ("Jack In The Box").
 */
function trimQualifiers(s: string): string {
  return s.split(/\s+(?:-|–|—|as|for|in|to|by|[Ss]eeks?|[Hh]iring)\s+|\s*[(\n|]/)[0].trim();
}

export function extractCompanyFromTitle(rawTitle: string): string {
  const title = rawTitle.replace(/\s+by\s+Lead5[\s\S]*$/i, '').trim();

  const atWith = title.match(/\b(?:at|with)\s+([A-Za-z0-9][^\n]*)$/i);
  if (atWith) return plausibleOrEmpty(trimQualifiers(atWith[1]));

  const seeks = title.match(/^(.+?)\s+(?:Seeks|Seeking|Is Hiring|Hiring|Searching for|Looking for)\b/i);
  if (seeks) return plausibleOrEmpty(seeks[1].trim());

  const leading = title.match(new RegExp(String.raw`^([A-Za-z0-9][\w\s&.',-]*?)\s+${ROLE}\b`, 'i'));
  if (leading) {
    const prefix = leading[1].trim();
    const hasDescriptor = prefix.toLowerCase().split(/\s+/).some((w) => DESCRIPTOR_WORDS.has(w));
    if (!hasDescriptor) return plausibleOrEmpty(prefix);
  }

  return '';
}

/**
 * Card company: the title first, then the card-text patterns. Every result is
 * checked with isPlausibleCompany, so a descriptor ("Potential") is never returned.
 */
export function extractCompanyFromCard(title: string, cardText: string): string {
  const fromTitle = extractCompanyFromTitle(title);
  if (fromTitle) return fromTitle;

  // "at CompanyName by Lead5" in card text
  const cardAt = cardText.match(/\bat\s+([A-Za-z0-9][^,\n]+?)\s+by\s+Lead5/i);
  if (cardAt && isPlausibleCompany(trimQualifiers(cardAt[1]))) return trimQualifiers(cardAt[1]);

  // "Name Metro: City": take the text before Metro, drop any role/posting words, and keep it only if plausible
  const beforeMetro = cardText.match(/([A-Z][a-zA-Z0-9\s&.',-]+?)\s+Metro:\s*[A-Za-z]/);
  if (beforeMetro && beforeMetro[1].length < 80) {
    const name = beforeMetro[1].replace(new RegExp(String.raw`\s*\b${ROLE}\b.*$`, 'i'), '').trim();
    const hasDescriptor = name.toLowerCase().split(/\s+/).some((w) => DESCRIPTOR_WORDS.has(w));
    if (!hasDescriptor && isPlausibleCompany(name)) return name;
  }

  return '';
}

function plausibleOrEmpty(name: string): string {
  return isPlausibleCompany(name) ? name : '';
}

/** False for section headings, descriptors, placeholders and empty strings. */
export function isPlausibleCompany(name: string | undefined): name is string {
  if (!name) return false;
  const n = name.trim().toLowerCase();
  return n.length > 1 && !NOT_A_COMPANY.has(n) && !DESCRIPTOR_WORDS.has(n);
}

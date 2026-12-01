/**
 * Company-name parsing for Lead5 job titles (issue #37).
 *
 * Lead5 titles name the company in a few fixed shapes:
 *   "CTO Opening at iCIMS, Inc"            -> "iCIMS, Inc"
 *   "CTO Vacancy at 66degrees"             -> "66degrees"
 *   "Potential CIO Opportunity with Elite Consulting Partners" -> "Elite Consulting Partners"
 *   "Foot Locker Seeks CTO"                -> "Foot Locker"
 *   "Acme Corp CIO Vacancy"                -> "Acme Corp"
 */

const ROLE = String.raw`(?:CIO|CTO|CFO|CEO|CISO|CDO|COO|Chief|VP|Vice|Director|President|Head)`;

/** Words that open a title but are never a company. */
const TITLE_WORDS = /^(potential|new|interim|urgent|open|opening|seeking|confidential)$/i;

/** Detail-page section headings and labels that a loose parse can mistake for a company. */
const NOT_A_COMPANY = new Set([
  'executive moves', 'related opportunities', 'pe contacts', 'contacts', 'summary',
  'company', 'overview', 'details', 'potential', 'unknown', 'unknown company',
]);

export function extractCompanyFromTitle(rawTitle: string): string {
  const title = rawTitle.replace(/\s+by\s+Lead5.*$/i, '').trim();

  const atWith = title.match(/\b(?:at|with)\s+([A-Za-z0-9].*)$/i);
  if (atWith) return atWith[1].trim();

  const seeks = title.match(/^(.+?)\s+(?:Seeks|Seeking|Is Hiring|Hiring|Searching for|Looking for)\b/i);
  if (seeks) return seeks[1].trim();

  const leading = title.match(new RegExp(String.raw`^([A-Za-z0-9][\w\s&.',-]*?)\s+${ROLE}\b`, 'i'));
  if (leading && !TITLE_WORDS.test(leading[1].trim())) return leading[1].trim();

  return '';
}

/** False for section headings, title words and empty strings that a detail-page parse can return. */
export function isPlausibleCompany(name: string | undefined): name is string {
  if (!name) return false;
  const n = name.trim().toLowerCase();
  return n.length > 1 && !NOT_A_COMPANY.has(n) && !TITLE_WORDS.test(n);
}

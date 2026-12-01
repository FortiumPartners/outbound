// Run: npm --prefix scouts/lead5-scout test
// Titles are the real Lead5 titles from the 2026-12-01 live run (issue #37),
// plus the shapes /code-review high found wrong on the first version of the fix.
import assert from 'node:assert/strict';
import { extractCompanyFromTitle, extractCompanyFromCard, isPlausibleCompany } from '../src/company-parse.js';

let failed = 0;
let total = 0;
function check(label: string, got: unknown, want: unknown) {
  total++;
  if (got !== want) { failed++; console.log(`FAIL ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
}

const titles: Array<[string, string]> = [
  ['CTO Vacancy at 66degrees', '66degrees'],
  ['Potential CIO Opportunity with Elite Consulting Partners', 'Elite Consulting Partners'],
  ['Foot Locker Seeks CTO', 'Foot Locker'],
  ['Chief Technology Officer Open at Weave Communications, Inc.', 'Weave Communications, Inc.'],
  ['CTO Opening at iCIMS, Inc', 'iCIMS, Inc'],
  ['Potential CIO Opportunity at American Addiction Centers Holdings, Inc.', 'American Addiction Centers Holdings, Inc.'],
  ['Potential CTO Opportunity at Jack In The Box by Lead5', 'Jack In The Box'],
  ['Acme Corp CIO Vacancy', 'Acme Corp'],
  // Unsure → '' (review findings 2 and 3)
  ['Potential CTO Role Opening', ''],
  ['Potential Interim CTO Opening', ''],
  ['PE-backed CIO Vacancy', ''],
  ['Senior Director of IT Opening', ''],
  // Trailing qualifiers are cut (review finding 4)
  ['CTO Opening at Acme Corp - Boston', 'Acme Corp'],
  ['CIO Opportunity at Acme as Interim', 'Acme'],
];
for (const [title, want] of titles) check(`title "${title}"`, extractCompanyFromTitle(title), want);

// Full card chain: the card-text fallback must never return a descriptor (review finding 1)
check('card chain "Potential CTO Role Opening"',
  extractCompanyFromCard('Potential CTO Role Opening', 'Potential CTO Role Opening Metro: Boston Posted: Dec 1, 2026'), '');
check('card chain Metro fallback',
  extractCompanyFromCard('Interim CIO Needed', 'Globex Corporation Metro: Dallas Posted: Dec 1, 2026'), 'Globex Corporation');
check('card chain "at X by Lead5" in card text',
  extractCompanyFromCard('Interim CIO Needed', 'New post at Initech by Lead5 Metro: Austin'), 'Initech');

for (const bad of ['Executive Moves', 'Potential', '', undefined, 'Unknown Company']) {
  check(`isPlausibleCompany(${JSON.stringify(bad)})`, isPlausibleCompany(bad), false);
}
assert.ok(isPlausibleCompany('Weave Communications, Inc.'));

console.log(`${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);

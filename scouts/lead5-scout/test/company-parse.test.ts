// Run: npm --prefix scouts/lead5-scout run test:company
// Titles are the real Lead5 titles from the 2026-12-01 live run (issue #37).
import assert from 'node:assert/strict';
import { extractCompanyFromTitle, isPlausibleCompany } from '../src/company-parse.js';

const cases: Array<[string, string]> = [
  ['CTO Vacancy at 66degrees', '66degrees'],
  ['Potential CIO Opportunity with Elite Consulting Partners', 'Elite Consulting Partners'],
  ['Foot Locker Seeks CTO', 'Foot Locker'],
  ['Chief Technology Officer Open at Weave Communications, Inc.', 'Weave Communications, Inc.'],
  ['CTO Opening at iCIMS, Inc', 'iCIMS, Inc'],
  ['Potential CIO Opportunity at American Addiction Centers Holdings, Inc.', 'American Addiction Centers Holdings, Inc.'],
  ['Potential CTO Opportunity at Jack In The Box by Lead5', 'Jack In The Box'],
  ['Acme Corp CIO Vacancy', 'Acme Corp'],
  ['Potential CTO Role Opening', ''],
];

let failed = 0;
for (const [title, want] of cases) {
  const got = extractCompanyFromTitle(title);
  if (got !== want) { failed++; console.log(`FAIL "${title}": got "${got}", want "${want}"`); }
}

for (const bad of ['Executive Moves', 'Potential', '', undefined, 'Unknown Company']) {
  if (isPlausibleCompany(bad)) { failed++; console.log(`FAIL isPlausibleCompany(${JSON.stringify(bad)}) should be false`); }
}
assert.ok(isPlausibleCompany('Weave Communications, Inc.'));

console.log(`${cases.length + 6 - failed}/${cases.length + 6} passed`);
process.exit(failed ? 1 : 0);

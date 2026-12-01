import assert from 'node:assert/strict';
import { checkCompanyMatch, UrlTracker } from '../src/card-guard.js';

const CGM = 'https://lead5.com/ArticleDetails/6b0c94b2aaaa';
const WEAVE = 'https://lead5.com/ArticleDetails/7d1e05c3bbbb';

const cases: Array<[string, () => void]> = [
  ['accepts a new detail url', () => {
    assert.deepEqual(new UrlTracker().check(WEAVE), { ok: true });
  }],
  ['rejects a url already accepted this run', () => {
    const t = new UrlTracker();
    t.accept(CGM);
    assert.deepEqual(t.check(CGM), { ok: false, reason: 'duplicate-url' });
  }],
  ['rejects a url that is not a detail page', () => {
    assert.equal(new UrlTracker().check('https://lead5.com/My5Jobs').ok, false);
  }],
  ['a company-mismatched page does not poison its url for the correct card', () => {
    const t = new UrlTracker();
    // card 3 (Weave) lands on CGM's page: url checks pass, company check rejects, accept() is NOT called
    assert.deepEqual(t.check(CGM), { ok: true });
    assert.equal(checkCompanyMatch('Weave Communications', 'CompuGroup Medical').ok, false);
    // card 1 (CGM) later opens the same page and must still be processed
    assert.deepEqual(t.check(CGM), { ok: true });
  }],
  ['rejects card 3 (Weave) landing on CompuGroup Medical', () => {
    assert.deepEqual(checkCompanyMatch('Weave Communications', 'CompuGroup Medical'), { ok: false, reason: 'company-mismatch' });
  }],
  ['accepts same company ignoring case, punctuation and suffixes', () => {
    assert.deepEqual(checkCompanyMatch('Weave Communications, Inc.', 'weave communications'), { ok: true });
  }],
  ['falls back to page text when detail company is not parsed', () => {
    assert.deepEqual(checkCompanyMatch('Weave Communications', undefined, 'About Weave Communications'), { ok: true });
    assert.equal(checkCompanyMatch('Weave Communications', undefined, 'CompuGroup Medical contacts').ok, false);
  }],
  ['consults page text when the parsed company is wrong (e.g. "growth")', () => {
    assert.deepEqual(checkCompanyMatch('Weave Communications', 'growth', 'Weave Communications is hiring a CTO'), { ok: true });
  }],
  ['rejects when both parsed company and page text miss', () => {
    assert.deepEqual(checkCompanyMatch('Weave Communications', 'growth', 'CompuGroup Medical contacts'), { ok: false, reason: 'company-mismatch' });
  }],
  ['matches page text where adjacent elements are glued together', () => {
    assert.deepEqual(checkCompanyMatch('Weave Communications', undefined, 'Company:WeaveCommunicationsIndustry'), { ok: true });
  }],
  ['finds the company far beyond the first 20k characters of text', () => {
    const text = 'x '.repeat(30000) + 'Weave Communications';
    assert.deepEqual(checkCompanyMatch('Weave Communications', undefined, text), { ok: true });
  }],
  ['cannot verify when the card company is unknown', () => {
    assert.deepEqual(checkCompanyMatch('', 'CompuGroup Medical'), { ok: true });
  }],
  ['a parsed company that only contains the card name is not a match', () => {
    assert.deepEqual(checkCompanyMatch('Acme', 'Acme Health Systems'), { ok: false, reason: 'company-mismatch' });
    assert.deepEqual(checkCompanyMatch('Acme Health Systems', 'Acme'), { ok: false, reason: 'company-mismatch' });
    // Production always passes page text, and that text contains the shorter name too
    assert.deepEqual(
      checkCompanyMatch('Acme', 'Acme Health Systems', 'Acme Health Systems is hiring a CIO'),
      { ok: false, reason: 'company-mismatch' },
    );
  }],
];

let failed = 0;
for (const [name, fn] of cases) {
  try {
    fn();
    console.log(`ok   - ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL - ${name}\n       ${(e as Error).message.split('\n')[0]}`);
  }
}
console.log(`${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);

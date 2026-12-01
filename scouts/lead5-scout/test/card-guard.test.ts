import assert from 'node:assert/strict';
import { checkCompanyMatch, checkDetailUrl } from '../src/card-guard.js';

const CGM = 'https://lead5.com/ArticleDetails/6b0c94b2aaaa';
const WEAVE = 'https://lead5.com/ArticleDetails/7d1e05c3bbbb';

const cases: Array<[string, () => void]> = [
  ['accepts a new detail url', () => {
    assert.deepEqual(checkDetailUrl(WEAVE, CGM, new Set([CGM])), { ok: true });
  }],
  ['rejects the same url as the previous card', () => {
    assert.deepEqual(checkDetailUrl(CGM, CGM, new Set()), { ok: false, reason: 'url-unchanged' });
  }],
  ['rejects a url already seen this run', () => {
    assert.deepEqual(checkDetailUrl(CGM, WEAVE, new Set([CGM, WEAVE])), { ok: false, reason: 'duplicate-url' });
  }],
  ['rejects a url that is not a detail page', () => {
    assert.equal(checkDetailUrl('https://lead5.com/My5Jobs', null, new Set()).ok, false);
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
  ['cannot verify when the card company is unknown', () => {
    assert.deepEqual(checkCompanyMatch('', 'CompuGroup Medical'), { ok: true });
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

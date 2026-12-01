import assert from 'node:assert/strict';
const { buildSignalDigest, formatDigestMessage } = await import(process.argv[2] ?? '../src/services/signal-digest.ts');

const now = Date.now();
const mk = (id: string, status: string, rec: unknown, company: string) => ({
  id, status, source: 'lead5', sourceUrl: `https://x/${id}`, summary: null,
  createdAt: new Date(now), rawPayload: { companyName: company, jobTitle: 'CTO', metro: 'Austin' },
  recommendation: rec,
});
const rows = [
  mk('a', 'ready', { overallScore: 40, summary: 's', sourceErrors: [] }, 'Alpha'),
  mk('b', 'ready', { overallScore: 80, summary: 's', sourceErrors: ['partnerconnect: unavailable (x)'] }, 'Beta'),
  mk('c', 'pending', null, 'Gamma'),
];
const fake = { signal: { findMany: async () => rows } } as never;
const d = await buildSignalDigest(fake, new Date(now - 1000));
assert.equal(d.newCount, 3);
assert.equal(d.pendingCount, 1);
assert.equal(d.sourceErrorCount, 1);
assert.equal(d.top[0].company, 'Beta');
const msg = formatDigestMessage(d);
assert.match(msg, /1 of 3 signals? NOT ENRICHED/);
assert.match(msg, /1 signal missing PartnerConnect data/);
assert.doesNotMatch(msg, /white_check_mark/);

const clean = formatDigestMessage(await buildSignalDigest({ signal: { findMany: async () => [rows[0]] } } as never, new Date(now - 1000)));
assert.match(clean, /white_check_mark/);
// Malicious company name and URLs must not inject mentions, links or markup
const evil = (id: string, url: string) => ({
  ...mk(id, 'ready', { overallScore: 99, summary: '<!channel> hi', sourceErrors: [] }, '<!channel> & <https://evil.example|click>'),
  sourceUrl: url,
});
for (const badUrl of ['https://ok.example/x|<!here>', 'https://ok.example/x>', 'javascript:alert(1)', 'not a url']) {
  const m = formatDigestMessage(await buildSignalDigest({ signal: { findMany: async () => [evil('e', badUrl)] } } as never, new Date(now - 1000)));
  assert.doesNotMatch(m, /<!channel>/, 'raw mention');
  assert.doesNotMatch(m, /<!here>/, 'raw mention in url');
  assert.doesNotMatch(m, /<https:\/\/evil/, 'raw injected link');
  assert.doesNotMatch(m, /<[^>]*\|/, `no link built from bad url ${badUrl}`);
  assert.match(m, /&lt;!channel&gt; &amp; &lt;https:\/\/evil\.example\|click&gt;/, 'escaped company');
}
const good = formatDigestMessage(await buildSignalDigest({ signal: { findMany: async () => [evil('g', 'https://ok.example/a?b=1&c=2')] } } as never, new Date(now - 1000)));
assert.match(good, /<https:\/\/ok\.example\/a\?b=1&amp;c=2\|&lt;!channel&gt;/, 'good url still linked');

console.log('check-digest: all assertions passed');

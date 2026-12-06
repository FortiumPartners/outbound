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

// The recommendation summary is an HTML brief. The digest line shows its engagement type and first
// "why we can win" point as plain text, never the markup or the heading that repeats the company.
const brief = '<h2>CIO OPPORTUNITY: PRIORITY AMBULANCE</h2>\n<p><strong>Company:</strong> Health Care | PE-backed (Kohlberg &amp; Co.)</p>\n'
  + '<p><strong>Engagement Type:</strong> Likely Interim-to-Perm</p>\n<h3>WHY WE CAN WIN</h3>\n<ul>\n<li><em>Jane Doe placed a CIO at Kohlberg &amp; Co. portfolio</em></li>\n'
  + '<li>second</li>\n</ul>\n<h3>ROCK SOLID OFFER</h3>\n<blockquote>"We understand"</blockquote>';
const html = formatDigestMessage(await buildSignalDigest({ signal: { findMany: async () => [mk('h', 'ready', { overallScore: 12, summary: brief, sourceErrors: [] }, 'Priority Ambulance')] } } as never, new Date(now - 1000)));
const briefLine = html.split('\n').find((l) => l.startsWith('    '));
assert.equal(briefLine, '    Likely Interim-to-Perm · Jane Doe placed a CIO at Kohlberg &amp; Co. portfolio', 'brief line is plain text');
assert.doesNotMatch(html, /&lt;h2|&lt;p|&lt;\/|OPPORTUNITY:/, 'no markup or repeated heading');
// An industry-match-only recommendation gets an empty WHY list; the next heading is not a reason.
const emptyWhy = '<h2>CTO OPPORTUNITY: X</h2>\n<p><strong>Engagement Type:</strong> Likely Project-Based</p>\n<h3>WHY WE CAN WIN</h3>\n<ul>\n</ul>\n<h3>PE CONTACTS TO APPROACH</h3>\n<ol>\n<li>Someone</li>\n</ol>';
const emptyMsg = formatDigestMessage(await buildSignalDigest({ signal: { findMany: async () => [mk('w', 'ready', { overallScore: 5, summary: emptyWhy, sourceErrors: [] }, 'X')] } } as never, new Date(now - 1000)));
assert.equal(emptyMsg.split('\n').find((l) => l.startsWith('    ')), '    Likely Project-Based', 'empty WHY list adds no reason');

console.log('check-digest: all assertions passed');

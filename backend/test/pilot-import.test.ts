// Pilot list import (#51): CSV -> POST /signals bodies. Idempotent by (source, sourceId).
import assert from 'node:assert/strict';

const mod = await import(process.argv[2] ?? '../src/services/pilot-import.js');
const { parseCsv, pilotRowToSignal, planImport } = mod;

// RFC 4180: quoted commas, doubled quotes, CRLF, trailing newline.
const csv =
  'arm,row,company,domain,pe_firm,close_date,deal_type,source_url,industry_naics,size,hq_country,seat_implied,hubspot_check,notes\r\n' +
  'trigger,3,Aceable,aceable.com,Mill Point Capital,2026-12-14,acquisition,https://www.prnewswire.com/a.html,61,not disclosed,US,"CTO: online-learning product, control buyer",not checked,"says ""announced""; no close"\r\n' +
  'control,1,ProfitOptics,not verified,Renovus Capital Partners,2022-04 (PE close),,https://prnewswire.com/b.html,54,not disclosed,US,CIO,not checked,"no bet trigger found"\n';
const rows = parseCsv(csv);
assert.equal(rows.length, 2);
assert.equal(rows[0].seat_implied, 'CTO: online-learning product, control buyer');
assert.equal(rows[0].notes, 'says "announced"; no close');
assert.equal(rows[1].deal_type, '');

// A UTF-8 BOM (Excel/Sheets export) must not corrupt the first header.
assert.equal(parseCsv('﻿' + csv)[0].arm, 'trigger');
// An unclosed quote would swallow every later row; it must fail, not return a partial list.
assert.throws(() => parseCsv(csv.replace('"no bet trigger found"', '"no bet trigger found') + 'control,2,X,x.com,P,2022,,https://x.com,54,n,US,CIO,n,ok\n'), /unclosed quote/i);
// A row whose field count differs from the header (an unquoted comma, a stray quote that
// merged two rows) shifts every later field; it must fail, naming the record.
assert.throws(() => parseCsv(csv + 'control,3,Acme, Inc,acme.com,P,2022,,https://x.com,54,n,US,CIO,n,ok\n'), /record 4.*15 fields.*14/i);
assert.throws(() => parseCsv(csv + 'control,3,Acme\n'), /record 4.*3 fields/i);
// A quote inside an unquoted field (Acme "Holdings) would open a quoted field and merge rows.
assert.throws(() => parseCsv(csv + 'control,3,Acme "Holdings,acme.com,P,2022,,https://x.com,54,n,US,CIO,n,ok\ncontrol,4,B,b.com,P,2022,,https://x.com,54,n,US,CIO,n,"ok"\n'), /stray quote.*record 4/i);
// Text after a closing quote ("Acme" Inc) is malformed too.
assert.throws(() => parseCsv(csv + 'control,3,"Acme" Inc,acme.com,P,2022,,https://x.com,54,n,US,CIO,n,ok\n'), /stray quote.*record 4/i);
// A file missing a required column fails up front, naming it.
assert.throws(() => parseCsv('arm,row,company\ntrigger,1,X\n'), /missing column.*domain/i);

// Trigger arm: acquisition signal, trigger in the summary and tags.
const t = pilotRowToSignal(rows[0]);
assert.equal(t.type, 'acquisition');
assert.equal(t.source, 'pilot-2027-01');
assert.equal(t.sourceId, 'trigger:3');
assert.equal(t.sourceUrl, 'https://www.prnewswire.com/a.html');
assert.equal(t.rawPayload.companyName, 'Aceable');
assert.equal(t.rawPayload.domain, 'aceable.com');
assert.equal(t.rawPayload.peFirm, 'Mill Point Capital');
assert.deepEqual(t.rawPayload.tags, { arm: 'trigger', trigger: 'acquisition', ownership: 'pe-backed', seat: 'CTO', industry: '61' });
assert.match(t.summary, /Mill Point Capital/);
// Enrichment reads rawPayload.jobTitle as the role, so it is the bare seat on both arms: role
// matching scans the whole string in a fixed order, and a firm name like "CFO Partners" would win.
// The deal rides in rawPayload.trigger, which enrichment carries into the context.
const { normalizeRoleCode } = await import('../src/services/partnerconnect-client.js');
const { buildOpportunityContext } = await import('../src/services/signal-enrichment.js');
assert.equal(t.rawPayload.jobTitle, 'CTO');
const cfoFirm = pilotRowToSignal({ ...rows[0], seat_implied: 'CIO', pe_firm: 'CFO Partners' });
assert.equal(normalizeRoleCode(cfoFirm.rawPayload.jobTitle), 'CIO');
const asSignal = (s: { summary: string; sourceUrl?: string; rawPayload: unknown }) =>
  ({ id: 's1', summary: s.summary, sourceUrl: s.sourceUrl ?? null, rawPayload: s.rawPayload, createdAt: new Date('2026-12-17') }) as never;
const tctx = buildOpportunityContext(asSignal(t));
assert.equal(tctx.jobTitle, 'CTO');
assert.match(tctx.trigger ?? '', /acquisition by Mill Point Capital \(2026-12-14\)/);

// Control arm: type other, no trigger anywhere a draft would read it.
const c = pilotRowToSignal(rows[1]);
assert.equal(c.type, 'other');
assert.equal(c.sourceId, 'control:1');
assert.equal(c.rawPayload.domain, null, '"not verified" is not a domain');
// Enrichment reads signal.sourceUrl into its context; for a control row that URL is the PE
// deal release, so it is kept only as audit evidence under a key enrichment never reads.
assert.equal(c.sourceUrl, undefined, 'control row must not expose the deal URL as sourceUrl');
assert.equal(c.rawPayload.evidenceUrl, 'https://prnewswire.com/b.html');
assert.equal(c.rawPayload.sourceUrl, undefined);
assert.equal(c.rawPayload.tags.trigger, 'none');
assert.equal(c.rawPayload.tags.arm, 'control');
assert.equal(c.rawPayload.tags.seat, 'CIO');
assert.equal(c.rawPayload.jobTitle, 'CIO');
assert.equal(normalizeRoleCode(c.rawPayload.jobTitle), 'CIO');
assert.equal(c.rawPayload.trigger, undefined, 'control row must carry no trigger');
assert.equal(buildOpportunityContext(asSignal(c)).trigger, undefined);
assert.doesNotMatch(c.summary, /acqui|Renovus|close/i, 'control summary must not carry a trigger');

// Unknown arm is a hard error, never a silent default.
assert.throws(() => pilotRowToSignal({ ...rows[0], arm: 'Trigger ' }), /arm/);
// A missing row number would collide sourceIds.
assert.throws(() => pilotRowToSignal({ ...rows[0], row: '' }), /row/);

// planImport skips rows already imported and rejects duplicate sourceIds in the file.
const plan = planImport(rows, new Set(['trigger:3']));
assert.deepEqual(plan.toCreate.map((s: { sourceId: string }) => s.sourceId), ['control:1']);
assert.deepEqual(plan.skipped, ['trigger:3']);
assert.throws(() => planImport([rows[0], rows[0]], new Set()), /duplicate/i);

console.log('pilot-import: all passed');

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
// Tags use CPO's taxonomy (config/taxonomy.json): seat is the function, the title is kept apart.
assert.deepEqual(t.rawPayload.tags, { arm: 'trigger', trigger: 'acquisition', ownership: 'pe_backed', seat: 'technology', mode: 'interim', title: 'CTO', industry: '61' });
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
assert.equal(c.rawPayload.tags.seat, 'technology');
assert.equal(c.rawPayload.tags.title, 'CIO');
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

// planSync: the import is create-only, so corrections to the CSV (CPO's confirmed domains, new
// columns) reach prod as PATCHes of rows that changed. Unchanged rows are left alone.
const { planSync } = mod;
const stored = new Map([
  [t.sourceId, { id: 'id-t', summary: t.summary, sourceUrl: t.sourceUrl ?? null, rawPayload: structuredClone(t.rawPayload) }],
  [c.sourceId, { id: 'id-c', summary: c.summary, sourceUrl: null, rawPayload: { ...structuredClone(c.rawPayload), tags: { ...c.rawPayload.tags, ownership: 'pe-backed' } } }],
]);
const fixedRows = [rows[0], { ...rows[1], domain: 'profitoptics.com' }];
const sync = planSync(fixedRows, stored);
assert.deepEqual(sync.missing, []);
assert.equal(sync.patches.length, 1, 'only the changed row is patched');
assert.equal(sync.patches[0].id, 'id-c');
assert.deepEqual(sync.patches[0].changed, ['domain', 'tags']);
assert.equal(sync.patches[0].body.rawPayload.domain, 'profitoptics.com');
assert.equal('sourceUrl' in sync.patches[0].body, false, 'control PATCH never sets a sourceUrl');
// Domain, notes and tags don't feed enrichment, so no re-enrich is asked for.
assert.equal(sync.patches[0].reenrich, false);
// A change to anything enrichment reads (company, seat -> jobTitle, trigger, summary) asks for one.
const renamed = planSync([{ ...rows[0], company: 'Aceable Inc' }], stored);
assert.equal(renamed.patches[0].reenrich, true);
assert.equal(planSync([{ ...rows[0], seat_implied: 'CIO' }], stored).patches[0].reenrich, true);
// A source_url removed from the CSV can't be cleared through PATCH (sourceUrl is a URL or absent),
// so it must not count as a change, or every sync would re-patch the row forever.
assert.equal(planSync([{ ...rows[0], source_url: '' }], stored).patches.some((p: { changed: string[] }) => p.changed.includes('sourceUrl')), false);
// A repeated arm:row in the file is an error for sync, as it is for import: last-write-wins is silent.
assert.throws(() => planSync([rows[0], rows[0]], stored), /duplicate pilot row/);

// applySync: the enrich POST carries a JSON body (Fastify rejects an empty one sent as
// application/json), and a failed re-enrich puts the old inputs back, so the next sync sees the
// diff again and retries both instead of leaving a stale recommendation behind.
const { applySync } = mod;
const calls: { path: string; method: string; body?: string }[] = [];
const fake = (enrichStatus: number) => async (path: string, init: { method: string; body?: string }) => {
  calls.push({ path, method: init.method, body: init.body });
  const status = path.endsWith('/enrich') ? enrichStatus : 200;
  return { ok: status < 300, status, text: async () => '' };
};
const renamedPatch = renamed.patches[0];
assert.ok(renamedPatch.revert, 'a re-enrich patch carries the stored values to restore');
let out = await applySync([renamedPatch], fake(200));
assert.deepEqual(out, { patched: 1, failed: 0 });
assert.deepEqual(calls.map(c => `${c.method} ${c.path}`), ['PATCH /signals/id-t', 'POST /signals/id-t/enrich']);
assert.equal(calls[1].body, '{}');
calls.length = 0;
out = await applySync([renamedPatch], fake(502));
assert.deepEqual(out, { patched: 0, failed: 1 });
assert.deepEqual(calls.map(c => `${c.method} ${c.path}`), ['PATCH /signals/id-t', 'POST /signals/id-t/enrich', 'PATCH /signals/id-t']);
assert.equal(JSON.parse(calls[2].body!).rawPayload.company, t.rawPayload.company, 'old inputs restored');
assert.equal(planSync([{ ...rows[0], company: 'Aceable Inc' }], stored).patches.length, 1, 'restored row is still pending');
// A source_url change on a trigger row: PATCH can't take back a sourceUrl, so after a failed
// re-enrich the restored row differs only in rawPayload.evidenceUrl (the same URL). That still has
// to ask for a re-enrich, or the retry rewrites the payload and leaves the stale recommendation.
const newUrl = 'https://www.prnewswire.com/new.html';
const urlPatch = planSync([{ ...rows[0], source_url: newUrl }], stored).patches[0];
assert.equal(urlPatch.reenrich, true);
const afterRevert = new Map([[t.sourceId, { ...stored.get(t.sourceId)!, sourceUrl: newUrl }]]);
const retry = planSync([{ ...rows[0], source_url: newUrl }], afterRevert).patches[0];
assert.deepEqual(retry.changed, ['evidenceUrl']);
assert.equal(retry.reenrich, true, 'evidenceUrl mirrors a trigger row sourceUrl, which enrichment reads');
calls.length = 0;
// A patch that needs no re-enrich is one PATCH and nothing else.
out = await applySync([sync.patches[0]], fake(502));
assert.deepEqual(out, { patched: 1, failed: 0 });
assert.deepEqual(calls.map(c => c.method), ['PATCH']);

// A row in the CSV that was never imported is reported, never silently created by a sync.
assert.deepEqual(planSync(fixedRows, new Map([[t.sourceId, stored.get(t.sourceId)!]])).missing, ['control:1']);
// Key order in the stored JSON must not read as a change.
const reordered = new Map([[t.sourceId, { ...stored.get(t.sourceId)!, rawPayload: Object.fromEntries(Object.entries(t.rawPayload).reverse()) }]]);
assert.equal(planSync([rows[0]], reordered).patches.length, 0);

// pe_firm_domain is optional: when CPO adds the column it rides in rawPayload.peFirmDomain.
const withPe = parseCsv(csv.replace('notes\r\n', 'notes,pe_firm_domain\r\n').replace('no close"\r\n', 'no close",millpoint.com\r\n').replace('"no bet trigger found"\n', '"no bet trigger found",\n'));
assert.equal(pilotRowToSignal(withPe[0]).rawPayload.peFirmDomain, 'millpoint.com');
assert.equal(pilotRowToSignal(withPe[1]).rawPayload.peFirmDomain, null);
assert.equal(t.rawPayload.peFirmDomain, null, 'no column means null');

console.log('pilot-import: all passed');

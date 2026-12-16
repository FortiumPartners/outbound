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

// Control arm: type other, no trigger anywhere a draft would read it.
const c = pilotRowToSignal(rows[1]);
assert.equal(c.type, 'other');
assert.equal(c.sourceId, 'control:1');
assert.equal(c.rawPayload.domain, null, '"not verified" is not a domain');
assert.equal(c.rawPayload.tags.trigger, 'none');
assert.equal(c.rawPayload.tags.arm, 'control');
assert.equal(c.rawPayload.tags.seat, 'CIO');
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

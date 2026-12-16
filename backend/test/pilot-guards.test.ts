// Pilot signals (source pilot-YYYY-MM) are measured outbound, never Lead5 review work:
// hidden from the default review list, never pushed as a Lead5 deal, never deleted
// (their Plays carry the pilot's measurement).
import assert from 'node:assert/strict';

const mod = await import(process.argv[2] ?? '../src/services/pilot.js');
const { PILOT_SOURCE, isPilotSource, buildSignalListWhere, pushRefusal, deleteRefusal, sourceChangeRefusal } = mod;

// isPilotSource: exact prefix, not a substring.
assert.equal(PILOT_SOURCE, 'pilot-2027-01');
assert.equal(isPilotSource('pilot-2027-01'), true);
assert.equal(isPilotSource('pilot-2027-06'), true);
assert.equal(isPilotSource('lead5'), false);
assert.equal(isPilotSource('copilot-feed'), false, 'substring must not match');
assert.equal(isPilotSource('Pilot-2027-01'), false, 'case-sensitive: sources are lowercase');

// Default list excludes pilot rows; an explicit source filter is honoured as-is.
const dflt = buildSignalListWhere({});
assert.deepEqual(dflt, { NOT: { source: { startsWith: 'pilot-' } } });
const withStatus = buildSignalListWhere({ status: 'ready', type: 'job_posting' });
assert.deepEqual(withStatus, { status: 'ready', type: 'job_posting', NOT: { source: { startsWith: 'pilot-' } } });
assert.deepEqual(buildSignalListWhere({ source: 'pilot-2027-01' }), { source: 'pilot-2027-01' });
assert.deepEqual(buildSignalListWhere({ source: 'lead5' }), { source: 'lead5' });

// Push: pilot rows refused regardless of status; existing refusals kept.
assert.match(pushRefusal({ source: 'pilot-2027-01', status: 'ready' }) ?? '', /pilot/i);
assert.match(pushRefusal({ source: 'lead5', status: 'pushed' }) ?? '', /already pushed/);
assert.match(pushRefusal({ source: 'lead5', status: 'archived' }) ?? '', /archived/);
assert.equal(pushRefusal({ source: 'lead5', status: 'ready' }), null);

// Delete: pilot rows refused, others allowed.
assert.match(deleteRefusal({ source: 'pilot-2027-01' }) ?? '', /pilot/i);
assert.equal(deleteRefusal({ source: 'lead5' }), null);

// PATCH may not move a signal across the pilot boundary: a pilot renamed to lead5 could be
// pushed or deleted, and a lead5 renamed to pilot-* would vanish from review.
assert.match(sourceChangeRefusal('pilot-2027-01', 'lead5') ?? '', /pilot/i);
assert.match(sourceChangeRefusal('lead5', 'pilot-2027-01') ?? '', /pilot/i);
assert.match(sourceChangeRefusal('pilot-2027-01', 'pilot-2027-02') ?? '', /pilot/i);
assert.equal(sourceChangeRefusal('pilot-2027-01', undefined), null, 'no source in the body is fine');
assert.equal(sourceChangeRefusal('pilot-2027-01', 'pilot-2027-01'), null, 'unchanged source is fine');
assert.equal(sourceChangeRefusal('lead5', 'manual'), null, 'non-pilot renames are unaffected');

console.log('pilot-guards: all passed');

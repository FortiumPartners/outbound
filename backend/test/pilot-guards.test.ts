// Pilot signals (source pilot-YYYY-MM) are measured outbound, never Lead5 review work:
// hidden from the default review list, never pushed as a Lead5 deal, never deleted
// (their Plays carry the pilot's measurement).
import assert from 'node:assert/strict';

const mod = await import(process.argv[2] ?? '../src/services/pilot.js');
const { PILOT_SOURCE, isPilotSource, buildSignalListWhere, pushRefusal, deleteRefusal } = mod;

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

console.log('pilot-guards: all passed');

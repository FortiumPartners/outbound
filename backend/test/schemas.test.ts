import assert from 'node:assert/strict';
import { updateSignalSchema, createSignalSchema, signalResponseSchema } from '../src/schemas/signals.js';
import { updateHypothesisSchema, createHypothesisSchema } from '../src/schemas/hypotheses.js';
import { updateSegmentSchema, createSegmentSchema, accountResponseSchema } from '../src/schemas/universe.js';
import { idParamSchema } from '../src/schemas/common.js';

// 1. PATCH schemas must not inject create-time defaults for absent keys.
const sig = updateSignalSchema.parse({ summary: 'x' });
assert.deepEqual(sig, { summary: 'x' }, 'updateSignalSchema injected defaults');

const hyp = updateHypothesisSchema.parse({ title: 'x' });
assert.deepEqual(hyp, { title: 'x' }, 'updateHypothesisSchema injected defaults');

const seg = updateSegmentSchema.parse({ name: 'x' });
assert.deepEqual(seg, { name: 'x' }, 'updateSegmentSchema injected defaults');

// Create schemas keep their defaults.
const cs = createSignalSchema.parse({ type: 'other', source: 's' });
assert.equal(cs.severity, 'medium');
assert.equal(cs.confidence, 0.5);
const ch = createHypothesisSchema.parse({ title: 't' });
assert.equal(ch.complianceRisk, 'low');
assert.equal(ch.generationMethod, 'manual');
assert.equal(createSegmentSchema.parse({ name: 'n' }).type, 'custom');

// Explicit values on update still pass through.
assert.equal(updateSignalSchema.parse({ severity: 'high' }).severity, 'high');

// 2. Non-RFC-4122 ids (nil variant) must still parse.
const nilVariant = '00000000-0000-0000-0000-000000000001';
assert.equal(idParamSchema.parse({ id: nilVariant }).id, nilVariant);
assert.equal(createSignalSchema.parse({ type: 'other', source: 's', accountId: nilVariant }).accountId, nilVariant);
const now = new Date().toISOString();
assert.equal(
  accountResponseSchema.parse({
    id: nilVariant, name: 'a', domain: null, linkedinUrl: null, industry: null,
    employeeCount: null, revenue: null, dedupeKey: null, contactCount: 0,
    createdAt: now, updatedAt: now,
  }).id,
  nilVariant,
);
void signalResponseSchema;

console.log('schemas: ok');

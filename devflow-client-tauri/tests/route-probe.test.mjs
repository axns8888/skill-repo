import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildProbePlan, decodeReceipt, matchReceipts } from '../src/lib/route-probe.js';
import { parse } from '../src/lib/config-engine.js';

function projectDoc() {
  return parse(fs.readFileSync(new URL('../../model-routing.json', import.meta.url), 'utf8'));
}
function allowed() {
  const text = fs.readFileSync(path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8');
  const start = text.indexOf('allowedModels:');
  const block = text.slice(start, text.indexOf('\n- id: subagent\n', start));
  return [...block.matchAll(/provider:\s*(\S+)[\s\S]*?model:\s*(\S+)/g)].map(m => ({ provider: m[1], model: m[2] }));
}

test('probe plan covers all scenarios with unique markers and authorization', () => {
  const doc = projectDoc();
  const plan = buildProbePlan(doc, allowed());
  assert.equal(plan.preset, 'mixed');
  assert.equal(plan.child_preset, 'mixed');
  assert.equal(plan.probes.length, 7);
  assert.equal(plan.summary.explicit, 6);
  assert.equal(plan.summary.authorized, 6);
  assert.equal(plan.summary.unauthorized, 0);
  assert.equal(new Set(plan.probes.map(p => p.marker)).size, 7);
  assert.equal(plan.probes.filter(p => p.mode === 'explicit').flatMap(p => p.scenarios).length, 19);
  assert.ok(plan.probes.some(p => p.marker === 'DF_PROBE_BROWSER_HIGH' && p.expected.provider === 'wb'));
  assert.ok(plan.probes.some(p => p.marker === 'DF_PROBE_DEFAULT' && p.expected === null));
});

test('probe plan never falls back silently when authorization is missing', () => {
  const plan = buildProbePlan(projectDoc(), []);
  assert.equal(plan.summary.authorized, 0);
  assert.equal(plan.summary.unauthorized, 6);
  assert.ok(plan.probes.filter(p => p.mode === 'explicit').every(p => !p.authorized && p.reason.includes('允许列表')));
});

test('receipt decoding keeps only marker and model selection', () => {
  const raw = JSON.stringify({ record: { rows: { modelSelection: { val: { lastUsed:
    { provider: 'sp-gpt-dsh', model: 'gpt-6.1-terra', reasoningEffort: 'medium' } } } } },
    systemSections: 'secret prompt', cwd: 'D:/private' }) + 'MARKER=DF_PROBE_SIMPLE_MEDIUM';
  const decoded = decodeReceipt(raw);
  assert.deepEqual(decoded, { marker: 'DF_PROBE_SIMPLE_MEDIUM',
    actual: { provider: 'sp-gpt-dsh', model: 'gpt-6.1-terra', reasoningEffort: 'medium' } });
  assert.equal(decodeReceipt('not json'), null);
  assert.equal(decodeReceipt('x'.repeat(600000)), null);
});

test('matchReceipts reports pass, fail, missing and default observation', () => {
  const plan = buildProbePlan(projectDoc(), allowed());
  const first = plan.probes.find(p => p.mode === 'explicit');
  const receipts = [
    { marker: first.marker, actual: { ...first.expected, reasoningEffort: first.expected.reasoning } },
    { marker: 'DF_PROBE_DEFAULT', actual: { provider: 'wb', model: 'group/never-stuck', reasoningEffort: null } },
  ];
  const result = matchReceipts(plan, receipts);
  assert.equal(result.rows.find(r => r.marker === first.marker).status, 'pass');
  assert.equal(result.rows.find(r => r.marker === 'DF_PROBE_DEFAULT').status, 'observed');
  assert.equal(result.summary.pass, 1);
  assert.equal(result.summary.observed, 1);
  assert.equal(result.summary.missing, 5);
  const wrong = matchReceipts(plan, [{ marker: first.marker,
    actual: { provider: 'wb', model: 'group/never-stuck', reasoningEffort: 'high' } }]);
  assert.equal(wrong.rows.find(r => r.marker === first.marker).status, 'fail');
});

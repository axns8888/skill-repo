import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { healthReport, childPresetAudit, alignChildPreset } from '../src/lib/model-health.js';
import { parse } from '../src/lib/config-engine.js';

function projectDoc() {
  return parse(fs.readFileSync(new URL('../../model-routing.json', import.meta.url), 'utf8'));
}

test('project presets keep OMLX as model options only and child preset stays aligned', () => {
  const doc = projectDoc();
  assert.equal(doc.active_preset, 'mixed');
  assert.equal(doc.dsh.child_preset, 'mixed');
  assert.ok(!('omlx_local_short' in doc.presets));
  assert.ok(!('omlx_remote_short' in doc.presets));
  assert.ok('omlx-local' in doc.models);
  assert.ok('omlx-remote' in doc.models);
  assert.equal(childPresetAudit(doc).length, 0);
  assert.ok(healthReport(doc).issues.every(i => !i.code?.startsWith('child_')));
});

test('child preset audit detects model and reasoning drift, and align fixes it', () => {
  const doc = projectDoc();
  doc.dsh = { ...doc.dsh, child_preset: 'dsh_native' };
  const issues = childPresetAudit(doc);
  assert.equal(issues.length, 5);
  assert.ok(issues.some(i => i.scene === 'testing' && i.code === 'child_model_mismatch'));
  assert.ok(issues.some(i => i.scene === 'documentation' && i.code === 'child_model_mismatch'));
  assert.ok(issues.some(i => i.scene === 'implementation' && i.code === 'child_reasoning_mismatch'));
  assert.equal(healthReport(doc).issues.filter(i => i.code?.startsWith('child_')).length, 5);
  const fixed = alignChildPreset(doc);
  assert.equal(fixed.dsh.child_preset, 'mixed');
  assert.equal(childPresetAudit(fixed).length, 0);
});

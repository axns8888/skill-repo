import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { differences, preview, apply } from '../src/lib/template-engine.js';
import { parse as parseDoc } from '../src/lib/config-engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const doc = parseDoc(fs.readFileSync(path.join(root, 'data/baseline.json'), 'utf8'));
const personal = parseDoc(fs.readFileSync(path.join(root, 'data/templates/personal.json'), 'utf8'));

test('baseline and personal template currently match', () => {
  assert.equal(differences(doc, personal).length, 0);
  const p = preview(doc, personal, 'personal', null, { version: '1.0.0-rc.13', revision: 'abc' });
  assert.equal(p.entries.length, 0);
  assert.equal(p.template.label, '常用模板');
});

test('differences classifies added, updated, conflict, customized, removed and protected', () => {
  const baseline = { version: 1, active_preset: 'p', label: '旧', flags: { a: false, b: false } };
  const incoming = { version: 1, active_preset: 'other', label: '新', flags: { a: true, c: true }, extra: '新增' };
  const current = { version: 1, active_preset: 'p', label: '项目自定义', flags: { a: false, b: false } };
  const entries = differences(current, incoming, baseline);
  const by = kind => entries.filter(e => e.kind === kind).map(e => e.path.join('.'));
  assert.deepEqual(by('added'), ['flags.c', 'extra']);
  assert.deepEqual(by('updated'), ['flags.a']);
  assert.deepEqual(by('conflict'), ['label']);
  assert.deepEqual(by('removed'), ['flags.b']);
  assert.deepEqual(by('customized'), ['active_preset']);
  assert.equal(entries.find(e => e.path.join('.') === 'active_preset').selectable, false);
});

test('apply merges selected template differences and rejects stale keys', () => {
  const p = preview(doc, personal, 'personal', null, { version: '1.0.0-rc.13', revision: 'abc' });
  assert.deepEqual(apply(doc, p, []), doc);
  assert.throws(() => apply(doc, p, ['["unknown"]']), /已失效/);
  const clone = JSON.parse(JSON.stringify(doc));
  clone.models.codex_main.label = '自定义 Codex';
  const p2 = preview(clone, personal, 'personal', null, {});
  const conflict = p2.entries.find(e => e.kind === 'conflict' && e.path.join('.') === 'models.codex_main.label');
  assert.ok(conflict);
  const merged = apply(clone, p2, [conflict.key]);
  assert.equal(merged.models.codex_main.label, personal.models.codex_main.label);
});
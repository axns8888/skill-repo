import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { versionOf, inventory, diff } from '../src/lib/skill-manager.js';

test('versionOf, inventory and diff only track owned skills', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'df-skill-mgr-'));
  const installed = path.join(root, 'skills');
  fs.mkdirSync(path.join(installed, 'a'), { recursive: true });
  fs.mkdirSync(path.join(installed, 'b'), { recursive: true });
  fs.writeFileSync(path.join(installed, 'a', 'SKILL.md'), '---\nversion: "1.0.0-rc.18"\n---\n');
  fs.writeFileSync(path.join(installed, 'b', 'SKILL.md'), '---\nversion: 2.0.0\n---\n');
  const ownedFile = path.join(root, 'owned.json');
  fs.writeFileSync(ownedFile, JSON.stringify({ version: 1, skills: ['a', 'b', 'c'] }));
  const before = inventory(ownedFile, installed);
  assert.equal(before.skills.length, 3);
  assert.equal(before.skills[0].version, '1.0.0-rc.18');
  assert.equal(before.skills[1].version, '2.0.0');
  fs.writeFileSync(path.join(installed, 'a', 'SKILL.md'), '---\nversion: "1.0.0-rc.19"\n---\n');
  const after = inventory(ownedFile, installed);
  const rows = diff(before, after);
  assert.equal(rows[0].status, 'updated');
  assert.equal(rows[1].status, 'unchanged');
  assert.equal(rows[2].status, 'missing');
  fs.rmSync(root, { recursive: true, force: true });
});

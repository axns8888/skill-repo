import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { deploy } = require('../scripts/lib/deployment.cjs');

test('branches action reads local git branches without touching project files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-branches-'));
  const git = (...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  try {
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    fs.writeFileSync(path.join(dir, 'README.md'), 'init');
    git('add', '.');
    git('commit', '-m', 'init');
    git('branch', 'feature-a');
    git('branch', 'release/1.0');
    const result = deploy({ action: 'branches', project: dir });
    assert.deepEqual(result.branches, ['feature-a', 'main', 'release/1.0']);
    assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), 'init');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-migrate-'));
try {
  fs.mkdirSync(path.join(tmp, 'project'));
  fs.writeFileSync(path.join(tmp, 'project', 'AGENTS.md'), 'task_workspace: single\n');
  fs.writeFileSync(path.join(tmp, 'project', 'model-routing.json'), JSON.stringify({ dsh: { child_preset: 'old_team' }, presets: { old_team: {} }, api_key: 'never-print-this' }));
  fs.mkdirSync(path.join(tmp, 'project', '.git'));
  fs.writeFileSync(path.join(tmp, 'project', '.git', 'secret.txt'), 'dsh.child_preset');
  const entry = fileURLToPath(new URL('../scripts/inspect.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [entry, path.join(tmp, 'project')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.mode, 'read-only');
  assert(report.signals.some(x => x.path === 'model-routing.json'));
  assert(report.signals.flatMap(x => x.signals).some(x => x.kind === 'child_preset'));
  assert(!run.stdout.includes('never-print-this'));
  assert(!report.signals.some(x => x.path.includes('.git')));
  assert.equal(fs.readFileSync(path.join(tmp, 'project', 'AGENTS.md'), 'utf8'), 'task_workspace: single\n');
  console.log('inspect tests: 6 assertions passed');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

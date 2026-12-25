'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { snapshot, verify, install, check, inventory } = require('../scripts/skills-local.cjs');
const cache = path.resolve(__dirname, '../.cache');
const names = ['axns-devflow', 'axns-devflow-ext-worktree', 'axns-devflow-ext-autopilot', 'axns-devflow-migrate', 'axns-copyright-gen'];
const devflowNames = names.slice(0, 4);
function fixture(t) {
  fs.mkdirSync(cache, { recursive: true });
  const base = fs.mkdtempSync(path.join(cache, 'skills-local-test-'));
  const root = path.join(base, 'source'), home = path.join(base, 'home');
  for (const name of names) {
    fs.mkdirSync(path.join(root, 'skills', name), { recursive: true });
    fs.writeFileSync(path.join(root, 'skills', name, 'SKILL.md'), '---\nname: ' + name + '\n---\nContent\n');
  }
  fs.writeFileSync(path.join(root, '.nvmrc'), process.version + '\n');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ engines: { node: '>=24' } }));
  fs.mkdirSync(home, { recursive: true });
  const lock = snapshot(root);
  fs.writeFileSync(path.join(root, 'skills.lock.json'), JSON.stringify(lock));
  const opts = { home, targets: 'codex,dsh' };
  t.after(() => {
    if (path.dirname(path.resolve(base)) !== cache) throw new Error('Unsafe cleanup');
    fs.rmSync(base, { recursive: true, force: true });
  });
  return { root, home, lock, opts, canonical: path.join(home, '.agents/skills') };
}
test('local migration backs up old contents, removes obsolete files and shares exact skills across loaders', t => {
  const f = fixture(t), old = path.join(f.canonical, names[0]);
  fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'old.md'), 'keep this');
  const result = install(f.root, f.opts, f.lock);
  assert.equal(result.changed.length, names.length); assert.equal(result.linked.length, names.length * 2);
  assert.equal(fs.readFileSync(path.join(result.backups[0].to, 'old.md'), 'utf8'), 'keep this');
  assert.equal(fs.existsSync(path.join(old, 'old.md')), false);
  assert.equal(check(f.root, f.opts, f.lock).ok, true);
  assert.equal(fs.realpathSync(path.join(f.home, '.dsh/skills', names[0])), fs.realpathSync(old));
});
test('default sync includes every locked skill; devflow profile is opt-in and limited', t => {
  const f = fixture(t);
  const defaults = install(f.root, f.opts, f.lock);
  assert.equal(defaults.changed.length, names.length);
  assert.equal(check(f.root, f.opts, f.lock).skills.length, names.length);

  const minimal = fixture(t), opts = { ...minimal.opts, profile: 'devflow' };
  const result = install(minimal.root, opts, minimal.lock);
  assert.equal(result.changed.length, devflowNames.length);
  assert.deepEqual(check(minimal.root, opts, minimal.lock).skills.map(skill => skill.name), devflowNames);
  assert.equal(fs.existsSync(path.join(minimal.canonical, 'axns-copyright-gen')), false);
});
test('repeated sync preserves links and creates no replacement backups', t => {
  const f = fixture(t); install(f.root, f.opts, f.lock);
  const result = install(f.root, f.opts, f.lock);
  assert.deepEqual(result.changed, []); assert.deepEqual(result.linked, []); assert.deepEqual(result.backups, []);
  assert.equal(check(f.root, f.opts, f.lock).ok, true);
});
test('installed edits are detected and protected; explicit replacement retains them in backup', t => {
  const f = fixture(t); install(f.root, f.opts, f.lock);
  const local = path.join(f.canonical, names[0], 'SKILL.md'); fs.appendFileSync(local, 'local edit');
  assert.equal(check(f.root, f.opts, f.lock).ok, false);
  assert.throws(() => install(f.root, f.opts, f.lock), /本地修改/);
  assert.match(fs.readFileSync(local, 'utf8'), /local edit/);
  const result = install(f.root, { ...f.opts, 'replace-modified': true }, f.lock);
  assert.match(fs.readFileSync(path.join(result.backups[0].to, 'SKILL.md'), 'utf8'), /local edit/);
  assert.equal(check(f.root, f.opts, f.lock).ok, true);
});
test('foreign skill links reject the whole update before changing central skills', t => {
  const f = fixture(t); install(f.root, f.opts, f.lock);
  const entry = path.join(f.home, '.dsh/skills', names[2]); fs.unlinkSync(entry);
  const foreign = path.join(f.home, 'unrelated'); fs.mkdirSync(foreign); fs.writeFileSync(path.join(foreign, 'sentinel'), 'keep');
  fs.symlinkSync(foreign, entry, process.platform === 'win32' ? 'junction' : 'dir');
  const before = inventory(f.canonical).sha256;
  assert.throws(() => install(f.root, f.opts, f.lock), /其他位置/);
  assert.equal(inventory(f.canonical).sha256, before);
  assert.equal(fs.readFileSync(path.join(foreign, 'sentinel'), 'utf8'), 'keep');
});
test('link creation failure rolls back replaced skill and restores previous standalone loader directory', t => {
  const f = fixture(t);
  const original = path.join(f.canonical, names[0]); fs.mkdirSync(original, { recursive: true }); fs.writeFileSync(path.join(original, 'old'), 'central');
  const entry = path.join(f.home, '.codex/skills', names[0]); fs.mkdirSync(entry, { recursive: true }); fs.writeFileSync(path.join(entry, 'old'), 'loader');
  const symlink = fs.symlinkSync;
  fs.symlinkSync = () => { throw new Error('simulated link failure'); };
  try { assert.throws(() => install(f.root, f.opts, f.lock), /simulated link failure/); }
  finally { fs.symlinkSync = symlink; }
  assert.equal(fs.readFileSync(path.join(original, 'old'), 'utf8'), 'central');
  assert.equal(fs.readFileSync(path.join(entry, 'old'), 'utf8'), 'loader');
  assert.equal(fs.existsSync(path.join(f.home, '.agents/skill-repo/install.json')), false);
});
test('source snapshot detects changes while normalizing Windows text line endings', t => {
  const f = fixture(t), file = path.join(f.root, 'skills', names[0], 'SKILL.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  assert.deepEqual(verify(f.root), f.lock);
  fs.appendFileSync(file, 'change'); assert.throws(() => verify(f.root), /不一致/);
});
test('active synchronization lock is never stolen', t => {
  const f = fixture(t), mutex = path.join(f.home, '.agents/skill-repo/sync.lock');
  fs.mkdirSync(mutex, { recursive: true }); fs.writeFileSync(path.join(mutex, 'owner.json'), '{"pid":1}');
  assert.throws(() => install(f.root, f.opts, f.lock), /EEXIST/);
  assert.equal(fs.readFileSync(path.join(mutex, 'owner.json'), 'utf8'), '{"pid":1}');
});
test('source checkout cannot be used as an installation destination', t => {
  const f = fixture(t);
  assert.throws(() => install(f.root, { ...f.opts, entry: path.join(f.root, 'skills') }, f.lock), /源码仓库/);
});
test('missing loader links and unsupported Node major fail the consistency check', t => {
  const f = fixture(t); install(f.root, f.opts, f.lock);
  fs.unlinkSync(path.join(f.home, '.dsh/skills', names[0]));
  assert.equal(check(f.root, f.opts, f.lock).ok, false);
  const future = check(f.root, { ...f.opts, targets: 'agents' }, { ...f.lock, node: '>=99' });
  assert.equal(future.node_matches, false); assert.equal(future.ok, false);
  const newer = check(f.root, { ...f.opts, targets: 'agents' }, { ...f.lock, node: '>=0' });
  assert.equal(newer.node_matches, true); assert.equal(newer.ok, true);
});

for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
  test('temporary directory rename refusal is retried without losing backup: ' + code, t => {
    const f = fixture(t), original = path.join(f.canonical, names[0]);
    fs.mkdirSync(original, { recursive: true }); fs.writeFileSync(path.join(original, 'old'), 'preserve');
    const rename = fs.renameSync; let attempts = 0, result;
    fs.renameSync = (from, to) => {
      if (from === original && ++attempts <= 2) throw Object.assign(new Error('simulated ' + code), { code });
      return rename(from, to);
    };
    try { result = install(f.root, f.opts, f.lock); }
    finally { fs.renameSync = rename; }
    assert.equal(attempts, 3);
    assert.equal(fs.readFileSync(path.join(result.backups[0].to, 'old'), 'utf8'), 'preserve');
    assert.equal(check(f.root, f.opts, f.lock).ok, true);
  });
}
test('persistent rename refusal rolls back earlier skill updates and preserves the receipt', t => {
  const f = fixture(t); install(f.root, f.opts, f.lock);
  const before = inventory(f.canonical).sha256;
  const receipt = path.join(f.home, '.agents/skill-repo/install.json');
  const priorReceipt = fs.readFileSync(receipt, 'utf8');
  for (const name of names) fs.appendFileSync(path.join(f.root, 'skills', name, 'SKILL.md'), 'new revision\n');
  const next = snapshot(f.root); fs.writeFileSync(path.join(f.root, 'skills.lock.json'), JSON.stringify(next));
  const blocked = path.join(f.canonical, names[2]), rename = fs.renameSync; let attempts = 0;
  fs.renameSync = (from, to) => {
    if (from === blocked) { attempts++; throw Object.assign(new Error('simulated EPERM'), { code: 'EPERM' }); }
    return rename(from, to);
  };
  try { assert.throws(() => install(f.root, f.opts, next), error => error.code === 'EPERM' && /4 次/.test(error.message) && error.message.includes(blocked)); }
  finally { fs.renameSync = rename; }
  assert.equal(attempts, 4);
  assert.equal(inventory(f.canonical).sha256, before);
  assert.equal(fs.readFileSync(receipt, 'utf8'), priorReceipt);
  assert.equal(fs.existsSync(path.join(f.home, '.agents/skill-repo/sync.lock')), false);
  assert.equal(check(f.root, f.opts, f.lock).ok, true);
  install(f.root, f.opts, next);
  assert.equal(check(f.root, f.opts, next).ok, true);
});
test('non-transient directory rename errors fail immediately', t => {
  const f = fixture(t), original = path.join(f.canonical, names[0]);
  fs.mkdirSync(original, { recursive: true }); fs.writeFileSync(path.join(original, 'old'), 'keep');
  const rename = fs.renameSync; let attempts = 0;
  fs.renameSync = (from, to) => {
    if (from === original) { attempts++; throw Object.assign(new Error('simulated EINVAL'), { code: 'EINVAL' }); }
    return rename(from, to);
  };
  try { assert.throws(() => install(f.root, f.opts, f.lock), error => error.code === 'EINVAL'); }
  finally { fs.renameSync = rename; }
  assert.equal(attempts, 1);
  assert.equal(fs.readFileSync(path.join(original, 'old'), 'utf8'), 'keep');
});

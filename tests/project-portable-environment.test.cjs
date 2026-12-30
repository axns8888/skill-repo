'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { execFileSync } = require('node:child_process');
const scripts = path.resolve(__dirname, '../skills/axns-devflow/scripts');
const models = require('../skills/axns-devflow/scripts/lib/model-project.cjs');
const { validateEnvironment, readEnvironment, saveEnvironment } = require('../skills/axns-devflow/scripts/lib/portable-environment.cjs');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portable-env-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(dir)), fs.realpathSync(os.tmpdir()));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, 'profile.json'), root = path.join(dir, 'project');
  const profile = { id: 'portable', config: models.read(models.TEMPLATE), environment: sample() };
  fs.writeFileSync(file, JSON.stringify(profile));
  const run = (entry, ...args) => execFileSync(process.execPath, [path.join(scripts, entry + '.cjs'), ...args, '--project-root', root], {
    encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir, DSH_HOME: path.join(dir, '.dsh') }
  });
  return { file, root, profile, run };
}
function sample() {
  return { version: 1, dsh: { defaultEnabled: false, defaultMaxGoalRounds: 10000, blockedAfterConsecutiveRounds: 1, maxTasks: 100000, maxActiveSubagents: 1000, maxRounds: 10000 } };
}
test('白名单拒绝越界值、多余字段、路径与凭据，并忽略旧浏览器尺寸字段', t => {
  assert.deepEqual(validateEnvironment(sample()), sample());
  assert.deepEqual(validateEnvironment({ version: 1 }), { version: 1 });
  for (const change of [env => env.token = 'x', env => env.dsh.expected = {}, env => env.dsh.maxTasks++, env => env.dsh.maxRounds = 0,
    env => env.dsh.defaultEnabled = 1]) {
    const env = sample(); change(env); assert.throws(() => validateEnvironment(env));
  }
  const legacy = { ...sample(), browser: { version: 1, enabled: true, defaultPreset: 'phone', presets: [{ id: 'phone', name: '手机', width: 390, height: 844 }], matrix: ['phone'], overrides: [] } };
  assert.equal(validateEnvironment(legacy).browser, undefined);
  const { root } = fixture(t);
  const saved = saveEnvironment(root, legacy, 'missing');
  assert.deepEqual(saved.environment, sample());
});
test('项目环境初次保存及修订冲突', t => {
  const { root } = fixture(t);
  assert.deepEqual(readEnvironment(root), { environment: { version: 1 }, revision: 'missing' });
  const first = saveEnvironment(root, sample(), 'missing');
  assert.deepEqual(readEnvironment(root), first);
  assert.throws(() => saveEnvironment(root, { version: 1 }, 'missing'), { status: 409 });
  const next = saveEnvironment(root, { version: 1 }, first.revision);
  assert.notEqual(first.revision, next.revision);
  assert.throws(() => saveEnvironment(root, sample(), first.revision), { status: 409 });
  assert.deepEqual(readEnvironment(root), next);
});
test('工作流预览不写文件，导入拆分且跳过本机设置，重复执行不混搭', t => {
  const { root, file, run, profile } = fixture(t);
  assert.match(run('init-workflow', '--models-from', file, '--dry-run'), /environment.json/);
  assert.equal(fs.existsSync(root), false);
  assert.match(run('init-workflow', '--models-from', file), /跳过本机设置/);
  assert.deepEqual(models.read(path.join(root, '_plan/model-routing.json')), profile.config);
  assert.deepEqual(readEnvironment(root).environment, profile.environment);
  fs.writeFileSync(file, JSON.stringify({ ...profile, environment: { version: 1 } }));
  assert.match(run('init-workflow', '--models-from', file), /未导入/);
  assert.deepEqual(readEnvironment(root).environment, profile.environment);
});
test('独立骨架参数不触碰本机设置，保留项目文件', t => {
  const { root, run } = fixture(t);
  fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'AGENTS.md'), 'original');
  assert.match(run('init-workflow', '--no-host-settings'), /跳过本机设置/);
  assert.equal(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), 'original');
});
test('模型命令支持方案与旧纯表，已有环境时拒绝混搭', t => {
  const { root, file, run, profile } = fixture(t);
  const info = JSON.parse(run('project-models', 'init', '--from', file));
  assert.deepEqual(models.read(info.file), profile.config);
  assert.deepEqual(readEnvironment(root).environment, profile.environment);
  fs.unlinkSync(info.file);
  assert.throws(() => models.initialize(root, file), /已有环境/);
  assert.equal(fs.existsSync(info.file), false);
  const old = path.join(root, 'legacy');
  assert.deepEqual(models.read(models.initialize(old, models.TEMPLATE).file), profile.config);
  assert.equal(readEnvironment(old).revision, 'missing');
});
test('拒绝不安全路径、超限方案及非独立文件，环境冲突回滚模型', t => {
  const { root, file, profile } = fixture(t);
  const outside = path.join(path.dirname(root), 'outside');
  fs.mkdirSync(outside); fs.mkdirSync(root);
  const target = path.join(root, '.devflow');
  fs.symlinkSync(outside, target, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => models.initialize(root, file), /链接/);
  assert.throws(() => saveEnvironment(root, sample(), 'missing'), /链接/);
  assert.deepEqual(fs.readdirSync(outside), []);
  fs.unlinkSync(target); fs.mkdirSync(target);
  fs.mkdirSync(path.join(target, 'environment.json.lock'));
  assert.throws(() => models.initialize(root, file), { status: 409 });
  assert.equal(fs.existsSync(path.join(root, '_plan/model-routing.json')), false);
  fs.writeFileSync(file, JSON.stringify({ ...profile, description: 'x'.repeat(192 * 1024) }));
  assert.throws(() => models.initialize(root, file), /192 KiB/);
  profile.config.description = 'x'.repeat(128 * 1024); fs.writeFileSync(file, JSON.stringify(profile));
  assert.throws(() => models.initialize(root, file), /128 KiB/);
  fs.linkSync(file, path.join(target, 'environment.json'));
  assert.throws(() => readEnvironment(root), /链接/);
});

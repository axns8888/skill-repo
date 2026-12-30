import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run } from '../scripts/lib/repair.cjs';
import { deploy, storage, DeploymentError } from '../scripts/lib/deployment.cjs';

const config = JSON.parse(fs.readFileSync(new URL('../../skills/axns-devflow/assets/model-routing.json', import.meta.url)));
const other = { ...config, description: '另一份配置' };
const options = { initialize: false, associate: false, worktree: false, branch: 'main', autopilot: false, execution: false };
const standard = '_plan/model-routing.json', flat = 'model-routing.json';
const agents = 'AGENTS.md', pilot = '_plan/autopilot.json';
const declaration = 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n';
const digest = text => createHash('sha256').update(text).digest('hex');
const legacyName = text => 'project-model-20261228-102030-000000001-' + digest(text).slice(0, 8) + '.json';
const oldName = () => 'project-' + randomUUID() + '.json';
const sha = /^[0-9a-f]{64}$/;
const hidden = /never-export|private-body|active_preset|[a-z]:[\\/]|[\\/]devflow-repair-/i;

function fixture(t) {
  const temp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temp, 'devflow-repair-'));
  const project = path.join(root, '项目'), home = path.join(root, 'data/deployments');
  const legacy = path.join(root, 'data/backups'), previous = process.env.DEVFLOW_DEPLOY_HOME;
  process.env.DEVFLOW_DEPLOY_HOME = home;
  fs.mkdirSync(project);
  t.after(() => {
    if (previous === undefined) delete process.env.DEVFLOW_DEPLOY_HOME;
    else process.env.DEVFLOW_DEPLOY_HOME = previous;
    assert.equal(path.dirname(root), temp);
    assert.match(path.basename(root), /^devflow-repair-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const file = name => path.join(project, name);
  function write(name, value, base = project) {
    const dest = path.join(base, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.isBuffer(value) || typeof value === 'string' ? value : JSON.stringify(value));
    return dest;
  }
  function repair(action, args = {}) {
    const result = run({ action, project, ...args });
    if (action !== 'repairDraft') assert.doesNotMatch(JSON.stringify(result), hidden);
    return result;
  }
  const list = () => repair('repairList');
  function plan(fields = { config }) {
    const args = { baseRevision: list().revision, ...fields };
    const preview = repair('repairPreview', args);
    assert.match(preview.revision, sha);
    assert.match(preview.sourceHash, sha);
    const apply = (extra = {}) => repair('repairApply', { ...args, revision: preview.revision, confirm: true, ...extra });
    return { apply, preview, args };
  }
  const call = (action, args = {}) => deploy({ action, project, ...args });
  function deployOther() {
    const payload = { config: other, options };
    const { revision } = call('preview', payload);
    return call('apply', { ...payload, revision, confirm: true }).record;
  }
  return { project, home, dir: storage(project), legacy, file, write, repair, list, plan, call, deployOther };
}

test('空目录诊断和预览零写入，确认后只创建模型表，原始摘要可复查', t => {
  const { project, dir, home, list, plan, file, call } = fixture(t);
  const before = list();
  assert.equal(before.state, 'missing'); assert.equal(before.currentHash, '');
  assert.equal(call('readProject').modelHash, '');
  assert.equal(before.target, standard); assert.deepEqual(before.sources, []);
  const { apply, preview } = plan();
  assert.equal(preview.models, Object.keys(config.models).length);
  assert.throws(() => apply({ confirm: 1 }));
  assert.throws(() => apply({ revision: before.revision }));
  assert.deepEqual(fs.readdirSync(project), []); assert.equal(fs.existsSync(home), false);
  const receipt = apply();
  assert.equal(receipt.verified, true); assert.equal(receipt.target, standard);
  assert.match(receipt.backup, /^repair-[a-f0-9-]+\.missing$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, receipt.backup))).missing, true);
  assert.deepEqual(fs.readdirSync(project), ['_plan']); assert.deepEqual(fs.readdirSync(file('_plan')), [flat]);
  const final = list();
  assert.equal(final.state, 'valid'); assert.equal(final.currentHash, preview.sourceHash);
  assert.equal(call('readProject').modelHash, digest(fs.readFileSync(file(standard))));
  assert.deepEqual(call('readProject').config, config);
  assert.deepEqual(call('history').records, []);
  assert.throws(() => apply()); assert.throws(() => plan({ config: other }), /有效/);
});

test('损坏根目录模型表按字节备份，发布前已落盘，不修改调度、环境或项目声明', t => {
  const { file, write, dir, list, plan, call } = fixture(t);
  write(agents, declaration); write(pilot, { version: 1, model_config_file: flat });
  write('.devflow/settings.json', { version: 1, model_association: null });
  write('.devflow/environment.json', { version: 1, dsh: { maxRounds: 77 } });
  const side = [agents, pilot, '.devflow/settings.json', '.devflow/environment.json'];
  const unchanged = side.map(key => fs.readFileSync(file(key)));
  const missing = list();
  assert.equal(missing.target, flat); assert.equal(missing.state, 'missing');
  const bad = Buffer.concat([Buffer.from('private-body'), Buffer.from([0xff, 0, 0x0d])]);
  write(flat, bad);
  assert.equal(list().state, 'invalid'); assert.equal(list().currentHash, digest(bad));
  const { apply } = plan();
  const rename = fs.renameSync;
  const hook = t.mock.method(fs, 'renameSync', (tmp, target) => {
    assert.equal(target, file(flat));
    const backup = fs.readdirSync(dir).find(name => name.endsWith('.bak'));
    assert.deepEqual(fs.readFileSync(path.join(dir, backup)), bad);
    return rename(tmp, target);
  });
  const receipt = apply();
  hook.mock.restore();
  assert.deepEqual(fs.readFileSync(path.join(dir, receipt.backup)), bad);
  assert.deepEqual(fs.readdirSync(dir), [receipt.backup]);
  assert.deepEqual(call('readProject').config, config);
  assert.deepEqual(side.map(key => fs.readFileSync(file(key))), unchanged);
  assert.equal(fs.existsSync(file(standard)), false);
});

test('认证历史的写前、写后模型可独立恢复；有效目标只读转候选，不返回项目其他内容', t => {
  const { dir, file, write, deployOther, list, repair, plan } = fixture(t);
  const previous = '\uFEFF' + JSON.stringify(config);
  write(standard, previous); write(agents, '# private-body\n');
  const record = deployOther();
  const result = list();
  assert.equal(result.state, 'valid'); assert.equal(result.sources.length, 2);
  const older = result.sources.find(source => source.label.startsWith('部署前'));
  const newer = result.sources.find(source => source.label.startsWith('部署后'));
  assert.equal(older.origin, 'history'); assert.match(newer.id, sha);
  const request = { baseRevision: result.revision, sourceId: older.id };
  assert.throws(() => repair('repairDraft', request));
  assert.deepEqual(repair('repairDraft', { ...request, confirm: true }), { target: standard, sourceHash: digest(previous), config });
  assert.deepEqual(JSON.parse(fs.readFileSync(file(standard))), other);
  write(standard, '{');
  assert.throws(() => repair('repairDraft', { ...request, confirm: true }));
  plan({ sourceId: older.id }).apply();
  assert.equal(fs.readFileSync(file(standard), 'utf8'), previous);
  write(standard, '{');
  plan({ sourceId: newer.id }).apply();
  assert.deepEqual(JSON.parse(fs.readFileSync(file(standard))), other);
  write(standard, '{');
  const { apply } = plan({ sourceId: older.id });
  fs.appendFileSync(path.join(dir, record + '.json'), ' ');
  assert.throws(() => apply(), /变化/);
  assert.deepEqual(list().sources, []);
  assert.equal(fs.readFileSync(file(standard), 'utf8'), '{');
});

test('旧项目备份仅接受两类真实命名、摘要和合法内容；使用或只读载入均单独确认', t => {
  const { file, write, legacy, list, plan, repair } = fixture(t);
  const text = JSON.stringify(config);
  write(legacyName(text), text, legacy); write(oldName(), other, legacy);
  for (const name of ['project-other.json', '20261228-011111-12345678.json', 'environment-' + randomUUID() + '.json',
    legacyName('wrong'), legacyName(text).replace('20261228', '20261332')]) write(name, text, legacy);
  write(oldName(), '{', legacy); write(oldName(), { config }, legacy);
  write(oldName(), { ...config, description: 'token=never-export' }, legacy);
  const outside = write('private-body', config);
  fs.linkSync(outside, path.join(legacy, oldName()));
  const { sources, warnings } = list();
  assert.equal(sources.length, 2);
  assert.ok(sources.every(row => row.origin === 'legacy'));
  assert.ok(warnings.some(row => row.includes('所属项目')));
  const sourceId = sources.find(row => plan({ sourceId: row.id }).preview.sourceHash === digest(text)).id;
  const { apply } = plan({ sourceId });
  assert.throws(() => apply(), /单独确认/);
  assert.throws(() => apply({ confirmLegacy: 1 }), /单独确认/);
  assert.equal(fs.existsSync(file(standard)), false);
  apply({ confirmLegacy: true });
  assert.equal(fs.readFileSync(file(standard), 'utf8'), text);
  const args = { baseRevision: list().revision, sourceId, confirm: true };
  assert.throws(() => repair('repairDraft', args), /单独确认/);
  assert.deepEqual(repair('repairDraft', { ...args, confirmLegacy: true }).config, config);
});

test('确认复核来源、目标、项目声明和候选完整内容，阻止同摘要参数之外的所有写入', t => {
  const { file, home, write, legacy, list, plan, repair } = fixture(t);
  write(flat, 'private-body');
  const name = oldName(); write(name, config, legacy);
  const { apply } = plan({ sourceId: list().sources[0].id });
  write(name, other, legacy);
  assert.throws(() => apply({ confirmLegacy: true }), /变化/);
  const proposed = plan();
  assert.throws(() => proposed.apply({ config: other }), /变化/);
  assert.throws(() => proposed.apply({ target: 'other.json' }));
  assert.throws(() => repair('repairPreview', { baseRevision: list().revision, sourceId: list().sources[0].id, config }));
  assert.throws(() => plan({ sourceId: '../fake.json' }));
  assert.throws(() => plan({ sourceId: '0'.repeat(64) }));
  write(agents, '# never-export');
  assert.throws(() => proposed.apply(), /变化/);
  const later = plan();
  write(flat, 'private-body ');
  assert.throws(() => later.apply(), /变化/);
  assert.equal(fs.readFileSync(file(flat), 'utf8'), 'private-body ');
  assert.equal(fs.existsSync(home), false);
});

test('非法、过大、含凭据、原型键或绝对路径的候选拒绝且不回显', t => {
  const { plan, write, list, home } = fixture(t);
  const disabled = structuredClone(config);
  disabled.models[config.presets[config.active_preset].default.tier].enabled = false;
  const proto = structuredClone(config); proto.models.constructor = proto.models.codex_main;
  const huge = structuredClone(config); huge.notes = Array(16).fill('x'.repeat(2000));
  for (let i = 0; i < 48; i++) huge.models['extra' + i] = { ...huge.models.codex_main, description: 'x'.repeat(2000) };
  for (const candidate of [null, {}, { config }, { ...config, unknown: true }, disabled, proto, huge,
    { ...config, stage_scenarios: { P0: ['planning'] } }, { ...config, notes: ['api_key=never-export'] },
    { ...config, description: 'C:\\never-export\\private' }, { ...config, description: '文'.repeat(900) }]) {
    assert.throws(() => plan({ config: candidate }), e => e instanceof DeploymentError && !hidden.test(e.message));
  }
  write(standard, Buffer.alloc(2 * 1024 * 1024 + 1));
  assert.throws(list, /过大/);
  assert.equal(fs.existsSync(home), false);
});

test('不追随越界、自定义或冲突的模型声明、旧版内联路由和硬链接', t => {
  const { write, file, list, home } = fixture(t);
  write(agents, declaration);
  for (const name of ['../other.json', file('never-export'), 'custom/model.json', '.devflow/settings.json']) {
    write(pilot, { version: 1, model_config_file: name });
    assert.throws(list, e => e instanceof DeploymentError && !hidden.test(e.message));
  }
  write(pilot, { version: 1, models: {}, tiers: {} });
  assert.throws(list, /内联/);
  write(pilot, { version: 1, model_config_file: flat });
  write(standard, 'private-body');
  assert.throws(list, /不一致/);
  write(flat, 'private-body');
  assert.throws(list, /多份/);
  fs.linkSync(file(flat), file('another'));
  assert.throws(list, /链接/);
  assert.equal(fs.existsSync(home), false);
});

test('项目父目录或备份目录是链接时拒绝读取，不能沿链接写外部文件', t => {
  const { file, write, home, legacy, list } = fixture(t);
  const junction = process.platform === 'win32' ? 'junction' : 'dir';
  const outside = write('other/model-routing.json', 'private-body');
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  fs.symlinkSync(path.dirname(outside), legacy, junction);
  assert.throws(list, e => e instanceof DeploymentError && !hidden.test(e.message));
  fs.symlinkSync(path.dirname(outside), file('_plan'), junction);
  assert.throws(list, e => e instanceof DeploymentError && !hidden.test(e.message));
  assert.equal(fs.readFileSync(outside, 'utf8'), 'private-body');
  assert.equal(fs.existsSync(home), false);
});

test('持权、在途任务、残留窗口、自动执行及各类锁均阻断已预览的修复', t => {
  const { dir, project, write, file, list, plan } = fixture(t);
  write(standard, 'private-body');
  const { apply } = plan();
  for (const [name, value = 'busy', base = project] of [['_plan/.active_plan'], ['_plan/active/t.pointer'],
    ['_plan/autopilot/t/window.json'], ['_plan/autopilot/t/stage.json', { task_id: 't', state: 'running' }],
    ['_plan/autopilot/.lock'], ['.git/axns-devflow.lock'], ['.lock', 'held', dir], ['old.pending', 'held', dir]]) {
    const blocker = write(name, value, base);
    assert.ok(list().warnings.some(s => s.includes('不能修复')));
    assert.throws(() => apply());
    assert.throws(() => plan());
    assert.equal(blocker, path.resolve(base, name));
    fs.unlinkSync(blocker);
  }
  write(agents, declaration); write(pilot, { version: 1, execution: { enabled: true } });
  assert.throws(() => plan(), /自动执行/);
  assert.equal(fs.readFileSync(file(standard), 'utf8'), 'private-body');
});

test('残留待核实备份拦截普通部署和回滚，保留只读核验入口', t => {
  const { dir, file, write, call, list, deployOther } = fixture(t);
  const record = deployOther();
  const pending = write('previous.pending', 'private-body', dir);
  assert.equal(call('history').records[0].id, record);
  assert.deepEqual(call('readProject').config, other);
  assert.equal(list().state, 'valid');
  const undo = call('rollbackPreview', { record });
  const preview = call('preview', { config, options });
  assert.throws(() => call('rollback', { record, revision: undo.revision, confirm: true }), /未完成/);
  assert.throws(() => call('apply', { config, options, revision: preview.revision, confirm: true }), /未完成/);
  assert.equal(fs.readFileSync(pending, 'utf8'), 'private-body');
  assert.deepEqual(JSON.parse(fs.readFileSync(file(standard))), other);
});

for (const operation of ['linkSync', 'renameSync']) {
  test(`发布后项目声明变化：${operation} 还原原始字节或缺失状态，不改并发修改`, t => {
    const { file, write, dir, plan } = fixture(t);
    const bad = Buffer.from([0xff, 0, 1]);
    if (operation === 'renameSync') write(standard, bad);
    const { apply } = plan();
    const original = fs[operation];
    const hook = t.mock.method(fs, operation, (tmp, dest) => {
      const output = original(tmp, dest);
      if (dest === file(standard)) write(agents, '# private-body');
      return output;
    });
    assert.throws(() => apply(), /已变化/);
    hook.mock.restore();
    if (operation === 'renameSync') assert.deepEqual(fs.readFileSync(file(standard)), bad);
    else assert.equal(fs.existsSync(file('_plan')), false);
    assert.equal(fs.readFileSync(file(agents), 'utf8'), '# private-body');
    assert.equal(fs.readdirSync(dir).length, 1);
    assert.match(fs.readdirSync(dir)[0], /\.(?:bak|missing)$/);
  });
}

test('发布后目标被外部改写，禁止覆盖对方内容，保留应急原文和待核实标记', t => {
  const { dir, write, file, plan, list } = fixture(t);
  write(flat, 'private-body');
  const { apply } = plan();
  const rename = fs.renameSync;
  const hook = t.mock.method(fs, 'renameSync', (tmp, dest) => {
    rename(tmp, dest);
    if (dest === file(flat)) write(flat, 'newer');
  });
  assert.throws(() => apply(), /人工核实/);
  hook.mock.restore();
  assert.equal(fs.readFileSync(file(flat), 'utf8'), 'newer');
  const names = fs.readdirSync(dir); assert.ok(names.some(name => name.endsWith('.pending')));
  assert.equal(fs.readFileSync(path.join(dir, names.find(name => name.endsWith('.bak'))), 'utf8'), 'private-body');
  assert.ok(list().warnings.length);
  assert.throws(() => plan(), /未完成/);
});

test('临时项目命令入口：只读诊断、预览、确认、回读与错误脱敏', t => {
  const { project, home, write } = fixture(t);
  const script = fileURLToPath(new URL('../scripts/deploy.cjs', import.meta.url));
  const cmd = (action, args = {}, fail = false) => {
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8', windowsHide: true, cwd: project, input: JSON.stringify({ action, project, ...args }),
      env: { ...process.env, DEVFLOW_DEPLOY_HOME: home, DSH_HOME: path.join(home, 'isolated') },
    });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, hidden);
    if (fail) { assert.equal(result.status, 1); assert.equal(result.stdout, ''); return; }
    assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  };
  write(flat, '{private-body');
  const { revision: baseRevision } = cmd('repairList');
  cmd('repairPreview', { baseRevision, config: { ...config, notes: ['token=never-export'] } }, true);
  const { revision, sourceHash } = cmd('repairPreview', { baseRevision, config });
  const result = cmd('repairApply', { baseRevision, config, revision, confirm: true });
  assert.equal(result.sourceHash, sourceHash);
  assert.equal(cmd('repairList').currentHash, sourceHash);
});

test('拒绝重复键遮蔽的旧表、原生无法解释的数字和超过原文限值的模型表', t => {
  const { list, write, legacy } = fixture(t);
  const text = JSON.stringify(config);
  write(oldName(), text.replace('{', '{"notes":["token=never-export"],'), legacy);
  write(oldName(), text.replace('"version":1', '"version":1.0'), legacy);
  write(oldName(), text.padEnd(128 * 1024 + 1), legacy);
  write(oldName(), { ...config, notes: ['嵌入字符："模型":1.0'] }, legacy);
  assert.equal(list().sources.length, 1);
});

test('暂存完成后旧源被替换，拒绝发布；应急备份无法核实时同样拒绝', t => {
  const { legacy, file, plan, write, list } = fixture(t);
  const name = oldName();
  write(name, config, legacy); write(flat, 'private-body');
  const { apply } = plan({ sourceId: list().sources[0].id });
  const save = fs.writeFileSync;
  const change = t.mock.method(fs, 'writeFileSync', (dest, ...rest) => {
    const result = save(dest, ...rest);
    if (typeof dest === 'number') save(path.join(legacy, name), JSON.stringify(other));
    return result;
  });
  assert.throws(() => apply({ confirmLegacy: true }), /变化/);
  change.mock.restore();
  assert.equal(fs.readFileSync(file(flat), 'utf8'), 'private-body');
  const retry = plan();
  const failed = t.mock.method(fs, 'writeFileSync', (dest, ...rest) => {
    if (typeof dest === 'string' && dest.endsWith('.bak')) return save(dest, 'partial');
    return save(dest, ...rest);
  });
  assert.throws(() => retry.apply(), /应急备份校验失败/);
  failed.mock.restore();
  assert.equal(fs.readFileSync(file(flat), 'utf8'), 'private-body');
});

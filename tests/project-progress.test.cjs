'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collect } = require('../skills/axns-devflow-ext-autopilot/scripts/lib/project-progress.cjs');
const id = '20261226-overview';
const record = `_plan/process/${id}`;
function put(root, file, data) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof data === 'string' ? data : JSON.stringify(data));
}
function fixture(t, active = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-overview-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  });
  if (!active) return root;
  put(root, 'AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n');
  put(root, '_plan/.active_plan', id);
  put(root, '_plan/autopilot.json', { version: 1, execution: { enabled: true, require_units: true, require_progress_manifest: true } });
  put(root, `${record}/plan.md`, '项目目标');
  const units = ['first', 'second'].map((unit, index) => {
    put(root, `${record}/${unit}.json`, { id: unit, goal: unit, inputs: ['plan.md'], write_scope: [record],
      done_when: ['核对结果'], stop_when: ['完成'], budget: { max_steps: 3, max_minutes: 3 } });
    return { id: unit, file: unit + '.json', depends_on: index ? ['first'] : [] };
  });
  put(root, `${record}/execution-plan.json`, { version: 1, task_id: id, title: '示例工单', units });
  return root;
}
function structure(root, tree) { put(root, '_plan/project-tree.json', { version: 1, tree }); }
const leaf = key => ({ id: key, title: '第一项', task_id: id, item_id: 'first', children: [] });

test('无项目、空目录和仅有规划文档时不推测工单与进度', t => {
  const root = fixture(t, false);
  put(root, '_plan/process/261226-progress-recovery/WBS.md', '未登记的文档');
  assert.deepEqual(collect(root), collect(null));
  structure(root, [{ id: 'planning', title: '规划', children: [{ id: 'batch', title: '待拆分' }] }]);
  const data = collect(root);
  assert.equal(data.tree[0].children[0].title, '待拆分');
  assert.equal(data.summary.total, null);
  assert.deepEqual(data.tasks, []);
});

test('活动工单沿用核心依赖判定，仅读取且不暴露运行态与环境', t => {
  const root = fixture(t);
  put(root, `${record}/delivery-items.json`, { version: 1, task_id: id, title: '<script>示例</script>', items: [
    { id: 'A', title: '核对资料', unit_ids: ['first'], acceptance: ['查看资料'], kind: 'business',
      environment: { version: 'v1', role: 'staff', account: 'private-account' } },
    { id: 'B', title: '二次核实', unit_ids: ['second'], acceptance: ['核对结果'], depends_on: ['A'], blocker: 'token=private-token' }] });
  const before = fs.readdirSync(root, { recursive: true });
  const data = collect(root);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }), before);
  assert.equal(data.summary.progress_text, '0/2');
  assert.equal(data.summary.blocked, 1);
  assert.equal(data.tasks[0].source, 'active');
  assert.deepEqual(data.tasks[0].items[1].waiting_for, ['A']);
  assert.equal(data.tree[0].children.length, 2);
  assert.ok(data.next_action);
  assert.doesNotMatch(JSON.stringify(data), /private-|<script>|environment|task_root|source_dispatch/);
});

test('多层映射按工单及验收项去重，补入未映射项', t => {
  const root = fixture(t);
  structure(root, [{ id: 'group', title: '一级', children: [{ id: 'phase', title: '二级', children: [leaf('x'), leaf('y')] }] }]);
  const data = collect(root);
  assert.equal(data.summary.total, 2);
  assert.equal(data.tree[0].children[0].children.length, 1);
  assert.equal(data.tree[1].children[0].children[0].item_id, 'second');
  assert.match(data.warnings.join(), /去重/);
});

test('循环标识、无效引用和损坏清单均不谎报总数', t => {
  const root = fixture(t);
  structure(root, [{ id: 'x', title: '上级', children: [leaf('x')] }]);
  const data = collect(root);
  assert.equal(data.summary.total, null);
  assert.equal(data.tree[0].task_id, id);
  assert.match(data.warnings.join(), /冲突/);
  structure(root, [{ ...leaf('missing'), item_id: 'missing' }]);
  assert.equal(collect(root).summary.total, null);
  structure(root, []);
  put(root, `${record}/execution-plan.json`, '{invalid-private-info');
  const damaged = collect(root);
  assert.equal(damaged.summary.total, null);
  assert.equal(damaged.tasks[0].summary.total, null);
  assert.doesNotMatch(JSON.stringify(damaged), /private-info/);
});

test('跨工单的同名验收项保留，归档项不覆盖活动建议', t => {
  const root = fixture(t), other = '20261226-archive';
  const dir = `_plan/process/${other}`;
  fs.cpSync(path.join(root, record), path.join(root, dir), { recursive: true });
  put(root, `${dir}/execution-plan.json`, { version: 1, task_id: other, units: [{ id: 'first', file: 'first.json' }] });
  put(root, `_plan/archive/${other}.pointer`, { task_id: other, status: 'completed' });
  structure(root, [leaf('a'), { ...leaf('b'), task_id: other }, leaf('c')]);
  const data = collect(root);
  assert.equal(data.summary.total, 3);
  assert.deepEqual(data.tasks.map(task => task.source), ['active', 'archive']);
  assert.ok(data.next_action.startsWith(id));
  assert.equal(data.tree[1].task_id, other);
});

test('换机后保留活动指针但无运行态时读取检查点，不继承执行权', t => {
  const original = fixture(t), copy = fixture(t);
  put(original, `_plan/autopilot/${id}/stage.json`, { task_id: id, stage: 'P0', state: 'ready',
    owner: 'original-writer', updated_at: new Date().toISOString() });
  const portable = require('../skills/axns-devflow-ext-autopilot/scripts/lib/portable.cjs');
  portable.checkpoint(original, { id, confirm: true });
  const file = `${record}/progress-checkpoint.json`;
  fs.copyFileSync(path.join(original, file), path.join(copy, file));
  const data = collect(copy);
  assert.equal(data.tasks[0].source, 'portable');
  assert.equal(data.tasks[0].owner, null);
  assert.equal(data.summary.total, 2);
  assert.ok(data.updated_at);
  assert.doesNotMatch(JSON.stringify(data), /original-writer/);
  assert.equal(fs.existsSync(path.join(copy, '_plan/autopilot')), false);
});

test('扫描不跟随工单目录链接，异常不泄露目标绝对路径', t => {
  const root = fixture(t), external = fixture(t);
  fs.symlinkSync(path.join(external, record), path.join(root, '_plan/process/20261226-linked'),
    process.platform === 'win32' ? 'junction' : 'dir');
  const data = collect(root);
  assert.deepEqual(data.tasks.map(task => task.task_id), [id]);
  assert.equal(data.summary.total, null);
  assert.match(data.warnings.join(), /路径/);
  assert.ok(!JSON.stringify(data).includes(path.basename(external)));
});

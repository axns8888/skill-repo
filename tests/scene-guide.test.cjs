'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const skill = path.resolve(__dirname, '../skills/axns-devflow');
const script = 'scripts/lib/scene-guide.cjs';
const { guide, sceneIds, optionalIds } = require(path.join(skill, script));
const read = file => fs.readFileSync(path.join(skill, file), 'utf8');

test('内置提示覆盖常用模板的 19 个场景，通用模板不要求补齐', () => {
  const full = JSON.parse(read('assets/model-routing.personal.json'));
  const generic = JSON.parse(read('assets/model-routing.json'));
  assert.equal(sceneIds.length, 19);
  assert.deepEqual([...sceneIds].sort(), Object.keys(full.scenarios).sort());
  for (const id of Object.keys(generic.scenarios)) assert.ok(sceneIds.includes(id), id);
  assert.equal(new Set(sceneIds.map(id => guide(id).action)).size, sceneIds.length);
});

test('所有意图、敏感性和登记组合只返回四条有界建议，不写回或暗示授权', () => {
  for (const scene of [...sceneIds, ...optionalIds, 'local_custom']) {
    assert.deepEqual(guide(scene), guide(scene, { intent: 'execute' }));
    for (const intent of ['read', 'execute', 'resume']) {
      for (const sensitive of [false, true]) for (const registered of [false, true]) {
        const options = Object.freeze({ intent, sensitive, registered });
        const result = guide(scene, options);
        assert.deepEqual(Object.keys(result).sort(), ['action', 'evidence', 'read', 'stop']);
        for (const text of Object.values(result)) {
          assert.equal(typeof text, 'string');
          assert.ok(text.trim() && text.length <= 160, `${scene}: ${text}`);
          assert.doesNotMatch(text, /已授权|已获授权|已派发|已选模|重新选模|已验收|自动授予/);
        }
        assert.deepEqual(result, guide(scene, options));
        result.action = '界面临时文本';
        assert.notEqual(guide(scene, options).action, result.action);
      }
    }
  }
  assert.throws(() => guide('implementation', { intent: 'write' }), /意图/);
});

test('只读意图优先于执行建议，诊断不重跑、不接管，不把零登记当无任务', () => {
  for (const scene of [...sceneIds, 'custom']) {
    const hint = guide(scene, { intent: 'read', sensitive: true, registered: true });
    assert.match(hint.action, /只读.*不登记.*不选模.*不构建.*不派发/);
    assert.match(hint.stop, /不写入.*不接管/);
    assert.match(hint.evidence, /现有正反例.*不补跑/);
  }
  const state = guide('coordination', { intent: 'read' });
  assert.match(state.evidence, /主线.*登记.*实际执行.*零不代表无工作/);
});

test('可选场景与内置表互斥，不把建议当作授权',()=>{
  assert.equal(optionalIds.length,13);
  for (const name of optionalIds){assert(!sceneIds.includes(name));assert.notDeepEqual(guide(name),guide('custom'));}
  assert.match(guide('release_deployment').stop,/不发布/);assert.match(guide('incident_response').action,/只读/);
  assert.match(guide('user_acceptance').stop,/不得代签/);
});
test('自定义与未知标识不猜场景、不回显输入或误用原型成员', () => {
  const custom = guide('custom_migration');
  assert.match(custom.read, /自定义场景/);
  assert.match(custom.action, /保留原场景.*不映射/);
  assert.match(custom.stop, /路由缺失.*仅暂停.*不静默替换/);
  for (const id of ['__proto__', 'constructor', 'toString', 'QUICK_FIX', '', undefined, 'x'.repeat(2048)]) {
    assert.deepEqual(guide(id), custom);
  }
  for (const id of sceneIds) assert.notDeepEqual(guide(id), custom);
});

test('局部修复保留原输入复测；一行权限修改不能沿用低风险假设', () => {
  const local = guide('quick_fix');
  assert.match(local.read, /原失败输入.*局部状态/);
  assert.match(local.action, /复现.*原输入复测.*不额外登记.*换窗.*无关构建/);
  assert.match(local.evidence, /回复.*修复前后/);
  assert.match(guide('simple_execution').action, /低风险.*不为此初始化目录或新增工单/);
  for (const id of ['simple_execution', 'quick_fix', 'implementation', 'custom']) {
    const risk = guide(id, { sensitive: true });
    assert.match(risk.read, /权限.*安全.*资金.*不可逆/);
    assert.match(risk.action, /反例.*复核/);
    assert.match(risk.evidence, /管理员可用.*普通账号被拒.*未验证.*不用构建或截图/);
    assert.match(risk.stop, /授权不足.*反例未验不通过/);
    if (id === 'simple_execution' || id === 'quick_fix') {
      assert.match(risk.action, /冲突.*不按行数/);
      assert.doesNotMatch(risk.action, /只做低风险|局部修复/);
    }
  }
});

test('登记和接续独立：保留领取回调、强制清单、执行权、人工与技术门禁', () => {
  for (const scene of [...sceneIds, 'custom']) {
    for (const intent of ['resume', 'execute']) {
      const hint = guide(scene, { intent, registered: true });
      assert.match(hint.action, /领取.*回调/);
      assert.match(hint.stop, /强制清单.*必需证据.*阻塞式人工验收.*不合入.*结案/);
      assert.match(hint.stop, /持权不明只读/);
    }
  }
  const resume = guide('documentation', { intent: 'resume' });
  assert.doesNotMatch(resume.action, /领取|回调/);
  assert.match(resume.read, /编号.*唯一计划.*版本.*执行权.*原回执/);
  assert.match(resume.action, /确认持权.*只续未完成/);
  assert.match(resume.evidence, /复用有效证据.*复核变化/);
  assert.match(resume.stop, /持权不明只读.*结果不明查原回执.*不重复写入/);
});

test('交权与故障：展示损坏查原记录，超时不抢占，结果未知不重试', () => {
  const handoff = guide('handoff');
  assert.match(handoff.action, /不换窗.*先交权再接管/);
  assert.match(handoff.stop, /心跳超时不代表停写.*不抢占/);
  const failure = guide('debugging');
  assert.match(failure.action, /展示缓存异常.*原始记录/);
  assert.match(failure.stop, /原回执.*不重复写入或派发/);
  assert.match(guide('escalation').action, /仅暂停相关动作/);
});

test('业务门禁区分实际页面、技术证据、人工确认和发布权限', () => {
  const web = guide('browser_operation');
  assert.match(web.action, /仅在需要网页.*一个执行者/);
  assert.match(web.stop, /副作用未获明确授权.*不重复提交/);
  assert.match(guide('testing').evidence, /退出码.*业务断言/);
  assert.match(guide('review').action, /纯复核不改实现/);
  const gate = guide('acceptance');
  assert.match(gate.action, /实现.*技术通过.*人工确认.*结案.*发布/);
  assert.match(gate.stop, /不授权发布.*必需证据不放行/);
});

test('需求到实施：按目标收窄读取范围，交付证据对应变化边界', () => {
  assert.match(guide('intake').action, /只追问.*不重复登记/);
  assert.match(guide('research').evidence, /出处.*适用条件/);
  assert.match(guide('planning').action, /跨会话.*唯一计划.*可验收任务.*小改动不补跑/);
  assert.match(guide('implementation').action, /跨模块.*契约.*回归/);
  assert.match(guide('frontend_implementation').evidence, /界面变化.*数据回读/);
  assert.match(guide('ui').evidence, /视口.*状态/);
  assert.match(guide('api_integration').action, /错误处理.*数据回读/);
  assert.match(guide('refactoring').evidence, /相同输入.*前后.*副作用/);
  assert.match(guide('documentation').action, /示例.*链接/);
});

test('技能入口中的命令可直接运行，输出与纯函数一致，错误选项不降级为执行提示', () => {
  // 仅开放脚本本身的读取权限，不依赖项目、安装目录、模型表或写权限。
  const run = args => spawnSync(process.execPath, ['--permission', `--allow-fs-read=${script}`, script, ...args], {
    cwd: skill, encoding: 'utf8', windowsHide: true,
  });
  const examples = read('SKILL.md').split(/\r?\n/).filter(line => line.startsWith(`node ${script} `));
  const cases = new Map([['quick_fix', {}], ['quick_fix --sensitive', { sensitive: true }],
    ['coordination --read-only', { intent: 'read' }], ['handoff --resume --registered', { intent: 'resume', registered: true }]]);
  for (const [example, options] of cases) {
    assert.ok(examples.includes(`node ${script} ${example}`), example);
    const args = example.split(' ');
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), guide(args[0], options));
  }
  for (const args of [[], ['quick_fix', '--apply'], ['quick_fix', '--read-only', '--resume']]) {
    const result = run(args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /用法/);
  }
});

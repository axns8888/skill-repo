'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const skills = ['axns-devflow'];
const directories = [
  '_doc', '_doc/demos', '_doc/scripts', '_doc/使用说明文档', '_doc/第三方插件文档',
  '_plan', '_plan/future', '_plan/guides', '_plan/ledger', '_plan/process', '_plan/project', '_plan/prompts', '_plan/templates',
];

function fixture(t, outsideRepository = false) {
  const cache = outsideRepository ? require('node:os').tmpdir() : path.join(repo, '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const dir = fs.mkdtempSync(path.join(cache, 'workflow-tests-'));
  t.after(() => {
    if (path.dirname(path.resolve(dir)) !== cache) throw new Error('Unexpected cleanup path');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
function run(skill, ...args) {
  return runWithEnv({ ...process.env, DSH_PROFILE_DIR: '' }, skill, ...args);
}
function runWithEnv(env, skill, ...args) {
  return spawnSync(process.execPath, [path.join(skill, 'scripts/init-workflow.cjs'), ...args], { encoding: 'utf8', env });
}
function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(file) : [file];
  });
}
function snapshot(root) {
  return new Map(filesUnder(root).map(file => [path.relative(root, file), fs.readFileSync(file)]));
}
test('initialization applies only the local DSH Team default; dry runs and replays do not write', t => {
  const root=fixture(t),skill=path.join(repo,'skills/axns-devflow');
  const dir=path.join(root,'profile'),modules=path.join(root,'node_modules/@deepseek-ai'),project=path.join(root,'project');
  const install=path.join(modules,'dsh'),patch=path.join(dir,'cordis.patch.yml');
  for(const folder of [dir,install,path.join(modules,'dsh-base'),path.join(modules,'dsh-agent-team'),project])fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(modules,'dsh-base/cordis.patch.yml'),"- insert:\n    - id: agent-team\n      name: '@deepseek-ai/dsh-agent-team'\n      config:\n        maxTasks: 256\n\n    - id: tool-agent-team\n");
  fs.writeFileSync(path.join(modules,'dsh-agent-team/README.md'),'Set `defaultEnabled: true`');
  const original="# local configuration\r\n- id: model-settings\r\n  config:\r\n    provider: local\r\n\r\n- id: agent-team\r\n  config:\r\n    maxTasks: 42\r\n    defaultEnabled: false # local\r\n";
  fs.writeFileSync(patch,original);
  const model=path.join(project,'model-routing.json');fs.copyFileSync(path.join(skill,'assets/model-routing.json'),model);const modelBefore=fs.readFileSync(model);
  // Isolate the legacy default test from the real desktop parameter table.
  const env={...process.env,DSH_PROFILE_DIR:dir,DSH_INSTALL_DIR:install,DEVFLOW_DSH_DESIRED_FILE:path.join(root,'desired.json')};
  const run=(...args)=>runWithEnv(env,skill,'--project-root',project,...args);
  const preview=run('--dry-run');assert.equal(preview.status,0,preview.stderr);assert.match(preview.stdout,/将开启/);assert.equal(fs.readFileSync(patch,'utf8'),original);assert.equal(fs.readdirSync(dir).length,1);
  const first=run();assert.equal(first.status,0,first.stderr);assert.match(first.stdout,/默认值：已开启；备份/);assert.equal(fs.readFileSync(patch,'utf8'),original.replace('defaultEnabled: false','defaultEnabled: true'));
  const backup=fs.readdirSync(dir).find(name=>name.endsWith('.bak'));assert.equal(fs.readFileSync(path.join(dir,backup),'utf8'),original);
  const second=run();assert.equal(second.status,0,second.stderr);assert.match(second.stdout,/无需改动/);assert.equal(fs.readdirSync(dir).length,2);assert.deepEqual(fs.readFileSync(model),modelBefore);
  const unknown="- id: agent-team\n  config: { maxTasks: 100 }\n";fs.writeFileSync(patch,unknown);const refused=run();assert.match(refused.stderr,/未应用/);assert.equal(fs.readFileSync(patch,'utf8'),unknown);assert.equal(fs.readdirSync(dir).length,2);
  const noTeam="# comment\n- id: model-settings\n  config:\n    provider: local\n";fs.writeFileSync(patch,noTeam);
  const added=run();assert.equal(added.status,0,added.stderr);
  assert.equal(fs.readFileSync(patch,'utf8'),noTeam.replace('- id: model-settings',"- id: agent-team\n  name: '@deepseek-ai/dsh-agent-team'\n  config:\n    maxTasks: 256\n    defaultEnabled: true\n\n- id: model-settings"));
});
function assertLocalLinks(root) {
  for (const file of filesUnder(root).filter(file => file.endsWith('.md'))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
      const href = match[1].split('#')[0];
      if (!href || /^[a-z]+:/i.test(href)) continue;
      assert.ok(fs.existsSync(path.resolve(path.dirname(file), href)), `${path.relative(root, file)} -> ${href}`);
    }
  }
}

for (const name of skills) {
  const skill = path.join(repo, 'skills', name);
  test(`${name}: new project has the complete structure, usable resources and valid links`, t => {
    const root = path.join(fixture(t), '中文 项目');
    const projectName = '项目 $& 示例';
    const result = run(skill, '--project-root', root, '--project-name', projectName);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`先进入项目目录 "${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"，再运行 node .*model-page\\.cjs`));
    assert.doesNotMatch(result.stdout, /model-page\.cjs"? --project-root/);
    assert.deepEqual(fs.readdirSync(root).sort(), ['_doc', '_plan']);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '_plan/model-routing.json'), 'utf8')),
      JSON.parse(fs.readFileSync(path.join(skill, 'assets/model-routing.personal.json'), 'utf8')));
    for (const dir of directories) {
      assert.ok(fs.statSync(path.join(root, dir)).isDirectory(), dir);
      assert.ok(fs.statSync(path.join(root, dir, 'README.md')).size > 0, dir);
    }
    for (const file of ['_plan/flow.md', '_plan/prompts/project.md', '_plan/prompts/stages.md',
      '_plan/guides/workflow.md', '_plan/guides/quality-gates.md', '_plan/guides/task-records.md', '_plan/prompts/project-upgrade.md',
      '_doc/使用说明文档/里程碑验收与反馈.md',
      '_plan/prompts/acceptance.json', '_plan/guides/acceptance.md', '_plan/guides/tool-integration.md',
      '_plan/prompts/architecture.md', '_plan/prompts/coding.md', '_plan/prompts/ui.md',
      '_plan/guides/engineering-standards.md', '_plan/guides/context-handoff.md', '_plan/guides/model-routing.md',
      '_plan/model-routing.json', '_plan/prompts/task-types.json', '_plan/project/README.md',
      '_plan/project/skill-usage.md', '_plan/project/coordination.md']) {
      assert.ok(fs.statSync(path.join(root, file)).size > 0, file);
    }
    const projectGuide = fs.readFileSync(path.join(root, '_plan/project/README.md'), 'utf8');
    const skillUsage = fs.readFileSync(path.join(root, '_plan/project/skill-usage.md'), 'utf8');
    const coordination = fs.readFileSync(path.join(root, '_plan/project/coordination.md'), 'utf8');
    assert.match(projectGuide, /项目自行维护/);
    assert.match(projectGuide, /不代表.*已安装.*可用或启用/);
    assert.match(skillUsage, /不代表技能已安装、当前会话可调用或项目已启用/);
    assert.match(coordination, /不另建竞争计划/);
    assert.match(coordination, /按项目明确启用配置和授权执行/);
    assert.ok(fs.readFileSync(path.join(root, '_plan/prompts/project.md'), 'utf8').includes(projectName));
    assert.ok(fs.readFileSync(path.join(root, '_plan/prompts/stages.md'), 'utf8').includes(`$${name}`));
    assert.ok(fs.readFileSync(path.join(root, '_plan/flow.md'), 'utf8').includes(`$${name}`));
    for (const file of filesUnder(root)) {
      assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\{\{(?:project_name|skill_name)\}\}/);
    }
    const windows = ['P0-open.md', 'P1-register.md', 'P2-execute.md', 'P3-review.md', 'P4-accept.md', 'P5-escalate.md'];
    assert.deepEqual(fs.readdirSync(path.join(root, '_plan/prompts/window')).sort(), windows);
    for (const runtime of ['.worktrees', '_plan/active', '_plan/archive', '_plan/registry.jsonl', '_plan/.active_plan']) {
      assert.ok(!fs.existsSync(path.join(root, runtime)), runtime);
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '_plan/prompts/acceptance.json'), 'utf8')),
      { version: 1, human_acceptance: { enabled: false, blocking: false } });
    assert.match(fs.readFileSync(path.join(root, '_plan/guides/tool-integration.md'), 'utf8'), /原生任务清单|编程器原生 Todo/);
    assert.match(fs.readFileSync(path.join(root, '_doc/使用说明文档/里程碑验收与反馈.md'), 'utf8'), /不替代.*技术验收.*结案/);
    assertLocalLinks(root);
  });

  test(`${name}: reruns preserve user changes and unrelated work, and restore missing files`, t => {
    const root = path.join(fixture(t), 'existing');
    fs.mkdirSync(root);
    const original = Buffer.from([0xef, 0xbb, 0xbf, 0x31, 0x0d, 0x0a]);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), original);
    fs.mkdirSync(path.join(root, '_plan'));
    fs.writeFileSync(path.join(root, '_plan/README.md'), original);
    fs.writeFileSync(path.join(root, 'business.txt'), 'unchanged');
    assert.equal(run(skill, '--project-root', root).status, 0);
    assert.deepEqual(fs.readFileSync(path.join(root, '_plan/README.md')), original);
    fs.appendFileSync(path.join(root, '_plan/prompts/project.md'), '\n用户已填写的项目约定\n');
    fs.writeFileSync(path.join(root, '_plan/prompts/acceptance.json'),
      JSON.stringify({ version: 1, human_acceptance: { enabled: true, blocking: true } }));
    fs.writeFileSync(path.join(root, '_plan/prompts/task-types.json'),
      JSON.stringify({ version: 1, types: { C: '项目既有类型', M: '修改' } }));
    fs.appendFileSync(path.join(root, '_plan/project/coordination.md'), '\n项目自定义协作约定\n');
    const before = snapshot(root);
    assert.equal(run(skill, '--project-root', root, '--project-name', 'another name').status, 0);
    assert.deepEqual(snapshot(root), before);
    fs.unlinkSync(path.join(root, '_plan/flow.md'));
    fs.unlinkSync(path.join(root, '_plan/project/skill-usage.md'));
    assert.equal(run(skill, '--project-root', root).status, 0);
    assert.deepEqual(snapshot(root), before);
    assert.deepEqual(fs.readFileSync(path.join(root, 'AGENTS.md')), original);
  });

  test(`${name}: upgrading an older workflow adds engineering resources without replacing current rules`, t => {
    const root = path.join(fixture(t), 'older-project');
    assert.equal(run(skill, '--project-root', root).status, 0);
    const additions = ['_plan/prompts/architecture.md', '_plan/prompts/coding.md',
      '_plan/guides/engineering-standards.md'];
    for (const file of additions) fs.unlinkSync(path.join(root, file));
    fs.writeFileSync(path.join(root, '_plan/prompts/project.md'), '现行基线见 project_v02.md\r\n');
    fs.writeFileSync(path.join(root, '_plan/prompts/project_v02.md'), '项目已有命名、注释和模块规范\r\n');
    fs.writeFileSync(path.join(root, '_plan/prompts/ui.md'), '已有 UI 规范及用户决定\r\n');
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '本项目读取 project_v02.md\r\n');
    const before = snapshot(root);
    const result = run(skill, '--project-root', root);
    assert.equal(result.status, 0, result.stderr);
    for (const [file, content] of before) {
      assert.deepEqual(fs.readFileSync(path.join(root, file)), content, file);
    }
    for (const file of additions) assert.ok(fs.statSync(path.join(root, file)).size > 0, file);
    assert.equal(snapshot(root).size, before.size + additions.length);
    assertLocalLinks(root);
  });

  test(`${name}: execution examples load in the read-only inspector without DSH and never activate or replace project settings`, t => {
    const root = path.join(fixture(t, true), 'tool-independent-project');
    assert.equal(run(skill, '--project-root', root).status, 0);
    assert.ok(!fs.existsSync(path.join(root, 'AGENTS.md')));
    const configFile = path.join(root, '_plan/autopilot.json');
    const inspector = path.join(repo, 'skills/axns-devflow-ext-autopilot/scripts/autopilot.cjs');
    const modelsFile = path.join(root, '_plan/model-routing.json');
    const originalModels = fs.readFileSync(modelsFile);
    for (const [mode, adapter] of [['session', 'session'], ['orca', 'command']]) {
      const example = path.join(root, `_plan/templates/execution-${mode}.json`);
      fs.copyFileSync(example, configFile);
      fs.writeFileSync(path.join(root, 'AGENTS.md'), 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n');
      const result = spawnSync(process.execPath, [inspector, 'status', '--project', root], {
        encoding: 'utf8', env: { ...process.env, ...(mode === 'orca' ? { AXNS_ORCA_BRIDGE_OPT_IN: '1' } : { AXNS_ORCA_BRIDGE_OPT_IN: '' }) } });
      assert.equal(result.status, 0, result.stderr);
      const status = JSON.parse(result.stdout);
      assert.equal(status.execution.enabled, false);
      assert.equal(status.execution.adapter, adapter);
      assert.equal(status.execution.require_units, true);
      assert.deepEqual(status.tasks, []);
      if (adapter === 'command') {
        assert.equal(status.execution.command.args.length, 1);
        assert.match(status.execution.command.args[0], /orca-bridge\.cjs$/);
        assert.doesNotMatch(JSON.stringify(status.execution.command), /dsh-bin|dsh-bridge/);
      }
      assert.ok(!fs.existsSync(path.join(root, '_plan/autopilot')), 'read-only status must not start a controller or reserve work');
    }
    // Existing live settings and locally edited examples are preserved by incremental initialization.
    const chosen = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    chosen.execution.enabled = true;
    chosen.execution.command.file = 'project-custom-node';
    fs.writeFileSync(configFile, JSON.stringify(chosen));
    fs.appendFileSync(path.join(root, '_plan/project/coordination.md'), '\nProject-specific receiver and fallback.\n');
    fs.writeFileSync(path.join(root, '_plan/templates/execution-session.json'), '{"project_custom_example":true}\n');
    const before = snapshot(root);
    assert.equal(run(skill, '--project-root', root).status, 0);
    assert.deepEqual(snapshot(root), before);
    assert.deepEqual(fs.readFileSync(modelsFile), originalModels);
    assertLocalLinks(root);
  });

  test(`${name}: dry-run never creates a new root or changes an existing project`, t => {
    const root = path.join(fixture(t), 'preview');
    assert.equal(run(skill, '--project-root', root, '--dry-run').status, 0);
    assert.ok(!fs.existsSync(root));
    assert.equal(run(skill, '--project-root', root).status, 0);
    const before = snapshot(root);
    assert.equal(run(skill, '--project-root', root, '--dry-run').status, 0);
    assert.deepEqual(snapshot(root), before);
  });

  test(`${name}: path conflicts fail before creating any workflow files`, t => {
    const root = path.join(fixture(t), 'conflict');
    fs.mkdirSync(path.join(root, '_plan/prompts'), { recursive: true });
    fs.writeFileSync(path.join(root, '_plan/prompts/project.md'), 'existing project');
    fs.writeFileSync(path.join(root, '_plan/project'), 'a file blocks the directory');
    const before = snapshot(root);
    assert.notEqual(run(skill, '--project-root', root).status, 0);
    assert.deepEqual(snapshot(root), before);
    assert.ok(!fs.existsSync(path.join(root, '_doc')));
  });

  test(`${name}: copied skill can initialize independently of the repository`, t => {
    const temp = fixture(t);
    const copied = path.join(temp, '可分享 技能');
    fs.cpSync(skill, copied, { recursive: true });
    const root = path.join(temp, '独立项目');
    const result = run(copied, '--project-root', root);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '_plan/prompts/acceptance.json'), 'utf8')),
      { version: 1, human_acceptance: { enabled: false, blocking: false } });
    assertLocalLinks(root);
  });

  test(`${name}: missing and invalid arguments fail without side effects`, t => {
    const root = path.join(fixture(t), 'untouched');
    for (const args of [[], ['--project-root'], ['--unknown'],
      ['--project-root', root, '--project-name', ''], ['--project-root', root, '--project-name', 'two\nlines']]) {
      assert.notEqual(run(skill, ...args).status, 0, JSON.stringify(args));
      assert.ok(!fs.existsSync(root));
    }
    assert.equal(run(skill, '--help').status, 0);
  });
}

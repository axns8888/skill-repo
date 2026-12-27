import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { smoke } from '../scripts/lib/smoke.cjs';

const route = { stage: 'P2', executor: 'dsh', provider: 'test-provider', model: 'group/test-model', reasoning: 'medium' };
const configHash = '1'.repeat(64);
const rows = entries => entries.map(e => JSON.stringify(e)).join('\n') + '\n';
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// 所有进程均用测试替身，渠道、命令包、宿主目录均为临时样本，不访问个人配置或调用模型。
function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'smoke-fixture-'));
  const project = path.join(root, '外部项目'), home = path.join(root, 'home'), prefix = path.join(root, 'runtime');
  const binDir = path.join(prefix, 'node_modules/@deepseek-ai/dsh');
  const fakeNode = path.join(prefix, 'node.exe'), cli = path.join(binDir, 'lib/bin.js');
  const originalNode = process.execPath, env = { DSH_HOME: process.env.DSH_HOME, NODE_OPTIONS: process.env.NODE_OPTIONS };
  t.after(() => {
    process.execPath = originalNode;
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const save = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  };
  save(fakeNode, ''); save(cli, '');
  save(path.join(binDir, 'package.json'), { name: '@deepseek-ai/dsh', version: '0.3.0-rc.4', bin: { dsh: 'lib/bin.js' },
    repository: { url: 'git+https://github.com/deepseek-ai/deepseek-harness.git' } });
  save(path.join(binDir, 'node_modules/yaml/dist/index.js'), 'exports.parse = JSON.parse;');
  save(path.join(project, 'AGENTS.md'), 'sensitive-value');
  save(path.join(project, 'dsh.cmd'), 'sensitive-value');
  save(path.join(project, '.env'), 'TEST_REF=sensitive-value');
  const host = { api: 'openai-responses', baseURL: 'https://example.invalid/v1', apiKeyEnv: 'TEST_REF',
    models: [{ id: route.model, reasoningEfforts: { medium: 'medium' }, maxTokens: 32768 }, { id: 'other' }] };
  const channel = (config = host) => save(path.join(home, 'profiles/desktop/cordis.patch.yml'), [
    { id: 'llm-pi-ai', config: { providers: { [route.provider]: config, other: { headers: { token: 'sensitive-value' } } } } },
    { id: 'headless-runner', config: { sessionId: 'sensitive-value' } },
    { insert: [{ id: 'user-tool', name: 'sensitive-value' }] },
  ]);
  channel();
  process.execPath = fakeNode; process.env.DSH_HOME = home; process.env.NODE_OPTIONS = 'sensitive-value';
  const request = { action: 'smoke', project, stage: route.stage, configHash, confirm: true };
  const report = { state: 'loaded', configHash, routes: [route] };
  const calls = [], options = {};
  t.mock.method(cp, 'execFile', (file, args, opts, done) => {
    const overlay = json(args[args.indexOf('--patch') + 1])[0].insert;
    const { cwd, env: { DSH_HOME: runtime } } = opts;
    const call = { file, args, opts, overlay, files: fs.readdirSync(cwd), manifest: json(path.join(runtime, 'profiles/headless/package.json')) };
    calls.push(call);
    return { stdin: { on() {}, end(input) {
      call.input = input;
      if (args.includes('--dump-config')) {
        done(null, JSON.stringify(options.changeOverlay ? [...overlay, { id: 'tool-fs' }] : overlay));
        return;
      }
      if (options.error) return done(options.error, 'sensitive-value');
      const sessionId = 'session-' + randomUUID();
      const stream = [{ type: 'session', sessionId, cwd }, { type: 'text', text: 'OK' },
        { type: 'final', sessionId, text: 'OK', reason: { kind: 'completed' } }];
      const identity = { provider: route.provider, model: route.model };
      const response = { ...identity, kind: 'pi-ai', stopReason: 'stop' };
      const finish = { type: 'finish', reason: { kind: 'stop' }, replayState: { response } };
      const events = [
        { type: 'session', id: sessionId, cwd, isSeeded: false, delegationDepth: 0 },
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: input }] } },
        { type: 'request/header', data: { header: { config: { ...identity, reasoningEffort: route.reasoning } } } },
        { type: 'request/context', data: identity },
        { type: 'assistant/message', data: { stream: [{ type: 'chunk', chunk: finish }],
          message: { role: 'assistant', source: { kind: 'model', ...identity },
          content: [{ type: 'reasoning', text: 'sensitive-value' }, { type: 'text', text: 'OK' }] } } },
        { type: 'turn/end', data: { reason: { kind: 'completed' } } },
      ];
      options.mutate?.(stream, events);
      if (!options.noLog) save(path.join(runtime, 'sessions/--empty--', sessionId, 'session.v4.jsonl'), rows(events));
      done(null, rows(stream));
    } } };
  });
  const run = async (req = request, snapshot = report) => {
    const result = await smoke(req, snapshot);
    assert.doesNotMatch(JSON.stringify(result), /sensitive-value|TEST_REF|example\.invalid|smoke-fixture/);
    assert.ok(result.evidence && Number.isFinite(Date.parse(result.time)));
    for (const call of calls) assert.equal(fs.existsSync(path.dirname(call.opts.cwd)), false);
    return result;
  };
  return { request, report, fakeNode, cli, project, home, calls, options, host, channel, run };
}

test('拒绝未独立确认、路由指纹失效、覆盖命令或提示词，不启动进程', async t => {
  const { request, report, calls, run } = fixture(t);
  for (const patch of [{ confirm: false }, { confirm: 'true' }, { stage: 'P5' }, { action: 'verifyProject' },
    { configHash: '' }, { configHash: '2'.repeat(64) }, { command: 'custom' }, { prompt: 'custom' }, { model: 'other' }]) {
    assert.equal((await run({ ...request, ...patch })).status, 'failed');
  }
  assert.equal((await run(request, { ...report, state: 'disabled' })).status, 'failed');
  for (const routes of [[], [route, route], [{ ...route, executor: 'other' }], [{ ...route, reasoning: '' }],
    [{ ...route, model: '--args' }], [{ ...route, provider: 'sk-sensitive-value' }]]) {
    assert.equal((await run(request, { ...report, routes })).status, 'unverified');
  }
  assert.equal(calls.length, 0);
});

test('只认本机已配置渠道与模型，拒绝项目内命令、主目录、临时目录和非安全参数', async t => {
  const { request, project, home, host, channel, run, calls } = fixture(t);
  for (const patch of [{ apiKeyEnv: '' }, { headers: { Authorization: 'sensitive-value' } }, { models: [] },
    { baseURL: 'https://example.invalid/?secret=sensitive-value' }, { api: 'custom' }, { models: [{ id: route.model }] }]) {
    channel({ ...host, ...patch });
    assert.equal((await run()).status, 'unverified');
  }
  channel();
  process.env.DSH_HOME = project;
  assert.equal((await run()).status, 'unverified');
  process.env.DSH_HOME = home;
  t.mock.method(os, 'tmpdir', () => request.project);
  assert.equal((await run()).status, 'unverified');
  process.execPath = path.join(project, 'dsh.cmd');
  assert.equal((await run()).status, 'unverified');
  assert.equal(calls.length, 0);
});

test('仅在全新无工具会话证据完整时通过；不转发宿主或项目内容', async t => {
  const { calls, fakeNode, cli, run, project, home } = fixture(t);
  const result = await run();
  assert.equal(result.status, 'verified');
  assert.deepEqual(Object.keys(result).sort(), [...Object.keys(route), 'evidence', 'time', 'status'].sort());
  for (const [key, value] of Object.entries(route)) assert.equal(result[key], value);
  assert.equal(calls.length, 2);
  const [preview, call] = calls;
  assert.equal(preview.args.at(-1), '--dump-config'); assert.equal(preview.input, '');
  assert.equal(call.file, fakeNode); assert.equal(call.args[0], cli);
  assert.equal(call.opts.shell, false); assert.equal(call.opts.killSignal, 'SIGKILL');
  assert.ok(call.opts.timeout > 0 && call.opts.timeout < 150000);
  assert.ok(call.opts.maxBuffer > 0 && call.opts.maxBuffer < 1024 * 1024);
  assert.deepEqual(call.args.slice(5), ['--permission-mode', 'read-only', '--approval-policy', 'never', '--json', '-']);
  assert.equal(call.input, 'Reply with exactly OK.'); assert.deepEqual(call.files, []);
  assert.notEqual(call.opts.cwd, project); assert.notEqual(call.opts.env.DSH_HOME, home);
  assert.equal(call.opts.env.NODE_OPTIONS, undefined); assert.equal(call.opts.env.PATH, undefined);
  assert.deepEqual(call.manifest.dsh.profile.bundles, []);
  assert.doesNotMatch(JSON.stringify(call), /sensitive-value|外部项目|sessionId|agent-instructions|tool-fs|tool-pwsh|agent-team|skill-filesystem/);
  const profile = call.overlay.find(row => row.id === 'llm-pi-ai').config.providers;
  assert.deepEqual(Object.keys(profile), [route.provider]); assert.equal(profile[route.provider].models.length, 1);
  assert.equal(profile[route.provider].models[0].maxTokens, 1024);
});

test('运行前复核隔离配置，新增工具时禁止实际调用', async t => {
  const { options, run, calls } = fixture(t);
  options.changeOverlay = true;
  assert.equal((await run()).status, 'unverified'); assert.equal(calls.length, 1);
});

test('进程成功和文本回显均不能替代本次请求与响应来源，缺证或矛盾均不验证', async t => {
  const { options, run, calls } = fixture(t);
  for (const mutate of [
    s => { s.at(-1).sessionId = 'old'; }, s => { s.at(-1).reason.kind = 'error'; },
    s => { s.at(-1).text = 'sensitive-value'; }, s => { s.splice(1, 0, { type: 'tool_call' }); },
    (_, e) => { e[0].isSeeded = true; }, (_, e) => { e[1].data.content[0].text = 'other'; },
    (_, e) => { e[2].data.header.config.reasoningEffort = 'high'; }, (_, e) => { e[2].data.header.tools = [{}]; },
    (_, e) => { e[3].data.model = 'other'; }, (_, e) => { e[4].data.message.source.provider = 'other'; },
    (_, e) => { e[4].data.stream = []; }, (_, e) => { e[4].data.stream[0].chunk.reason.kind = 'error'; },
    (_, e) => { e[4].data.stream[0].chunk.replayState.response.responseModel = 'different'; },
    (_, e) => { e[4].data.stream[0].chunk.replayState.response.providerThinkingLevel = 'high'; },
    (_, e) => { e[4].data.interrupted = true; }, (_, e) => { e.splice(2, 1); },
    (_, e) => { e.push({ type: 'tool/call' }); }, (_, e) => { e.push(e[4]); },
  ]) {
    options.mutate = mutate; assert.equal((await run()).status, 'unverified');
  }
  options.mutate = undefined; options.noLog = true;
  assert.equal((await run()).status, 'unverified');
  assert.equal(new Set(calls.map(c => c.opts.cwd)).size, calls.length / 2);
});

test('失败与超时不重试、不回显标准错误，结束后回收隔离目录', async t => {
  const { options, run, calls } = fixture(t);
  for (const killed of [false, true]) {
    options.error = Object.assign(new Error('sensitive-value'), { killed });
    assert.equal((await run()).status, 'failed');
  }
  assert.equal(calls.length, 4);
});

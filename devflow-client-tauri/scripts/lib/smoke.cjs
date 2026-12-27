'use strict';

// 单独确认后的原生回显。项目只提供已复核的路由标识，不提供命令、启动目录、配置层或输入。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');

const echo = {prompt:'Reply with exactly OK.',matches:text=>text==='OK'};
const fields = ['action', 'project', 'stage', 'configHash', 'confirm'];
const efforts = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:+/-]{0,127}$/.test(value) &&
  !/(?:^sk[-_]|token|password|secret|api[_-]?key|\.\.|\/\/)/i.test(value) && !Object.hasOwn(Object.prototype, value);

function inside(root, file) {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

function externalDir(dir, project) {
  if (!path.isAbsolute(dir) || /^[\\/]{2}/.test(dir) || inside(project, dir)) throw Error();
  const real = fs.realpathSync.native(dir);
  if (inside(project, real) || !fs.statSync(real).isDirectory()) throw Error();
  return real;
}

function localFile(root, relative, limit = 2 * 1024 * 1024) {
  const file = path.join(root, relative);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit || path.relative(file, fs.realpathSync.native(file))) throw Error();
  return file;
}

// 不执行 PATH 中的 dsh、包装脚本或 npm。便携版还可定位已安装 Node 旁的全局命令包。
function installation(project) {
  const node = fs.realpathSync.native(process.execPath);
  if (inside(project, node)) return;
  const prefixes = new Set([path.dirname(node), path.join(os.homedir(), 'AppData/Roaming/npm')]);
  if (process.platform === 'win32') {
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      if (!/^[a-z]:[\\/]/i.test(dir) || inside(project, dir) || /[\\/]node_modules[\\/]/i.test(dir)) continue;
      if (!fs.existsSync(path.join(dir, 'node.exe'))) continue;
      try {
        const prefix = externalDir(dir, project);
        if (prefixes.has(prefix) || inside(project, path.join(prefix, 'node_modules'))) continue;
        localFile(prefix, 'node.exe', 256 * 1024 * 1024);
        localFile(prefix, 'npm.cmd');
        const npm = JSON.parse(fs.readFileSync(localFile(prefix, 'node_modules/npm/package.json'), 'utf8'));
        if (npm.name === 'npm' && npm.bin?.npm === 'bin/npm-cli.js') prefixes.add(prefix);
      } catch { /* 便携版只从已安装 Node 的全局包目录发现命令入口。 */ }
    }
  } else prefixes.add(path.resolve(path.dirname(node), '../lib'));
  for (const prefix of prefixes) {
    try {
      const root = path.join(externalDir(prefix, project), 'node_modules/@deepseek-ai/dsh');
      if (inside(project, root) || inside(root, project)) continue;
      const info = JSON.parse(fs.readFileSync(localFile(root, 'package.json'), 'utf8'));
      if (info.name !== '@deepseek-ai/dsh' || info.bin?.dsh !== 'lib/bin.js' || !/^0\.3\./.test(info.version) ||
        info.repository?.url !== 'git+https://github.com/deepseek-ai/deepseek-harness.git') continue;
      const bin = localFile(root, 'lib/bin.js');
      const yaml = require(localFile(root, 'node_modules/yaml/dist/index.js'));
      return { node, bin, yaml };
    } catch { /* 非全局安装或版本不兼容，绝不回退到项目依赖。 */ }
  }
}

function parse(yaml, text) {
  const rows = yaml.parse(text, { maxAliasCount: 0, logLevel: 'silent' });
  if (!Array.isArray(rows ?? [])) throw Error();
  return rows ?? [];
}

// 仅读宿主已声明的渠道参数，绝不执行或复制其配置层；只接受官方凭据引用，不转发请求头。
function providerConfig(yaml, home, route) {
  let selected, disabled = false;
  for (const name of ['profiles/desktop/cordis.patch.yml', 'cordis.patch.yml']) {
    if (!fs.existsSync(path.join(home, name))) continue;
    for (const row of parse(yaml, fs.readFileSync(localFile(home, name), 'utf8'))) {
      if (row?.id !== 'llm-pi-ai') continue;
      if (Object.hasOwn(row, 'disabled')) disabled = row.disabled !== false;
      if (row.config) selected = row.config.providers?.[route.provider];
    }
  }
  if (disabled || !selected || !Array.isArray(selected.models)) return;
  const models = selected.models.filter(m => m?.id === route.model);
  if (models.length !== 1 || Object.keys(selected.headers ?? {}).length ||
    !['openai-responses', 'openai-completions', 'anthropic-messages'].includes(selected.api) ||
    typeof selected.apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(selected.apiKeyEnv)) return;
  const url = new URL(selected.baseURL);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return;
  const { reasoningEfforts, contextWindow, maxTokens } = models[0];
  const limits = [contextWindow, maxTokens, selected.defaultContextWindow, selected.defaultMaxTokens];
  if (limits.some(n => n !== undefined && (!Number.isSafeInteger(n) || n <= 0))) return;
  if (!reasoningEfforts || !Object.hasOwn(reasoningEfforts, route.reasoning) ||
    Object.entries(reasoningEfforts).some(([level, value]) => !efforts.includes(level) ||
      !(level === 'off' && value === null) && !(typeof value === 'string' && /^[a-z0-9_-]{1,32}$/i.test(value)))) return;
  const model = { id: route.model, reasoningEfforts, contextWindow: contextWindow ?? selected.defaultContextWindow,
    maxTokens: Math.min(maxTokens ?? selected.defaultMaxTokens ?? 1024, 1024) };
  return { api: selected.api, apiKeyEnv: selected.apiKeyEnv, baseURL: selected.baseURL, models: [model] };
}

// 全新空配置只插入下面的官方组件。只读预设依赖沙箱服务，不挂载任何文件、命令、技能或委派工具。
function composition(home, runtime, route, provider) {
  const row = (id, pkg = id, config) => ({ id, name: '@deepseek-ai/dsh-' + pkg, ...(config && { config }) });
  return [
    row('headless-startup', 'headless/startup'),
    { ...row('headless-runner', 'headless', { json: true }), inject: ['headlessStartup'] },
    { id: 'timer', name: '@deepseek-ai/cordis-plugin-timer' },
    row('llm'), row('session', 'session-store'), row('session-projection'), row('session-data-persisted'),
    row('session-persistence-jsonl', undefined, { root: path.join(runtime, 'sessions'), compression: 'none' }),
    row('tools'), row('tool-registry-native'), row('agent'), row('agent-loop'),
    row('system-prompt', undefined, { includeHarnessIdentity: false, includeRuntimeContext: false, personaPrefix: '' }),
    row('agent-default-model', undefined, { provider: route.provider, model: route.model, reasoningEffort: route.reasoning }),
    row('approval', 'user-approval', { policy: 'never' }),
    row('permission', 'permission-presets', { presets: { 'read-only': { sandbox: 'read-only', approval: 'never' } } }),
    row('sandbox-policy', undefined, { mode: 'read-only' }), row('sandbox', 'sandbox-local'),
    row('subprocess', 'subprocess-local'), row(process.platform === 'win32' ? 'pwsh-sandbox' : 'bash-sandbox'),
    row('credentials', 'credentials-local', { dshHome: home, watch: false }),
    row('llm-pi-ai', undefined, { providers: { [route.provider]: provider } }),
  ];
}

function launch(cli, cwd, runtime, patch, preview, prompt) {
  const env = { HOME: runtime, USERPROFILE: runtime, TEMP: runtime, TMP: runtime, TMPDIR: runtime,
    DSH_HOME: runtime, DSH_PERMISSION_MODE: 'read-only', DSH_TELEMETRY_DISABLED: '1' };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const args = [cli.bin, '--profile', 'headless', '--patch', patch, ...(preview ? ['--dump-config'] :
    ['--permission-mode', 'read-only', '--approval-policy', 'never', '--json', '-'])];
  return new Promise((resolve, reject) => {
    // 官方入口无外部工作进程；超时/过量输出均强制终止并等待 close 后再清理。
    const child = cp.execFile(cli.node, args, { cwd, env, windowsHide: true, shell: false, encoding: 'utf8',
      maxBuffer: 512 * 1024, timeout: preview ? 15000 : 90000, killSignal: 'SIGKILL' }, (error, stdout) => {
      if (error) reject(new Error(error.killed ? 'timeout' : 'failed'));
      else resolve(stdout);
    });
    child.stdin?.on('error', () => { /* 提前退出由进程回调统一拒绝，不能重试。 */ });
    child.stdin?.end(preview ? '' : prompt);
  });
}

function lines(text) {
  return text.trim().split(/\r?\n/).map(line => JSON.parse(line));
}

// 标准输出只有最终文本，不是模型证据。仅查看本次全新隔离目录中的单会话事件。
function verified(output, cwd, runtime, route, check) {
  const stream = lines(output), start = stream[0], final = stream.at(-1);
  if (start.type !== 'session' || start.cwd !== cwd || !/^session-[0-9a-f-]{36}$/.test(start.sessionId) ||
    final.type !== 'final' || final.sessionId !== start.sessionId || final.reason?.kind !== 'completed' ||
    !check.matches(final.text?.trim()) || stream.some(e => !['session', 'status', 'thinking', 'text', 'final'].includes(e.type)) ||
    stream.filter(e => e.type === 'session' || e.type === 'final').length !== 2) return false;
  const root = path.join(runtime, 'sessions');
  const only = dir => {
    const names = fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory());
    if (names.length !== 1) throw Error();
    return path.join(dir, names[0].name);
  };
  const dir = only(only(root));
  const logs = fs.readdirSync(dir).filter(name => /^session(?:\.v[1-9][0-9]*)?\.jsonl$/.test(name));
  if (logs.length !== 1 || path.basename(dir) !== start.sessionId) return false;
  const [meta, ...events] = lines(fs.readFileSync(localFile(dir, logs[0]), 'utf8'));
  if (meta.type !== 'session' || meta.id !== start.sessionId || meta.cwd !== cwd || meta.isSeeded !== false ||
    meta.parentSession || meta.delegationDepth !== 0 || events.some(e => e.type.startsWith('tool/') ||
      ['assistant/attempt', 'session/end-seed', 'llm/retry'].includes(e.type))) return false;
  const one = type => {
    const matching = events.filter(e => e.type === type);
    if (matching.length !== 1) throw Error();
    return matching[0].data;
  };
  const user = one('user/message'), header = one('request/header').header;
  const response = one('assistant/message'), message = response.message;
  const matches = source => source?.provider === route.provider && source.model === route.model;
  const terminal = response.stream?.at(-1)?.chunk;
  if (terminal?.type !== 'finish' || terminal.reason?.kind !== 'stop') return false;
  // 原生请求标识不等同于上游自行声明的实际标识；明确冲突时不能把固定回显当成通过。
  const actual = terminal.replayState?.response;
  if (actual?.kind !== 'pi-ai' || !matches(actual) || actual.stopReason !== 'stop' ||
    (actual.responseModel !== undefined && actual.responseModel !== route.model) ||
    (actual.providerThinkingLevel !== undefined && actual.providerThinkingLevel !== route.reasoning)) return false;
  const text = message.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  const verified = user.source?.kind === 'user' && user.content.length === 1 && user.content[0].type === 'text' && user.content[0].text === check.prompt &&
    matches(header.config) && header.config.reasoningEffort === route.reasoning && !header.tools?.length &&
    matches(one('request/context')) && message.role === 'assistant' && message.source?.kind === 'model' &&
    matches(message.source) && !response.interrupted && text === final.text.trim() && one('turn/end').reason?.kind === 'completed';
  if (verified && check.onProof) check.onProof({sessionId:start.sessionId, reply:text,
    route:{executor:'dsh',provider:header.config.provider,model:header.config.model,reasoning:header.config.reasoningEffort}});
  return verified;
}

async function probe(request, report, check) {
  const stage = typeof request?.stage === 'string' && /^P[0-4]$/.test(request.stage) ? request.stage : '';
  const result = { stage, executor: '', provider: '', model: '', reasoning: '' };
  const finish = (status, evidence) => ({ ...result, status, evidence, time: new Date().toISOString() });
  if (!stage || request.action !== 'smoke' || request.confirm !== true || Object.keys(request).some(k => !fields.includes(k)) ||
    typeof request.project !== 'string' || !path.isAbsolute(request.project) || report?.state !== 'loaded' ||
    typeof request.configHash !== 'string' || !/^[0-9a-f]{64}$/.test(request.configHash) || request.configHash !== report.configHash)
    return finish('failed', '请重新核验项目，并单独确认本次可能产生费用的调用。');
  const routes = Array.isArray(report.routes) ? report.routes.filter(item => item?.stage === stage) : [];
  if (routes.length !== 1 || routes[0].executor !== 'dsh') return finish('unverified', '仅支持单一的原生 DSH 路由，未发起调用。');
  const { provider, model, reasoning } = routes[0];
  if (!safeId(provider) || !safeId(model) || !efforts.includes(reasoning))
    return finish('unverified', '缺少可核实的渠道、模型或推理强度，未发起调用。');
  Object.assign(result, { executor: 'dsh', provider, model, reasoning });
  let dir, started = false;
  try {
    const project = fs.realpathSync.native(request.project);
    const cli = installation(project);
    if (!cli) return finish('unverified', '未找到受支持的本机全局 DSH 命令包，未发起调用。');
    const home = externalDir(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), project);
    if (inside(home, project)) return finish('unverified', '本机配置目录与项目重叠，未发起调用。');
    const channel = providerConfig(cli.yaml, home, result);
    if (!channel) return finish('unverified', '本机未找到可安全使用的同名渠道、模型及推理设置，未发起调用。');
    dir = fs.mkdtempSync(path.join(externalDir(os.tmpdir(), project), 'devflow-smoke-'));
    const cwd = path.join(dir, 'empty'), runtime = path.join(dir, 'runtime'), patch = path.join(dir, 'overlay.json');
    const profile = path.join(runtime, 'profiles/headless');
    fs.mkdirSync(cwd); fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ name: 'dsh-profile-headless', private: true,
      dependencies: {}, dsh: { profile: { bundles: [] } } }), { flag: 'wx' });
    const rows = composition(home, runtime, result, channel);
    fs.writeFileSync(patch, JSON.stringify([{ insert: rows }]), { flag: 'wx', mode: 0o600 });
    const dump = await launch(cli, cwd, runtime, patch, true);
    if (!isDeepStrictEqual(parse(cli.yaml, dump), JSON.parse(JSON.stringify(rows))))
      return finish('unverified', '原生运行时的隔离配置不符，未发起调用。');
    started = true;
    const output = await launch(cli, cwd, runtime, patch, false, check.prompt);
    try {
      if (verified(output, cwd, runtime, result, check)) return finish('verified', '同一全新会话的原生请求头、响应来源、推理强度与固定回显一致，未调用工具。');
    } catch { /* 缺失、损坏或不兼容的运行证据都不能按成功处理。 */ }
    return finish('unverified', '未取得完整、一致的本次原生模型请求和响应证据。');
  } catch (error) {
    if (!started) return finish('unverified', '本机原生运行环境或隔离配置不可用，未发起调用。');
    return finish('failed', error.message === 'timeout' ? '调用超时或输出超限，已停止，未重试。' : '原生调用失败，未重试。');
  } finally {
    if (dir) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
      catch { return finish('failed', '临时目录清理失败，可能已发起调用，请勿自动重试。'); }
    }
  }
}

// 生产入口永远是固定回显；不得透传调用方输入、测试钩子或工具。
const smoke = (request, report) => probe(request, report, echo);

// 仅供显式运行的原生集成测试。只有随机编号是变量，不能提交任意提示或项目内容。
async function orderProbe(request, report, challenge, onProof) {
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(challenge)) throw Error('验收编号无效');
  return probe(request,report,{onProof,
    prompt:`Compute totals of two lines: 3 units at 175 cents each and 2 units at 49 cents each. Return only JSON with challenge (exactly ${challenge}), units (number), cents (number). No Markdown.`,
    matches(text) { const answer=JSON.parse(text);return isDeepStrictEqual(answer,{challenge,units:5,cents:623}); }
  });
}
module.exports = { smoke, orderProbe };

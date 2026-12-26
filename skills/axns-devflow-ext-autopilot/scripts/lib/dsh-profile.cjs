#!/usr/bin/env node
'use strict';
// Allowlisted DSH profile parameters + desired-state tracking for axns-config-dsh-env-init.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');

const MAX_BYTES = 256 * 1024;
const hash = source => createHash('sha256').update(source).digest('hex');
const FIELDS = {
  defaultMaxGoalRounds: {
    id: 'goal-rounds', name: '@deepseek-ai/dsh-goal', key: 'defaultMaxGoalRounds', type: 'number', default: 256, min: 1, max: 10000,
    label: '自动续跑轮次上限', category: '目标续跑',
    hint: '新建目标未单独指定上限时的默认轮次；保存后需重启 DSH，且只影响之后新建的目标。'
  },
  blockedAfterConsecutiveRounds: {
    id: 'goal-blocked-threshold', name: '@deepseek-ai/dsh-tool-goal', key: 'blockedAfterConsecutiveRounds', type: 'number', default: 3, min: 1, max: 1000,
    label: '声明受阻前最少连续轮次', category: '目标续跑',
    hint: '同一阻塞条件连续达到该轮次后，模型才允许声明受阻。'
  },
  defaultEnabled: {
    id: 'agent-team', name: '@deepseek-ai/dsh-agent-team', key: 'defaultEnabled', type: 'boolean', default: false,
    label: '原生团队默认启用', category: '团队协作',
    hint: '由 DSH 参数表接管；旧 dsh-team-default.cjs 在期望值存在时跳过写入。'
  },
  maxTasks: {
    id: 'agent-team', name: '@deepseek-ai/dsh-agent-team', key: 'maxTasks', type: 'number', default: 256, min: 1, max: 100000,
    label: '团队任务看板上限', category: '团队协作',
    hint: '团队任务板的最大任务数量。'
  },
  maxActiveSubagents: {
    id: 'subagent', name: '@deepseek-ai/dsh-subagent', key: 'maxActiveSubagents', type: 'number', default: 8, min: 1, max: 1000,
    label: '并发子智能体上限', category: '子智能体',
    hint: '同一会话可同时活跃的子智能体数量。'
  },
  maxRounds: {
    id: 'tool-ralph', name: '@deepseek-ai/dsh-tool-ralph', key: 'maxRounds', type: 'number', default: 64, min: 1, max: 10000,
    label: 'Ralph 循环轮次上限', category: '循环执行',
    hint: 'Ralph 循环达到该轮次后停止；仅当本机已启用 Ralph 工具时生效。'
  }
};
const KEYS = Object.keys(FIELDS);

function patchFile(options = {}) {
  if (options.patchFile) return path.resolve(options.patchFile);
  if (process.env.DEVFLOW_DSH_PROFILE_PATCH) return path.resolve(process.env.DEVFLOW_DSH_PROFILE_PATCH);
  const profileDir = process.env.DSH_PROFILE_DIR || path.join(os.homedir(), '.dsh', 'profiles', 'desktop');
  return path.join(profileDir, 'cordis.patch.yml');
}
function desiredFile(options = {}) {
  if (options.desiredFile) return path.resolve(options.desiredFile);
  if (process.env.DEVFLOW_DSH_DESIRED_FILE) return path.resolve(process.env.DEVFLOW_DSH_DESIRED_FILE);
  return path.join(os.homedir(), '.dsh', 'devflow-dsh-settings.json');
}
function sourceOf(file) {
  if (!fs.existsSync(file)) return { source: '', revision: 'missing', eol: '\n', exists: false };
  if (fs.lstatSync(file).isSymbolicLink()) throw Error('配置文件是符号链接，拒绝读写');
  if (fs.statSync(file).size > MAX_BYTES) throw Error('配置文件超过 256 KiB');
  const source = fs.readFileSync(file, 'utf8');
  return { source, revision: hash(source), eol: source.includes('\r\n') ? '\r\n' : '\n', exists: true };
}
function entries(lines) {
  const starts = [];
  lines.forEach((line, index) => { const m = line.match(/^(\s*)-\s+(?:id|insert):/); if (m) starts.push({ index, base: m[1].length }); });
  return starts.map((entry, i) => {
    const end = starts.slice(i + 1).find(next => next.base <= entry.base)?.index ?? lines.length;
    return { start: entry.index, end, base: entry.base, lines };
  });
}
function entryName(block) {
  const pad = ' '.repeat(block.base + 2);
  for (let i = block.start; i < block.end; i++) {
    const line = block.lines[i], prefix = pad + 'name:';
    if (!line.startsWith(prefix)) continue;
    const m = line.slice(prefix.length).trim().match(/^(['"]?)([^'"\s#]+)\1?\s*$/);
    if (m) return m[2];
    if (m) return m[1];
  }
  return null;
}
function configRange(block) {
  const pad = ' '.repeat(block.base + 2);
  const header = new RegExp('^' + pad + 'config:\\s*$');
  for (let i = block.start; i < block.end; i++) {
    if (!header.test(block.lines[i])) continue;
    const indent = block.base + 2;
    let end = i + 1;
    while (end < block.end) {
      const line = block.lines[end];
      if (line.trim() && !/^\s/.test(line)) break;
      if (/^\s+\S/.test(line) && line.match(/^\s*/)[0].length <= indent) break;
      end++;
    }
    return { header: i, start: i + 1, end, indent };
  }
  return null;
}
function parseValue(line, key, type) {
  if (type === 'boolean') {
    const m = line.match(new RegExp('^ +' + key + ':\\s*(true|false)\\s*(?:#.*)?$'));
    return m ? m[1] === 'true' : null;
  }
  const m = line.match(new RegExp('^ +' + key + ':\\s*([-+]?\\d+)\\s*(?:#.*)?$'));
  return m ? Number(m[1]) : null;
}
function readDesired(options = {}) {
  const file = desiredFile(options);
  const current = sourceOf(file);
  if (!current.exists) return { desiredFile: file, desiredRevision: 'missing', exists: false, expected: {} };
  const doc = JSON.parse(current.source);
  if (!doc || doc.version !== 1 || !doc.expected || typeof doc.expected !== 'object' || Array.isArray(doc.expected)) throw Error('期望值文件格式无效');
  return { desiredFile: file, desiredRevision: current.revision, exists: true, expected: doc.expected, updated_at: doc.updated_at };
}
function validateValue(key, value) {
  const field = FIELDS[key];
  if (!field) throw Error('DSH 配置未知字段：' + key);
  if (field.type === 'boolean') { if (typeof value !== 'boolean') throw Error(field.label + ' 必须为布尔值'); return value; }
  if (!Number.isSafeInteger(value) || value < field.min || value > field.max) throw Error(field.label + ' 必须为 ' + field.min + '–' + field.max + ' 的整数');
  return value;
}
function validateSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw Error('DSH 配置必须为对象');
  for (const [key, value] of Object.entries(settings)) validateValue(key, value);
  return settings;
}
function read(options = {}) {
  const file = patchFile(options), current = sourceOf(file);
  const lines = current.source ? current.source.split(/\r?\n/) : [];
  const found = new Map();
  for (const block of entries(lines)) {
    const name = entryName(block);
    for (const [key, field] of Object.entries(FIELDS)) {
      if (name !== field.name) continue;
      const range = configRange(block);
      if (!range) continue;
      for (let i = range.start; i < range.end; i++) {
        const value = parseValue(lines[i], key, field.type);
        if (value !== null) found.set(key, value);
      }
    }
  }
  const desired = readDesired(options);
  const settings = {}, effective = {}, warnings = [];
  for (const [key, field] of Object.entries(FIELDS)) {
    const value = found.has(key) ? found.get(key) : null;
    settings[key] = value;
    effective[key] = value ?? field.default;
    if (value !== null) {
      try { validateValue(key, value); } catch { warnings.push(field.label + ' 当前值超出支持范围'); }
    }
  }
  const rows = KEYS.map(key => {
    const field = FIELDS[key], expected = Object.hasOwn(desired.expected, key) ? desired.expected[key] : null;
    const status = expected === null ? 'unset_expected' : effective[key] === expected ? 'matched' : 'different';
    return { key, label: field.label, component: field.name, configKey: field.key, category: field.category, type: field.type,
      default: field.default, min: field.min ?? null, max: field.max ?? null, current: effective[key], configured: settings[key],
      expected, status, hint: field.hint };
  });
  return { patchFile: file, revision: current.revision, exists: current.exists, settings, effective, warnings,
    desiredFile: desired.desiredFile, desiredRevision: desired.desiredRevision, desiredExists: desired.exists, expected: desired.expected,
    rows, fields: Object.fromEntries(KEYS.map(key => [key, { label: FIELDS[key].label, hint: FIELDS[key].hint, default: FIELDS[key].default,
      type: FIELDS[key].type, min: FIELDS[key].min ?? null, max: FIELDS[key].max ?? null, component: FIELDS[key].name, category: FIELDS[key].category }])),
    scope: 'dsh_profile', applies_to: 'new_sessions_only', restart_required: true };
}
function atomicWrite(file, source, eol) {
  const temporary = file + '.tmp-' + randomUUID();
  try {
    fs.writeFileSync(temporary, source, { flag: 'wx' });
    try { fs.renameSync(temporary, file); }
    catch (error) { if (process.platform !== 'win32') throw error; fs.copyFileSync(temporary, file); fs.unlinkSync(temporary); }
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function backupOf(file) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  const backup = file + '.bak-dsh-settings-' + stamp;
  fs.copyFileSync(file, backup);
  return backup;
}
function saveExpected(options = {}) {
  const expected = validateSettings(options.expected ?? {});
  const file = desiredFile(options), current = sourceOf(file);
  if (options.desiredRevision !== current.revision) throw Object.assign(Error('期望值已被其他窗口修改；请重新加载后再保存'), { status: 409 });
  const doc = { version: 1, expected, updated_at: new Date().toISOString() };
  const source = JSON.stringify(doc, null, 2) + '\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const backupFile = current.exists ? backupOf(file) : null;
  atomicWrite(file, source, '\n');
  return { ...read({ patchFile: patchFile(options), desiredFile: file }), backupFile, saved: true };
}
function plan(options = {}) {
  const state = read(options);
  const changes = state.rows.filter(row => row.status === 'different').map(row => ({
    key: row.key, label: row.label, component: row.component, configKey: row.configKey, from: row.current, to: row.expected
  }));
  const skipped = state.rows.filter(row => row.status !== 'different').map(row => ({ key: row.key, label: row.label, status: row.status }));
  return { ...state, changes, skipped, unchanged: changes.length === 0 };
}
function write(options = {}) {
  const settings = validateSettings(options.settings);
  const file = patchFile(options), current = sourceOf(file);
  if (options.revision !== current.revision) throw Object.assign(Error('DSH 配置已被其他窗口修改；请重新加载后再保存'), { status: 409 });
  const eol = current.eol;
  const lines = current.source ? current.source.split(/\r?\n/) : [];
  if (current.source.endsWith('\n')) lines.pop();
  for (const [key, value] of Object.entries(settings)) {
    const field = FIELDS[key];
    let target = null;
    for (const block of entries(lines)) if (entryName(block) === field.name && configRange(block)) { target = block; break; }
    if (!target) {
      if (lines.length && lines[lines.length - 1].trim()) lines.push('');
      lines.push('- id: ' + field.id, '  name: \'' + field.name + '\'', '  config:', '    ' + key + ': ' + value);
      continue;
    }
    const range = configRange(target);
    const linePattern = new RegExp('^ +' + key + ':\\s*');
    let updated = false;
    for (let i = range.start; i < range.end; i++) {
      if (linePattern.test(lines[i])) { lines[i] = ' '.repeat(range.indent + 2) + key + ': ' + value; updated = true; break; }
    }
    if (updated) continue;
    let insertAt = range.end;
    while (insertAt > range.start && lines[insertAt - 1].trim() === '') insertAt--;
    lines.splice(insertAt, 0, ' '.repeat(range.indent + 2) + key + ': ' + value);
  }
  const nextSource = lines.join(eol) + eol;
  if (Buffer.byteLength(nextSource) > MAX_BYTES) throw Error('DSH 配置超过 256 KiB');
  const backupFile = current.exists ? backupOf(file) : null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicWrite(file, nextSource, eol);
  return { ...read({ patchFile: file, desiredFile: desiredFile(options) }), backupFile, saved: true };
}
function applyExpected(options = {}) {
  const preview = plan(options);
  if (preview.unchanged) return { status: 'unchanged', ...preview, backupFile: null };
  const settings = Object.fromEntries(preview.changes.map(change => [change.key, change.to]));
  const result = write({ patchFile: preview.patchFile, desiredFile: preview.desiredFile, revision: preview.revision, settings });
  return { status: 'updated', ...plan({ patchFile: preview.patchFile, desiredFile: preview.desiredFile }), backupFile: result.backupFile, applied: preview.changes };
}

module.exports = { FIELDS, KEYS, patchFile, desiredFile, read, readDesired, saveExpected, plan, write, applyExpected, validateSettings, hash };

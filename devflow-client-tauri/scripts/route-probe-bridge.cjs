'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { pathToFileURL } = require('node:url');

const MAX_DOC = 256 * 1024, MAX_FILE = 512 * 1024, MAX_FILES = 120;
const PATCH = () => path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
const SESSIONS = () => path.join(os.homedir(), '.dsh', 'storages', 'session_projcache', 'sessions');

function allowedModels() {
  const text = fs.readFileSync(PATCH(), 'utf8');
  const start = text.indexOf('allowedModels:');
  if (start < 0) throw Error('缺少子智能体允许模型列表');
  const end = text.indexOf('\n- id: subagent\n', start);
  const block = text.slice(start, end < 0 ? undefined : end);
  return [...block.matchAll(/provider:\s*(\S+)[\s\S]*?model:\s*(\S+)/g)].map(m => ({ provider: m[1], model: m[2] }));
}

function readReceipts(decode) {
  const dir = SESSIONS();
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter(name => name.endsWith('.json')).map(name => {
    const file = path.join(dir, name);
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > MAX_FILE) return null;
      return { file, mtime: stat.mtimeMs };
    } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_FILES);
  const seen = new Set(), rows = [];
  for (const item of files) {
    let raw;
    try { raw = fs.readFileSync(item.file, 'utf8'); } catch { continue; }
    const decoded = decode(raw);
    if (!decoded || seen.has(decoded.marker)) continue;
    seen.add(decoded.marker); rows.push(decoded);
  }
  return rows;
}

async function run(action, input) {
  if (!['plan', 'receipts'].includes(action)) throw Error('操作无效');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('参数无效');
  const lib = await import(pathToFileURL(path.resolve(__dirname, '..', 'src', 'lib', 'route-probe.js')).href);
  if (action === 'plan') {
    const doc = input.doc;
    if (!doc || typeof doc !== 'object' || Buffer.byteLength(JSON.stringify(doc)) > MAX_DOC) throw Error('模型表无效或过大');
    const plan = lib.buildProbePlan(doc, allowedModels());
    const receipts = readReceipts(lib.decodeReceipt);
    return { plan, comparison: lib.matchReceipts(plan, receipts) };
  }
  const plan = input.plan && typeof input.plan === 'object' ? input.plan : null;
  if (plan && (!Array.isArray(plan.probes) || plan.probes.length > 64)) throw Error('探针计划无效');
  const receipts = readReceipts(lib.decodeReceipt);
  return plan ? lib.matchReceipts(plan, receipts) : { receipts };
}

async function main() {
  const [action, data] = process.argv.slice(2);
  return run(action, JSON.parse(data));
}

if (require.main === module) main().then(result => process.stdout.write(JSON.stringify(result)))
  .catch(() => { process.exitCode = 1; });
module.exports = { allowedModels, readReceipts, run, main };

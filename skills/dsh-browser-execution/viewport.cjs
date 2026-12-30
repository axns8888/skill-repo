'use strict';
// Read-only viewport verification for browser tasks.
// Target CSS viewport sizing is owned solely by the installed dsh-control-windows
// plugin (default open size / per-call explicit viewport). Devflow never stores,
// dispatches or calibrates viewport sizes; it only verifies the plugin's returned
// measurement and reports mismatches explicitly.
function verifyResult(result) {
  const data = result?.meta && typeof result.meta === 'object' ? result.meta : result;
  const fail = reason => ({ verified: false, reason, observed: data?.viewport ?? null, opened: data?.opened?.id ?? null });
  if (!data || typeof data !== 'object') return fail('VIEWPORT_VERIFY_FAILED: 缺少新建标签的返回结果');
  if (data.ok === false || result?.isError === true) return fail(`VIEWPORT_VERIFY_FAILED: 新建标签失败：${data?.viewport?.reason || data.verificationNote || '未知原因'}`);
  const openedId = data.opened?.id ?? data.tab?.id ?? null;
  if (!openedId) return fail('VIEWPORT_VERIFY_FAILED: 返回结果缺少 opened.id，无法交接后续业务操作');
  const vp = data.viewport;
  if (!vp || vp.status !== 'applied_verified') return fail(`VIEWPORT_VERIFY_FAILED: 插件未应用并验证目标 CSS 视口（status=${vp?.status || 'absent'}）`);
  const request = vp.requested;
  if (!request || !Number.isInteger(request.width) || !Number.isInteger(request.height))
    return fail('VIEWPORT_VERIFY_FAILED: 返回结果缺少有效的目标 CSS 视口');
  for (const [label, actual] of [['created', vp.created], ['actual', vp.actual], ['final', vp.final]]) {
    // created is the initial size before adjustment; only post-adjustment actual/final must match.
    if (label === 'created') continue;
    if (actual && (actual.width !== request.width || actual.height !== request.height))
      return fail(`VIEWPORT_VERIFY_FAILED: ${label} 实测视口 ${actual.width}×${actual.height} 未达到目标 ${request.width}×${request.height}`);
  }
  return { verified: true, opened: openedId, target: { width: request.width, height: request.height }, observed: vp };
}
function main(argv) {
  const action = argv.shift();
  if (action !== 'verify') throw Error('用法：viewport.cjs verify --result <MCP结果JSON> 或 --result-file <路径>');
  const opts = {};
  while (argv.length) {
    const arg = argv.shift(), name = arg.slice(2);
    if (!arg.startsWith('--') || !['result','result-file'].includes(name) || Object.hasOwn(opts,name)) throw Error('参数无效或重复：' + arg);
    opts[name] = argv.shift();
    if (!opts[name] || opts[name].startsWith('--')) throw Error('缺少参数值：' + arg);
  }
  if (!opts.result && !opts['result-file']) throw Error('verify 需要 --result <json> 或 --result-file <路径>');
  const raw = opts['result-file'] ? require('node:fs').readFileSync(opts['result-file'],'utf8') : opts.result;
  let parsed; try { parsed = JSON.parse(raw.replace(/^\uFEFF/,'')); } catch { throw Error('新建标签结果不是合法 JSON'); }
  const outcome = verifyResult(parsed);
  if (!outcome.verified) process.exitCode = 1;
  return outcome;
}
if (require.main === module) Promise.resolve().then(() => main(process.argv.slice(2)))
  .then(value => console.log(JSON.stringify(value))).catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { verifyResult, main };

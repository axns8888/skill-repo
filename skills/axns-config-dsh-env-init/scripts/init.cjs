#!/usr/bin/env node
'use strict';
// axns-config-dsh-env-init: detect and apply DSH profile parameters from the DevFlow table.
const profile = require('../../axns-devflow-ext-autopilot/scripts/lib/dsh-profile.cjs');

const args = process.argv.slice(2);
const allowed = ['--check', '--apply', '--confirm', '--json'];
const unknown = args.filter(arg => !allowed.includes(arg));
if (unknown.length) { console.error('未知参数：' + unknown.join('、') + '；仅支持 --check / --apply --confirm / --json'); process.exit(1); }
const apply = args.includes('--apply'), confirm = args.includes('--confirm'), asJson = args.includes('--json');

function render(state, applied) {
  const labels = { matched: '已生效', different: '有差异', unset_expected: '未设置期望值' };
  const lines = [];
  lines.push('DSH 配置：' + state.patchFile + (state.exists ? '' : '（尚不存在）'));
  lines.push('期望值：' + state.desiredFile + (state.desiredExists ? '' : '（尚不存在，先在配置中心「DSH 参数设置」页保存期望值）'));
  lines.push('');
  lines.push('参数名称 | 组件 | 当前值 | 期望值 | 状态');
  for (const row of state.rows) lines.push([row.label, row.component, row.configured === null ? '默认 ' + row.current : String(row.current), row.expected === null ? '未设置' : String(row.expected), labels[row.status] ?? row.status].join(' | '));
  lines.push('');
  if (applied) {
    lines.push('结果：已按差异修改 ' + (state.applied?.length ?? 0) + ' 项，跳过 ' + state.skipped.length + ' 项。');
    if (state.backupFile) lines.push('备份：' + state.backupFile);
    lines.push('重启 DSH 后在新会话复核；已有目标需单独通过目标编辑修改上限。');
  } else if (state.unchanged) lines.push('结果：一致，无需修改。');
  else lines.push('结果：检测到 ' + state.changes.length + ' 项差异；请向用户展示后，再运行 --apply --confirm。');
  return lines.join('\n');
}

try {
  if (apply && !confirm) {
    const preview = profile.plan();
    if (asJson) console.log(JSON.stringify({ ...preview, needs_confirmation: true }, null, 2));
    else { console.log(render(preview, false)); console.error('只读预览，未修改任何文件；确认后运行 --apply --confirm。'); }
    process.exitCode = 2;
  } else if (apply) {
    const result = profile.applyExpected();
    if (asJson) console.log(JSON.stringify(result, null, 2));
    else console.log(render(result, true));
  } else {
    const preview = profile.plan();
    if (asJson) console.log(JSON.stringify(preview, null, 2));
    else console.log(render(preview, false));
  }
} catch (error) {
  console.error('DSH 环境初始化失败：' + error.message);
  process.exitCode = 1;
}

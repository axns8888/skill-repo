#!/usr/bin/env node
'use strict';
let DeploymentError;

async function main() {
  const engine = require('./lib/deployment.cjs');
  DeploymentError = engine.DeploymentError;
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 192 * 1024) throw new DeploymentError('部署请求过大');
    chunks.push(chunk);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const result = ['unitPreview','unitExport'].includes(request?.action) ? await require('./lib/unit-draft.cjs').run(request)
    : ['repairList','repairDraft','repairPreview','repairApply'].includes(request?.action)
    ? await require('./lib/repair.cjs').run(request)
    : request?.action === 'handoffCheck' ? await require('./lib/handoff.cjs').run(request)
    : ['pilotRead','pilotSave','pilotExport','pilotFacts'].includes(request?.action)
    ? await require('./lib/pilot-store.cjs').run(request)
    : ['verifyProject', 'previewScene', 'smoke'].includes(request?.action)
    ? await require('./lib/verification-entry.cjs').run(request)
    : engine.deploy(request);
  process.stdout.write(JSON.stringify(result) + '\n');
}

main().catch(error => {
  // Never echo validation details, target contents, or host paths to the client.
  console.error(DeploymentError && error instanceof DeploymentError ? error.message : '部署失败，请检查项目配置、文件权限及客户端资源');
  process.exitCode = 1;
});

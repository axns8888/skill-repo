const isTauri = () => typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

async function call(name, args = {}) {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke(name, args);
  }
  const res = await fetch('/client-api/' + name, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args)
  });
  const data = await res.json().catch(() => ({ error: '本地服务返回无效响应' }));
  if (!res.ok) throw Error(data.error || ('请求失败 ' + res.status));
  return data;
}

async function routeCall(name, args) {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke(name, args);
  }
  const endpoints = { routeProbePlan: '/api/route-probe/plan', routeProbeReceipts: '/api/route-probe/receipts', promptLoad: '/api/prompts/load', promptSave: '/api/prompts/save', skillEnvProbe: '/api/skills/probe', skillInventory: '/api/skills/inventory', skillUpdate: '/api/skills/update' };
  const endpoint = endpoints[name];
  const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const data = await res.json().catch(() => ({ error: '本地服务返回无效响应' }));
  if (!res.ok) throw Error(data.error || ('请求失败 ' + res.status));
  return data;
}

export const api = {
  load: () => call('configLoad'),
  save: (doc, revision) => call('configSave', { doc, revision }),
  importText: text => call('configImport', { text }),
  exportText: () => call('configExport'),
  validate: text => call('configValidate', { text }),
  resetBaseline: () => call('configResetBaseline'),
  restoreBackup: name => call('configRestoreBackup', { name }),
  projectLoad: () => call('projectLoad'),
  projectSave: (settings, revision, doc) => call('projectSave', { settings, revision, doc }),
  templatePreview: (doc, source) => call('templatePreview', { doc, source }),
  templateApply: (doc, source, keys, revision) => call('templateApply', { doc, source, keys, revision }),
  templateRecord: source => call('templateRecord', { source }),
  liveSnapshot: (url, token) => call('configLiveSnapshot', { url, token }),
  routeProbePlan: doc => routeCall('route_probe_plan', { doc }),
  routeProbeReceipts: plan => routeCall('route_probe_receipts', { plan }),
  promptLoad: () => routeCall('prompt_load', {}),
  promptSave: (items, revision) => routeCall('prompt_save', { items, revision }),
  skillEnvProbe: action => routeCall('skill_env_probe', { action }),
  skillInventory: refreshLatest => routeCall('skill_inventory', { refreshLatest: !!refreshLatest }),
  skillUpdate: confirm => routeCall('skill_update', { confirm }),
  isTauri
};
import { EXECUTORS } from './config-engine.js';

export const toolLabels = { codex: 'Codex', claude: 'Claude Code', dsh: 'DSH 原生' };

export function sceneModelOptions(models) {
  return Object.entries(models).filter(([, model]) => model.enabled === true).map(([id, model]) => ({
    id, label: [toolLabels[model.executor], model.model, model.provider, model.label].join(' · ')
  }));
}

// Existing documents keep their literal provider identifiers, including case and spaces.
export function providerRows(providers, models, host = '@local') {
  const rows = new Map(providers.filter(p => p.host === host).map(p => [p.id, {...p, registered:true, refs:[]} ]));
  for (const [id,model] of Object.entries(models)) {
    if (!model.provider?.trim()) continue;
    const key = model.provider;
    if (!rows.has(key)) rows.set(key, {host,id:key,label:key,description:'',enabled:true,registered:false,executors:[],refs:[]});
    const row = rows.get(key);
    row.refs.push({id,...model});
    if (!row.registered && !row.executors.includes(model.executor)) row.executors.push(model.executor);
  }
  return [...rows.values()];
}

export function referenceIssues(provider) {
  return provider.refs.filter(m => !provider.executors.includes(m.executor));
}

export function providerChoices(rows, tool) {
  if (!EXECUTORS.includes(tool)) return [];
  return rows.filter(row => (row.registered || row.host === '@local') && row.enabled && row.executors.includes(tool));
}

export function resourceGuard(previous, next, models) {
  if (!previous) return [];
  return Object.entries(models).filter(([,m]) => m.provider === previous.id &&
    (!next || (previous.executors.includes(m.executor) && !next.executors.includes(m.executor))))
    .map(([id]) => id);
}

// Copy only editable metadata; identity must be entered for the destination host.
export function independentCopy(row) {
  return { host:'', id:'', label:row.label, executors:[...row.executors],
    enabled:row.enabled, description:row.description ?? '' };
}

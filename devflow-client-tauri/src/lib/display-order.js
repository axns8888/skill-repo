// Development order is a view preference, not a workflow or a routing policy.
const phases = [
  ['需求调研', ['intake', 'research', 'requirements_analysis'], ['P0']],
  ['方案规划', ['planning', 'architecture_design', 'database_design', 'coordination'], ['P1', 'conductor']],
  ['开发实现', ['implementation', 'simple_execution', 'ui', 'frontend_implementation', 'backend_implementation', 'data_access_implementation', 'database_migration'], ['P2']],
  ['联调修复', ['api_integration', 'debugging', 'quick_fix', 'refactoring', 'performance_optimization'], []],
  ['测试复核', ['testing', 'automated_regression', 'browser_operation', 'review', 'security_review'], ['P3']],
  ['验收交付', ['acceptance', 'user_acceptance', 'documentation', 'deployment', 'release_deployment'], ['P4']],
  ['交接与升级', ['incident_response', 'handoff', 'escalation'], ['P5']],
];

// Stable sorting keeps source order for custom scenes without an explicit stage.
const ranks = new Map(), stageSlots = new Map();
let position = 0;
for (const [label, ids, stages] of phases) {
  for (const id of ids) ranks.set(id, { label, position: position++ });
  const slot = { label, position: position++ };
  for (const stage of stages) stageSlots.set(stage, slot);
}
function sceneSlot(id, stages) {
  if (ranks.has(id)) return ranks.get(id);
  for (const [stage, slot] of stageSlots) if (stages?.[stage] === id) return slot;
  return { label: '项目自定义', position };
}
export function sceneGroup(id, stages) { return sceneSlot(id, stages).label; }

export function sceneRows(rows, saved, key = row => row.id, stages = {}) {
  // Keep existing per-scope preferences ahead of the new default. Never sort the input.
  const byFlow = [...rows].sort((a, b) => sceneSlot(key(a), stages).position - sceneSlot(key(b), stages).position);
  return arrange(byFlow, saved, key);
}

export function orderKey(kind, scope) {
  return 'devflow.order.v1:' + (kind.startsWith('menu:') ? 'global' : scope ? `${scope.host}+${scope.project}` : '@local') + ':' + kind;
}
export function arrange(rows, saved, key = x => x.id) {
  if (!Array.isArray(saved) || !saved.length) return rows;
  const rank = new Map(saved.map((id, i) => [id, i]));
  return [...rows].sort((a,b) => (rank.get(key(a)) ?? Infinity) - (rank.get(key(b)) ?? Infinity));
}

// Health and rename dialogs compare several presets. Keep each preset together,
// showing its default model first and its affected scenes in the shared order.
export function sceneReferences(rows, orderedIds) {
  const groups = new Map();
  for (const row of rows) {
    const id = row.presetId ?? row.preset;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const order = ['', ...orderedIds];
  return [...groups.values()].flatMap(group => arrange(group, order, row => row.scene));
}

// During filtering, replace only slots that are visible. Retain hidden items in place.
export function moveVisible(all, visible, from, to) {
  const shown = new Set(visible);
  if (!visible[from] || !visible[to] || from===to || shown.size!==visible.length ||
      all.filter(id => shown.has(id)).some((id,i) => id!==visible[i]) || !visible.every(id=>all.includes(id))) return all;
  const moved = [...visible]; moved.splice(to,0,...moved.splice(from,1));
  let i = 0;
  return all.map(id => shown.has(id) ? moved[i++] : id);
}

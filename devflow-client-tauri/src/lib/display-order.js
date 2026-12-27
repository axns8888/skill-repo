// Presentation only: model objects and workflow stage definitions are never reordered.
export function orderKey(kind, scope) {
  return 'devflow.order.v1:' + (kind.startsWith('menu:') ? 'global' : scope ? `${scope.host}+${scope.project}` : '@local') + ':' + kind;
}
export function arrange(rows, saved, key = x => x.id) {
  if (!Array.isArray(saved) || !saved.length) return rows;
  const rank = new Map(saved.map((id, i) => [id, i]));
  return [...rows].sort((a,b) => (rank.get(key(a)) ?? Infinity) - (rank.get(key(b)) ?? Infinity));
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

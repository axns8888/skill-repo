// Portable profiles contain intent only: do not copy host configuration or credentials.
export const dshFields = [
  {"key":"defaultMaxGoalRounds","label":"自动续跑轮次上限","type":"number","min":1,"max":10000,"default":256,"category":"目标续跑","hint":"新建目标未单独指定上限时的默认轮次；保存后需重启 DSH，且只影响之后新建的目标。"},
  {"key":"blockedAfterConsecutiveRounds","label":"声明受阻前最少连续轮次","type":"number","min":1,"max":1000,"default":3,"category":"目标续跑","hint":"同一阻塞条件连续达到该轮次后，模型才允许声明受阻。"},
  {"key":"defaultEnabled","label":"原生团队默认启用","type":"boolean","min":null,"max":null,"default":false,"category":"团队协作","hint":"由 DSH 参数表接管；旧 dsh-team-default.cjs 在期望值存在时跳过写入。"},
  {"key":"maxTasks","label":"团队任务看板上限","type":"number","min":1,"max":100000,"default":256,"category":"团队协作","hint":"团队任务板的最大任务数量。"},
  {"key":"maxActiveSubagents","label":"并发子智能体上限","type":"number","min":1,"max":1000,"default":8,"category":"子智能体","hint":"同一会话可同时活跃的子智能体数量。"},
  {"key":"maxRounds","label":"Ralph 循环轮次上限","type":"number","min":1,"max":10000,"default":64,"category":"循环执行","hint":"Ralph 循环达到该轮次后停止；仅当本机已启用 Ralph 工具时生效。"},
];

export function portableDsh(expected) {
  return Object.fromEntries(dshFields.filter(f=>expected?.[f.key]!=null).map(f=>[f.key,expected[f.key]]));
}
export function describeEnvironment(env) {
  const labels=[];
  if (env?.dsh) labels.push(`DSH 期望值 ${Object.keys(env.dsh).length} 项`);
  if (env?.browser) labels.push(`浏览器 ${env.browser.presets.length} 个预设`);
  return labels.join(' · ') || '仅模型表';
}

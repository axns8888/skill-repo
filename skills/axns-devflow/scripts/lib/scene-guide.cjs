'use strict';

// 只给当前场景的最小建议。场景选择、资源解析、授权、持权与验收仍由原入口核实。
const scenes = {
  intake: {
    read: '用户目标、限制、现有计划和任务编号。',
    action: '核对范围与成功标准，只追问会改变结果的缺口，不重复登记。',
    evidence: '可观察的预期、非目标及待确认项。',
    stop: '关键决定或授权缺失时，只暂停相关动作。',
  },
  planning: {
    read: '原计划、项目约束、交付目标与依赖。',
    action: '重大或跨会话工作先在唯一计划逐级拆到可验收任务；小改动不补跑规划。',
    evidence: '当前主线、写入范围、禁区、依赖与验收项的对应关系。',
    stop: '方案越界或依赖未决，不推进受影响的实施。',
  },
  implementation: {
    read: '目标入口、现有实现、相关规范及调用契约。',
    action: '复用项目架构，打通本次处理到结果；跨模块核对契约并回归。',
    evidence: '受测版本、实际输入、结果和适用的保存回读。',
    stop: '契约变化超出范围或关键路径未验证，不报完成。',
  },
  browser_operation: {
    read: '实际页面需求、目标标签、浏览器场景方式和操作授权。',
    action: '仅在需要网页操作时由一个执行者按指定方式操作，优先读取目标区域结构。',
    evidence: '实际标签和页面回读；涉及视觉时补视口与截图。',
    stop: '方式无效或副作用未获明确授权就停；结果不明先回读，不重复提交。',
  },
  quick_fix: {
    read: '原失败输入、触发点与局部状态变化路径。',
    action: '复现并定位后做局部修复，用原输入复测；不额外登记、换窗或跑无关构建。',
    evidence: '在原记录或回复中对比修复前后的可观察结果，注明未覆盖项。',
    stop: '无法复现就标明缺口；影响超出局部时重估范围和回归。',
  },
  debugging: {
    read: '失败输入、环境版本、相关日志、原回执与实际状态。',
    action: '对照预期与实况，排除替代解释，定位根因；展示缓存异常时核对原始记录。',
    evidence: '可复现步骤、故障边界及支持或推翻假设的观察。',
    stop: '推测不当作根因。',
  },
  refactoring: {
    read: '要保留的行为、调用方、公开契约和基线用例。',
    action: '在原边界内调整结构，回归受影响的调用和异常路径。',
    evidence: '相同输入下改造前后的结果与副作用对比。',
    stop: '出现未约定的行为或兼容性变化，先核实范围。',
  },
  ui: {
    read: '目标界面、设计约束、公共组件与适用视口。',
    action: '复用现有样式和组件，对照真实页面检查布局、交互和受影响状态。',
    evidence: '受测视口、页面状态及可观察差异，必要时附截图。',
    stop: '未看到真实页面就标未验证，不以静态稿代替。',
  },
  testing: {
    read: '成功标准、原失败输入、受影响边界及现有用例。',
    action: '覆盖正常与异常路径，使回归用例能识别原失败。',
    evidence: '受测版本、命令或操作、退出码、业务断言及未覆盖项。',
    stop: '关键断言失败或缺少必需环境，不得降低标准放行。',
  },
  review: {
    read: '既定范围、实际差异、候选版本及原始证据。',
    action: '核对契约、异常路径和证据时效；纯复核不改实现。',
    evidence: '按影响列出问题位置、复现条件、结论与未验部分。',
    stop: '证据失效或必要独立复核未完成，不放行。',
  },
  acceptance: {
    read: '验收项、最终候选、技术证据和当前人工验收配置。',
    action: '逐项核验业务结果，分开报告实现、技术通过、人工确认、结案与发布。',
    evidence: '候选版本对应的实测结果、缺口及适用的人工确认记录。',
    stop: '交付检查不授权发布。',
  },
  documentation: {
    read: '实际入口、适用版本、现行说明及引用的原结果。',
    action: '按真实行为修订必要段落，检查示例、格式和链接。',
    evidence: '变更位置、已核实的引用和示例实测范围。',
    stop: '来源冲突先核实；未运行的示例不能写成验证通过。',
  },
  research: {
    read: '待核实的问题、适用版本和必要原始资料。',
    action: '比对来源，区分事实、假设与未决问题。',
    evidence: '可追溯出处、适用条件及结论。',
    stop: '证据不足说明局限，不将调查扩展为实施。',
  },
  handoff: {
    read: '当前执行者、有效证据与下一步依赖。',
    action: '能连续做就不换窗；确需交接时记录已做、未做、阻断与下一可办项，先交权再接管。',
    evidence: '计划和证据位置、旧执行者停写及新执行者接管依据。',
    stop: '心跳超时不代表停写，不抢占。',
  },
  coordination: {
    read: '权威计划、调度登记、依赖、持权与实际回执。',
    action: '分别报告项目主线、登记和实际执行，列出可独立推进项，不自动派发。',
    evidence: '主线、登记与实际执行各自的来源，登记为零不代表无工作。',
    stop: '展示异常查原回执，不重复派发。',
  },
  simple_execution: {
    read: '明确的机械操作要求及直接涉及的片段。',
    action: '只做低风险、可逆的指定调整，核对差异；不为此初始化目录或新增工单。',
    evidence: '在原记录或回复中列出实际变更和针对性检查结果。',
    stop: '涉及敏感操作、迁移或架构决定，不按机械任务处理。',
  },
  frontend_implementation: {
    read: '页面入口、现有组件、状态来源与接口契约。',
    action: '复用组件并接通真实数据，检查交互、加载、空态及错误反馈。',
    evidence: '用户操作到界面变化、提交结果和适用的数据回读。',
    stop: '关键交互未接通或仅用假数据，不报业务通过。',
  },
  api_integration: {
    read: '调用双方契约、权限边界和受测环境。',
    action: '对照请求与响应，检查错误处理和写入后的数据回读。',
    evidence: '脱敏输入、实际响应、状态变化和替代依赖。',
    stop: '环境或权限不明不调用；成功状态码不等于业务通过。',
  },
  escalation: {
    read: '阻塞原因、已有授权、尝试记录与相关证据。',
    action: '列出待裁决项、备选方案和影响，仅暂停相关动作。',
    evidence: '原始失败、剩余缺口及可独立推进项。',
    stop: '等待必要的人工裁决，不自动派发或扩大授权。',
  },
};

const sceneIds = Object.freeze(Object.keys(scenes));
// 可选场景只提供动作建议，不会写入模型表或改变用户已有的路由。
const optionalScenes = {
  requirements_analysis: {read:'业务目标、角色、流程、术语和规则。',action:'梳理角色权限、例外路径与数据边界。',evidence:'主流程及反例能对应需求与验收项。',stop:'未确认的假设不能写成业务决定。'},
  architecture_design: {read:'既有模块、约束、依赖及替代方案。',action:'对照边界、可维护性、故障面与迁移代价。',evidence:'保留选择理由、可复核验证与回退路径。',stop:'方案评审不是架构改造授权。'},
  database_design: {read:'数据关系、读写模式、保留与隔离要求。',action:'核实约束、索引、兼容迁移与回退条件。',evidence:'隔离样本下的边界、唯一性和回退结果。',stop:'只做设计不连接生产库或执行迁移。'},
  backend_implementation: {read:'服务契约、调用方、权限和副作用。',action:'贯通真实入口到存取，处理鉴权、错误与重试。',evidence:'回读正常结果，拒绝越权且重试不重复写入。',stop:'权限或幂等结果未核实不交付。'},
  data_access_implementation: {read:'现有访问层、事务与租户边界。',action:'使用参数化查询，最小授权和隔离样本。',evidence:'验证读写一致性、跨租户拒绝与事务回滚。',stop:'不借测试操作真实业务数据。'},
  performance_optimization: {read:'相同数据、负载、运行条件和性能基线。',action:'定位瓶颈后一次只改一类因素。',evidence:'同时核对结果一致、资源与延迟变化。',stop:'未经专门许可不在生产环境压测。'},
  automated_regression: {read:'受影响功能、历史缺陷和稳定样本。',action:'复用回归入口，覆盖正反输入和失败路径。',evidence:'记录版本、断言、失败与跳过项。',stop:'缺环境或跳过的关键路径不算通过。'},
  user_acceptance: {read:'明确验收人、目标版本、角色和业务标准。',action:'提供可复现操作及预期，区分技术结果与用户结论。',evidence:'验收人明确反馈与对应候选版本。',stop:'无真实确认不得代签或结案。'},
  release_deployment: {read:'目标环境、候选版本、审批和回退条件。',action:'按授权范围校验制品、发布目标和恢复路径。',evidence:'版本回读、健康检查与失败时的恢复证据。',stop:'未经单独授权不发布，结果未知不重发。'},
  incident_response: {read:'脱敏告警、影响范围、近期变更及原回执。',action:'先做只读核实，区分已有持权和处置授权。',evidence:'复核影响解除、恢复时间与遗留风险。',stop:'未获明确授权不重启、回滚或更改线上数据。'},
  database_migration: {read:'旧结构、迁移范围、数据量及备份。',action:'隔离演练正向迁移、失败恢复及兼容性。',evidence:'记录行数、约束和回退后数据一致性。',stop:'没有专项授权不操作生产库。'},
  security_review: {read:'调用边界、授权策略、敏感字段及角色。',action:'结合业务权限进行防御性复核，最小化数据暴露。',evidence:'核对拒绝路径、无副作用及日志脱敏。',stop:'无法核实授权与隔离时停止相关操作。'},
  deployment: {read:'版本、环境、构建结果和回退要求。',action:'核对制品、发布前置和健康检查。',evidence:'准备清单、环境差异与缺口。',stop:'准备不等于发布授权。'},
};
const optionalIds = Object.freeze(Object.keys(optionalScenes));
const custom = {
  read: '项目自定义场景的定义、适用配置、目标与操作边界。',
  action: '保留原场景，按项目约定核实所需动作，不映射到其他场景。',
  evidence: '项目验收标准对应的实测结果和未验证项。',
  stop: '定义或所需路由缺失时说明缺项，仅暂停依赖它的动作，不静默替换。',
};

/** 纯查询：调用方提供任务事实；不读模型表，不改变会话，不代替授权或验收。 */
function guide(scene, { intent = 'execute', sensitive = false, registered = false } = {}) {
  if (!['read', 'execute', 'resume'].includes(intent)) throw new TypeError('意图必须是 read、execute 或 resume');
  const base = typeof scene !== 'string' ? custom : Object.hasOwn(scenes,scene) ? scenes[scene] :
    Object.hasOwn(optionalScenes,scene) ? optionalScenes[scene] : custom;
  // 只读优先于场景中的执行动词，不把缺证据解读为补跑授权。
  if (intent === 'read') return {
    read: '仅查与问题相关的片段：' + base.read + (registered ? '按原登记核对持权与门禁。' : ''),
    action: '只读核对，不登记、不选模、不构建、不派发。',
    evidence: (scene === 'coordination' ? base.evidence : '注明来源、版本和未验证项。') +
      (sensitive ? '只对照现有正反例，不补跑敏感操作。' : ''),
    stop: '信息不足说明缺口，不写入、不接管、不重复提交。',
  };

  const resume = intent === 'resume';
  const conflict = sensitive && (scene === 'quick_fix' || scene === 'simple_execution');
  const result = conflict ? {
    read: '原输入、关键判断、受影响角色与副作用。',
    action: '说明风险与简化处理的冲突，不按行数省略检查，不擅自换场景。',
    evidence: '记录受测版本与实际业务结果。',
    stop: '',
  } : { ...base };
  if (sensitive) {
    result.read += '核实权限、安全、资金或不可逆影响的实际边界。';
    result.action = '先明确业务反例，保留正反验证与必要复核。' + result.action;
    result.evidence += '权限示例：管理员可用、普通账号被拒且未产生变更；未实测标未验证，不用构建或截图代替。';
    result.stop += '授权不足停相关动作；关键反例未验不通过。';
  }
  if (registered) {
    result.read += '核对登记、持权、强制清单和依赖。';
    result.action += '沿用领取和回调协议。';
  }
  if (registered || scene === 'acceptance') {
    result.stop += '缺强制清单或必需证据不放行；阻塞式人工验收未过不合入、结案。';
  }
  if (resume || scene === 'handoff') result.read = '按任务编号查唯一计划、版本、执行权和原回执。' + result.read;
  if (resume || scene === 'handoff' || registered) result.stop += '持权不明只读。';
  if (resume || scene === 'debugging') result.stop += '结果不明查原回执，不重复写入或派发。';
  if (resume) {
    result.action = '确认持权后只续未完成的可办项。' + result.action;
    result.evidence += '复用有效证据，只复核变化影响的部分。';
  }
  return result;
}

module.exports = { guide, sceneIds, optionalIds };

if (require.main === module) {
  const [scene, ...flags] = process.argv.slice(2);
  const allowed = ['--sensitive', '--registered', '--resume', '--read-only'];
  const read = flags.includes('--read-only'), resume = flags.includes('--resume');
  if (!scene?.trim() || scene.startsWith('-') || flags.some(flag => !allowed.includes(flag)) ||
      new Set(flags).size !== flags.length || (read && resume)) {
    console.error('用法：node scripts/lib/scene-guide.cjs <场景> [--sensitive] [--registered] [--resume | --read-only]');
    process.exitCode = 1;
  } else {
    const result = guide(scene, { intent: read ? 'read' : resume ? 'resume' : 'execute',
      sensitive: flags.includes('--sensitive'), registered: flags.includes('--registered') });
    console.log(JSON.stringify(result, null, 2));
  }
}

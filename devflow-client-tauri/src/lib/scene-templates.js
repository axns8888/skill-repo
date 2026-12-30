import { clone, has, MAX_BYTES, upsertScenario } from './config-engine.js';
import { sceneGroup, sceneRows } from './display-order.js';

// 只供用户选取，不作为缺项检查或路由默认值。模板内容仅使用模型表已有的场景字段。
export const sceneTemplates = Object.freeze({
  requirements_analysis: {
    label: '需求分析与业务建模', required_capabilities: ['reasoning', 'writing'],
    description: '按角色梳理业务流程、状态和规则，用正常与异常示例明确验收条件。未确认的假设单列，不视作用户批准。',
  },
  architecture_design: {
    label: '系统架构设计', required_capabilities: ['reasoning', 'writing'],
    description: '划分模块职责和接口边界，对比备选方案的依赖、取舍和验证方法。设计评审不授权改造现有系统。',
  },
  database_design: {
    label: '数据库设计', required_capabilities: ['reasoning'],
    description: '依据读写场景设计表关系、约束和索引，用隔离样例验证完整性与查询计划。不连接生产库，不执行迁移。',
  },
  frontend_implementation: {
    label: '前端实现', description: '页面、组件、交互及状态集成。',
  },
  backend_implementation: {
    label: '后端实现', required_capabilities: ['coding', 'reasoning'],
    description: '在约定接口范围内实现业务逻辑、鉴权和错误处理，验证正常请求、重复提交及越权拒绝。不得绕过权限，拒绝后不得写入。',
  },
  data_access_implementation: {
    label: '数据访问实现', required_capabilities: ['coding', 'reasoning'],
    description: '实现参数化查询、数据隔离和事务控制，用隔离样例验证读写回读、跨范围拒绝与异常回滚。不读写真实业务数据。',
  },
  database_migration: {
    label: '数据库迁移', description: '结构或数据迁移方案、回滚设计及验证；执行前遵循项目审批要求。',
  },
  api_integration: {
    label: '接口联调', description: '前后端契约、错误处理与外部接口联调。',
  },
  performance_optimization: {
    label: '性能优化', required_capabilities: ['coding', 'reasoning'],
    description: '在获准的隔离环境定位瓶颈，用相同负载对比优化前后的耗时、资源占用和结果一致性。不对线上服务压测。',
  },
  automated_regression: {
    label: '自动化回归', required_capabilities: ['coding', 'review'],
    description: '用隔离数据覆盖正常和异常路径，验证用例能识别原缺陷。记录版本、断言和结果，不操作真实业务，不将跳过或失败计为通过。',
  },
  browser_operation: {
    label: '浏览器操作', description: '网页导航、页面字段读取及表单操作；截图按任务需要与权限决定。',
    required_capabilities: ['reasoning'], browser: { mode: 'direct' },
  },
  security_review: {
    label: '安全复核', description: '认证、权限、输入边界与敏感信息处理复核。',
  },
  user_acceptance: {
    label: '用户验收', required_capabilities: ['review', 'writing'],
    description: '按候选版本、用户角色和验收条件逐项记录实测结果与待确认项。仅凭用户明确回执判定相应范围通过，技术通过不能代签。',
  },
  deployment: {
    label: '部署准备', description: '构建产物、环境配置、发布及回滚检查；不自动授予发布权限。',
  },
  release_deployment: {
    label: '发布部署', required_capabilities: ['review', 'reasoning'],
    description: '核对批准的版本、目标环境及回滚条件。发布或回滚须单独授权；以原始回执和上线后健康检查验收，结果不明不重复发布。',
  },
  incident_response: {
    label: '线上故障处理', required_capabilities: ['reasoning', 'review'],
    description: '先只读核对脱敏告警、近期变更和原始回执，记录影响范围与恢复证据。未经单独授权不重启、不回滚，结果不明不重复操作。',
  },
});

/** 模板选择器沿用场景主表的开发顺序，已存在的标识只标记，不覆盖项目定义。 */
export function listSceneTemplates(scenarios) {
  const groups = new Map();
  for (const id of sceneRows(Object.keys(sceneTemplates), [], key => key)) {
    const group = sceneGroup(id);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({ id, label: sceneTemplates[id].label, added: has(scenarios, id) });
  }
  return Array.from(groups, ([label, options]) => ({ label, options }));
}

/** 仅向草稿增加用户选中的一个定义；模型分配、阶段和子任务列表全部沿用原配置。 */
export function addSceneTemplate(doc, id) {
  if (typeof id !== 'string' || !has(sceneTemplates, id)) throw Error('请选择有效的场景模板。');
  if (has(doc.scenarios, id)) throw Error('已添加同标识场景，不能覆盖现有设置。');
  const next = upsertScenario(doc, id, clone(sceneTemplates[id]));
  if (new TextEncoder().encode(JSON.stringify(next, null, 2) + '\n').length > MAX_BYTES) {
    throw Error('添加后模型表将超过 128 千字节，请先精简草稿。');
  }
  return next;
}

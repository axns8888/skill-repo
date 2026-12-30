import type { ModelConfig, PortableEnvironment } from '@/types/config';

export type Plan = { config: ModelConfig; environment?: PortableEnvironment };
export type Options = {
  initialize: boolean; associate: boolean; worktree: boolean; branch: string; autopilot: boolean; execution: boolean;
};
export type Inspection = Omit<Options, 'initialize'> & {
  projectRevision: string; initialized: boolean; hasModel: boolean; hasDsh: boolean; hasBrowser: boolean;
};
export type ProjectData = {
  config: ModelConfig | null; environment?: PortableEnvironment; modelFile: string; modelHash:string; projectRevision: string;
};
export type RecordRow = { id: string; time: string; kind: 'apply' | 'rollback'; operationId?:string };
export const actions = { create: '新增', update: '更新', delete: '删除', unchanged: '不变' };
export type FileChange = { path: string; action: keyof typeof actions };
export type FieldChange = { field: string; before: string; after: string };
export type Preview = {
  files: FileChange[]; revision: string; warnings: string[]; diff: FieldChange[]; summary?: string;
};
export type Receipt = { files: FileChange[]; verified: boolean; record: string; operationId?:string };

// 这只是输入提示。是否在本机、目录是否存在及有无链接仍由原生层校验。
export function isLocalPath(value: string) {
  return /^(?:[a-z]:[\\/]|\/)[^\\/]/i.test(value) && !/[\x00-\x1f]/.test(value)
    && !value.split(/[\\/]/).some(part => part === '.' || part === '..');
}

export function directoryKey(path: string) {
  if (/^[a-z]:/i.test(path)) return path.toLowerCase().replaceAll('\\', '/').replace(/\/+$/, '').replace(/\/+/g, '/');
  return path.replace(/\/+$/, '');
}
export function sameDirectory(a?: string, b?: string) {
  return !!a && !!b && directoryKey(a) === directoryKey(b);
}

export function optionsFor(state: Inspection): Options {
  const fresh = !state.initialized && !state.hasModel && !state.hasDsh && !state.hasBrowser
    && !state.worktree && !state.autopilot && !state.execution;
  return {
    initialize: fresh, associate: state.associate || fresh,
    branch: state.branch || 'main', worktree: state.worktree, autopilot: state.autopilot, execution: state.execution
  };
}

export function deploymentPlan(item?: Plan): Plan | undefined {
  if (!item?.config) return;
  const { config, environment } = item;
  // 仅含版本号的环境不是清空目标设置的指令。
  return environment && Object.keys(environment).length > 1 ? { config, environment } : { config };
}

// 经原生层往返后对象的键序可能改变，数组顺序仍然有意义。
function canonical(data: unknown) {
  return JSON.stringify(data, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

export function matchesWrite(plan: Plan, disk: ProjectData, options: Options, state: Inspection) {
  return canonical(plan.config) === canonical(disk.config)
    && (!plan.environment || canonical(plan.environment) === canonical(disk.environment))
    && (!options.initialize || state.initialized) && options.associate === state.associate
    && options.worktree === state.worktree && options.branch === state.branch
    && options.autopilot === state.autopilot && options.execution === state.execution;
}

export type Verification = {
  state: string;
  routes: unknown[]; checks: { status: string }[];
};

export function routeSummary(result: Verification | null): { text: string; tone: 'success' | 'info' | 'warning' | 'danger' } {
  if (!result) return { text: '路由待核验', tone: 'info' };
  if (result.state === 'error' || (result.state === 'loaded' && !result.routes.length)) {
    return { text: '路由异常', tone: 'danger' };
  }
  if (result.state === 'loaded') {
    return result.checks.some(check => check.status === 'fail')
      ? { text: '路由已加载，检查异常', tone: 'warning' } : { text: '路由已加载', tone: 'success' };
  }
  const states: Record<string, string> = { uninitialized: '项目未初始化', unlinked: '未关联模型', disabled: '调度未启用' };
  return { text: states[result.state] || '路由未核实', tone: 'warning' };
}

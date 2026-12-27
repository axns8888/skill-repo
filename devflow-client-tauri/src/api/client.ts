import { invoke } from '@tauri-apps/api/core';
import type { ExecutionCenter } from '@/types/execution';
import type { Catalog, CatalogItem, CatalogKind, ConfigState, DshEnvChange, DshSettings, ProfileEntry, ProfileSummary, PortableEnvironment, ModelConfig, ProjectSettings, TemplatePreview } from '@/types/config';

let baseUrl = '';
let token = '';
let initialization: Promise<void> | undefined;

export async function initApi(): Promise<void> {
  // 深链接首次挂载时，页面和应用外壳必须等待同一份服务凭据。
  initialization ??= connectApi().catch(error => { initialization = undefined; throw error; });
  return initialization;
}

async function connectApi(): Promise<void> {
  if (typeof window !== 'undefined' && (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
    const info = await invoke<{ base_url: string; token: string }>('service_info');
    baseUrl = info.base_url;
    token = info.token;
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  await initApi();
  const res = await fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-devflow-token': token } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const data = await res.json().catch(() => ({ error: '服务返回无效响应' }));
  if (!res.ok) throw new ApiError(data.error || ('请求失败 ' + res.status), res.status);
  return data as T;
}

export interface BrowserPreset { id: string; name: string; width: number; height: number }
export type BrowserScope = 'host' | 'project' | 'profile' | 'scene';
export interface BrowserSettings {
  version: 1;
  enabled: boolean;
  defaultPreset: string;
  presets: BrowserPreset[];
  matrix: string[];
  overrides: { scope: BrowserScope; key: string; preset: string }[];
}
export interface BrowserSettingsState {
  revision: string;
  file: string;
  host: string;
  project: string;
  profile: string;
  settings: BrowserSettings;
  defaults?: BrowserSettings;
  calibrationUrl?: string;
  effective: { source: string; preset: BrowserPreset };
}

export interface ProviderRecord {
  host: string;
  id: string; label: string; description: string; executors: string[]; enabled: boolean;
}
export interface RoutingResources {
  hostname: string;
  revision: string; file: string; providers: ProviderRecord[]; tools: {id:string;available:boolean}[];
}
export const configApi = {
  routingResources: () => request<RoutingResources>('GET', '/api/routing-resources'),
  saveResources: (revision: string, providers: ProviderRecord[]) => request<RoutingResources>('PUT', '/api/routing-resources', {revision,providers}),
  browserSettings: () => request<BrowserSettingsState>('GET', '/api/browser-settings'),
  saveBrowserSettings: (revision: string, settings: BrowserSettings) =>
    request<BrowserSettingsState>('PUT', '/api/browser-settings', { revision, settings }),
  executionCenter: (scope='@local') => request<ExecutionCenter & {boundProject?:string}>('GET','/api/execution-center?scope='+encodeURIComponent(scope)),
  health: () => request<{ status: string; revision: string }>('GET', '/health'),
  load: () => request<ConfigState>('GET', '/api/config'),
  save: (doc: ModelConfig, revision: string) => request<ConfigState>('PUT', '/api/config', { doc, revision }),
  saveProject: (settings: Record<string, unknown>, revision: string, doc: ModelConfig) =>
    request<ConfigState>('PUT', '/api/project-settings', { settings, revision, doc }),
  templatePreview: (doc: ModelConfig, source: string) =>
    request<TemplatePreview>('POST', '/api/template-update', { action: 'preview', doc, source }),
  templateApply: (doc: ModelConfig, source: string, keys: string[], revision: string) =>
    request<{ doc: ModelConfig; templateUpdate: unknown }>('POST', '/api/template-update', { action: 'apply', doc, source, keys, revision }),
  templateRecord: (source: string) => request<ConfigState>('POST', '/api/template-record', { source }),
  backups: () => request<{ backups: string[] }>('GET', '/api/backups'),
  restoreBackup: (name: string) => request<ConfigState>('POST', '/api/backups/restore', { name }),
  resetBaseline: () => request<ConfigState>('POST', '/api/config/reset'),
  liveSnapshot: (url: string, liveToken: string) =>
    request<ConfigState>('POST', '/api/live-snapshot', { url, token: liveToken }),
  dshSettings: () => request<DshSettings>('GET', '/api/dsh-settings'),
  saveDshSettings: (desiredRevision: string, expected: Record<string, number | boolean>) => request<DshSettings>('PUT', '/api/dsh-settings', { desiredRevision, expected }),
  checkDshEnv: () => request<DshSettings & { changes: DshEnvChange[] }>('GET', '/api/dsh-env-check'),
  applyDshEnv: (patchRevision: string, desiredRevision: string) =>
    request<DshSettings & { changes: DshEnvChange[]; status: 'updated' | 'unchanged' }>(
      'POST', '/api/dsh-env-apply', { confirm: true, patchRevision, desiredRevision })
};

export const catalogApi = {
  load: () => request<{ catalog: Catalog }>('GET', '/api/catalog'),
  save: (kind: CatalogKind, id: string, name: string, description: string) =>
    request<{ catalog: Catalog; item: CatalogItem }>('PUT', '/api/catalog/save', { kind, id, name, description }),
  remove: (kind: CatalogKind, id: string) =>
    request<{ catalog: Catalog }>('POST', '/api/catalog/delete', { kind, id })
};

export const profileApi = {
  location: (id: string | null, action: 'open' | 'reveal' | 'folder') => invoke<void>('profile_location', { id, action }),
  list: (filters?: { host?: string; project?: string; state?: string }) => {
    const q = new URLSearchParams();
    if (filters?.host) q.set('host', filters.host);
    if (filters?.project) q.set('project', filters.project);
    if (filters?.state) q.set('state', filters.state);
    const text = q.toString();
    return request<{ directory: string; profiles: ProfileSummary[]; hosts: string[]; projects: string[]; states: string[] }>('GET', '/api/profiles' + (text ? '?' + text : ''));
  },
  get: (id: string) => request<{ profile: ProfileEntry; file: string; revision: string }>('POST', '/api/profiles/get', { name: id }),
  save: (id: string, name: string, description: string, hosts: string[], projects: string[], states: string[], config?: ModelConfig, revision?: string, environment?: PortableEnvironment) =>
    request<{ profile: ProfileSummary }>('PUT', '/api/profiles/save', { id, name, description, hosts, projects, states, config, revision, environment }),
  version: (host:string,project:string,name:string,description:string,states:string[],config:ModelConfig,environment?:PortableEnvironment) =>
    request<{ profile: ProfileSummary }>('PUT', '/api/profiles/save', { id:'version',name,description,hosts:[host],projects:[project],states,config,revision:'missing',versionHost:host,versionProject:project, environment }),
  updateMeta: (id: string, name: string, description: string, hosts: string[], projects: string[], states: string[]) =>
    request<{ profile: ProfileSummary }>('PUT', '/api/profiles/meta', { id, name, description, hosts, projects, states }),
  apply: (id: string, revision: string) =>
    request<ConfigState>('POST', '/api/profiles/apply', { id, revision }),
  remove: (id: string) => request<{ ok: boolean }>('POST', '/api/profiles/delete', { name: id }),
  exportPreview: (id: string, project: string) =>
    request<{ target: string; exists: boolean; revision: string; profile: ProfileSummary; environmentTarget?:string; environmentExists?:boolean; environmentRevision?:string }>('POST', '/api/profiles/export-preview', { id, project }),
  exportToProject: (id: string, project: string, revision: string, confirm: boolean, environmentRevision?:string,profileRevision?:string) =>
    request<{ target: string; revision: string; backed_up: string | null }>('POST', '/api/profiles/export-to-project', { id, project, revision, confirm, environmentRevision,profileRevision })
};

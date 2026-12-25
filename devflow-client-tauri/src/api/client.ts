import { invoke } from '@tauri-apps/api/core';
import type { Catalog, CatalogItem, CatalogKind, ConfigState, ProfileEntry, ProfileSummary, ModelConfig, ProjectSettings, TemplatePreview } from '@/types/config';

let baseUrl = '';
let token = '';
let initialized = false;

export async function initApi(): Promise<void> {
  if (initialized) return;
  initialized = true;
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

export const configApi = {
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
    request<ConfigState>('POST', '/api/live-snapshot', { url, token: liveToken })
};

export const catalogApi = {
  load: () => request<{ catalog: Catalog }>('GET', '/api/catalog'),
  save: (kind: CatalogKind, id: string, name: string, description: string) =>
    request<{ catalog: Catalog; item: CatalogItem }>('PUT', '/api/catalog/save', { kind, id, name, description }),
  remove: (kind: CatalogKind, id: string) =>
    request<{ catalog: Catalog }>('POST', '/api/catalog/delete', { kind, id })
};

export const profileApi = {
  list: (filters?: { host?: string; project?: string; state?: string }) => {
    const q = new URLSearchParams();
    if (filters?.host) q.set('host', filters.host);
    if (filters?.project) q.set('project', filters.project);
    if (filters?.state) q.set('state', filters.state);
    const text = q.toString();
    return request<{ profiles: ProfileSummary[]; hosts: string[]; projects: string[]; states: string[] }>('GET', '/api/profiles' + (text ? '?' + text : ''));
  },
  get: (id: string) => request<{ profile: ProfileEntry }>('POST', '/api/profiles/get', { name: id }),
  save: (id: string, name: string, description: string, hosts: string[], projects: string[], states: string[], config?: ModelConfig) =>
    request<{ profile: ProfileSummary }>('PUT', '/api/profiles/save', { id, name, description, hosts, projects, states, config }),
  updateMeta: (id: string, name: string, description: string, hosts: string[], projects: string[], states: string[]) =>
    request<{ profile: ProfileSummary }>('PUT', '/api/profiles/meta', { id, name, description, hosts, projects, states }),
  apply: (id: string, revision: string) =>
    request<ConfigState>('POST', '/api/profiles/apply', { id, revision }),
  remove: (id: string) => request<{ ok: boolean }>('POST', '/api/profiles/delete', { name: id }),
  exportPreview: (id: string, project: string) =>
    request<{ target: string; exists: boolean; revision: string; profile: ProfileSummary }>('POST', '/api/profiles/export-preview', { id, project }),
  exportToProject: (id: string, project: string, revision: string, confirm: boolean) =>
    request<{ target: string; revision: string; backed_up: string | null }>('POST', '/api/profiles/export-to-project', { id, project, revision, confirm })
};

export interface TeamPolicy {
  enabled: boolean;
  mode?: 'subagent' | 'team';
  max_members?: number;
  worktree?: boolean;
}
export interface CatalogItem { id: string; name: string; description: string; updated_at: string; }
export interface Catalog { hosts: CatalogItem[]; projects: CatalogItem[]; states: CatalogItem[]; }
export type CatalogKind = 'hosts' | 'projects' | 'states';

export interface PortableEnvironment {
  version: 1;
  dsh?: Record<string,number|boolean>;
  browser?: PortableBrowserSettings;
}
export interface PortableBrowserPreset { id: string; name: string; width: number; height: number }
export type PortableBrowserScope = 'host' | 'project' | 'profile' | 'scene';
export interface PortableBrowserSettings {
  version: 1;
  enabled: boolean;
  defaultPreset: string;
  presets: PortableBrowserPreset[];
  matrix: string[];
  overrides: { scope: PortableBrowserScope; key: string; preset: string }[];
}
export interface ProfileSummary {
  hasDsh?: boolean;
  hasBrowser?: boolean;
  environment?: PortableEnvironment;
  file?: string;
  revision?: string;
  id: string;
  name: string;
  description: string;
  hosts: string[];
  projects: string[];
  states: string[];
  updated_at: string;
  active_preset: string;
  models_count: number;
  scenarios_count: number;
  presets_count: number;
}

export interface ProfileEntry extends ProfileSummary {
  config: ModelConfig;
}

export interface Selection {
  tier?: string;
  team?: TeamPolicy;
  reasoning?: string;
}
export interface ModelEntry {
  label: string;
  description?: string;
  enabled: boolean;
  executor: 'codex' | 'claude' | 'dsh';
  provider?: string;
  model?: string;
  reasoning?: string;
  supported_reasoning?: string[];
  supports_vision?: boolean;
  strengths?: string[];
  strengths_description?: string;
}
export interface ScenarioEntry {
  label: string;
  description: string;
  required_capabilities?: string[];
  browser?: { mode: 'direct' | 'subagent' | 'workflow'; workflow?: string };
}
export interface PresetEntry {
  label: string;
  description: string;
  use_case?: string;
  default: Selection;
  scenarios?: Record<string, Selection>;
}
export interface DshConfig {
  child_preset: string;
  scenarios: string[];
  native_reasoning_models?: string[];
}
export interface ModelConfig {
  version: 1;
  description?: string;
  notes?: string[];
  active_preset: string;
  models: Record<string, ModelEntry>;
  scenarios: Record<string, ScenarioEntry>;
  stage_scenarios: Record<string, string>;
  presets: Record<string, PresetEntry>;
  dsh?: DshConfig;
}
export interface AutopilotState {
  declared?: boolean;
  taskWorkspace?: string;
  worktreeDeclared?: boolean;
  worktreeAvailable?: boolean;
  worktreeEnabled?: boolean;
  integrationBranch?: string;
  configValid?: boolean;
  configPath?: string;
  executionEnabled?: boolean;
  orcaAddonEnabled?: boolean;
  branches?: { name: string; current?: boolean; selectable: boolean }[];
  error?: string;
}
export interface ProjectSettings {
  version: number;
  model_association: { workspace_mode?: string; preset: string } | null;
}
export interface TemplateSync {
  source?: string;
  label?: string;
  version?: string;
  revision?: string;
  adopted_revision?: string | null;
  updated_at?: string | null;
  update_available?: boolean | null;
}
export interface ConfigState {
  appliedProfile?: string;
  file: string;
  project: string;
  source: string;
  shared: boolean;
  doc: ModelConfig;
  revision: string;
  added: string[];
  required: string[];
  inspection: {
    active_preset: string;
    ready: boolean;
    ready_presets: string[];
    warnings: string[];
    models_count: number;
    scenarios_count: number;
    presets_count: number;
  };
  autopilot: AutopilotState;
  projectSettings: ProjectSettings;
  projectSettingsRevision: string;
  templateSync: TemplateSync;
  upgradePrompt: string;
  dshSettings?: DshSettings;
}
export interface DshSettings {
  patchFile: string;
  revision: string;
  exists: boolean;
  settings: Record<string, number | null>;
  effective: Record<string, number>;
  desiredFile: string;
  desiredRevision: string;
  desiredExists: boolean;
  expected: Record<string, number | boolean>;
  rows: DshSettingRow[];
  changes?: DshEnvChange[];
  skipped?: { key: string; label: string; status: string }[];
  unchanged?: boolean;
  warnings: string[];
  fields: Record<string, { label: string; hint: string; default: number; max: number }>;
  scope: string;
  applies_to: string;
  restart_required: boolean;
  backupFile?: string;
  saved?: boolean;
  error?: string;
}
export interface DshSettingRow {
  key: string;
  label: string;
  component: string;
  configKey: string;
  category: string;
  type: "number" | "boolean";
  default: number | boolean;
  min: number | null;
  max: number | null;
  current: number | boolean;
  configured: number | boolean | null;
  expected: number | boolean | null;
  status: "matched" | "different" | "unset_expected";
  hint: string;
}
export interface DshEnvChange {
  key: string;
  label: string;
  component: string;
  configKey: string;
  from: number | boolean;
  to: number | boolean;
}
export interface TemplateEntry {
  path: string[];
  key: string;
  kind: 'added' | 'updated' | 'conflict' | 'customized' | 'removed';
  selectable: boolean;
  current?: unknown;
  incoming?: unknown;
  previous?: unknown;
  note?: string;
}
export interface TemplatePreview {
  template: { source: string; label: string; version: string; revision: string };
  state_revision: string;
  last_sync?: { source: string; revision?: string; updated_at?: string } | null;
  entries: TemplateEntry[];
  counts: Record<string, number>;
}

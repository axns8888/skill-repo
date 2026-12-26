export type ExecutionStatus = 'completed' | 'in_progress' | 'blocked' | 'paused' | 'review' | 'pending';
export interface ExecutionNode {
  id: string; title: string; task_id?: string; item_id?: string; children: ExecutionNode[];
}
export interface ExecutionItem {
  id: string; title: string; status: ExecutionStatus; status_label: string | null;
  owner: string | null; updated_at: string | null; blocker: string | null;
  acceptance: string[]; depends_on: string[]; waiting_for: string[]; unverified_scope: string[];
  evidence: { assertion: string | null; evidence_file: string | null; at: string | null }[];
  history: { at: string | null; result: string | null; assertion: string | null }[];
}
export interface ExecutionTask {
  task_id: string; title: string; source: 'active' | 'archive' | 'portable' | 'offline';
  stage: string | null; owner: string | null; updated_at: string | null;
  summary: ExecutionCenter['summary']; next_action: string | null; blockers: string[]; items: ExecutionItem[];
}
export interface ExecutionCenter {
  version: 1; updated_at: string | null; next_action: string | null; warnings: string[];
  summary: Record<ExecutionStatus, number> & { total: number | null; progress_text: string };
  tasks: ExecutionTask[]; tree: ExecutionNode[];
}

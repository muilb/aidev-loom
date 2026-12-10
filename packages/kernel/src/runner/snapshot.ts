// Đọc snapshot của session (02 §3.10): session chạy CHỈ theo snapshot (INV-04), không đọc lại workflow nguồn.
import { WorkflowSchema, type AgentRef, type Db, type Workflow, type WorkflowSource } from '@aidev/contracts';
import type { ResolveSkip } from '../session/runtime.ts';

export interface ResolvedRole {
  ref: AgentRef;
  skipped: ResolveSkip[];
  rest: AgentRef[];
}

export interface Snapshot {
  hash: string;
  workflow: Workflow;
  source: WorkflowSource;
  agents: Record<string, ResolvedRole>;
}

const cache = new Map<string, Snapshot>();

export function readSnapshot(db: Db, hash: string): Snapshot {
  const hit = cache.get(hash);
  if (hit) return hit;
  const row = db
    .prepare('SELECT workflow_json AS w, agents_json AS a FROM workflow_snapshots WHERE hash = ?')
    .get<{ w: string; a: string | null }>(hash);
  if (!row) throw new Error(`kernel: thiếu snapshot ${hash}`);
  const w = JSON.parse(row.w) as { workflow: unknown; source: WorkflowSource };
  const snap: Snapshot = {
    hash,
    workflow: WorkflowSchema.parse(w.workflow),
    source: w.source,
    agents: row.a ? (JSON.parse(row.a) as Record<string, ResolvedRole>) : {},
  };
  // Snapshot bất biến theo hash (INV-04) nên cache an toàn; giới hạn kích thước để không giữ mãi.
  if (cache.size > 200) cache.clear();
  cache.set(hash, snap);
  return snap;
}

// Commit của PR còn session cần (F10 R18): ref giữ chúng chỉ bỏ khi không còn worktree nào, và không còn session nào sẽ tạo worktree từ đó.
import fs from 'node:fs';
import { type Db, WorkspaceInfoSchema } from '@aidev/contracts';
import { pinOf } from '@aidev/kernel';

const SQL = `SELECT workspace_json AS ws, workspace_pin_json AS workspacePinJson, ended_at IS NULL OR resumable = 1 AS open
  FROM sessions WHERE json_extract(workspace_pin_json, '$.fromPr') IS NOT NULL`;

export function prHeadsInUse(db: Db): Set<string> {
  const rows = db.prepare(SQL).all<{ ws: string | null; workspacePinJson: string; open: number }>();
  const used = rows.filter((r) => (r.ws === null ? r.open === 1 : fs.existsSync(WorkspaceInfoSchema.parse(JSON.parse(r.ws)).path)));
  return new Set(used.flatMap((r) => pinOf(r)?.fromPr?.headSha ?? []));
}

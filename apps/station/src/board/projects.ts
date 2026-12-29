// Project trên trạm: chỉ ký hiệu, tên và địa chỉ repo (F17 §6).
import type { StationCommandInput } from '@aidev/contracts';
import { appendChange } from '../store/changes.ts';
import { newId } from '../store/ids.ts';
import { type CommandContext, type CommandResult, StationRefusal } from './context.ts';

export function createProject(ctx: CommandContext, { key, name, repoUrl }: StationCommandInput<'project.create'>): CommandResult {
  if (ctx.db.prepare('SELECT 1 FROM projects WHERE key = ?').get(key) !== undefined) throw new StationRefusal({ code: 'project_exists' });
  const id = newId(ctx.now);
  ctx.db.prepare('INSERT INTO projects (id, key, name, repo_url, created_at) VALUES (?, ?, ?, ?, ?)').run(id, key, name, repoUrl, ctx.now);
  const seq = appendChange(ctx.db, ctx.author, ctx.now, { kind: 'project', projectId: id, action: 'project.create', fields: ['key', 'name', 'repoUrl'] });
  return { seq, createdId: id };
}

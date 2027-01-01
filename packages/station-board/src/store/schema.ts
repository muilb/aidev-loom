// Bảng của trạm (F17 §6, plan F17 §5.2). Bộ migration riêng, không liên quan `aidev.db` của app.
import type { Migration } from '@aidev/adapter-store';

const TABLES = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL) STRICT;
CREATE TABLE devices (
  id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members (id), name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, last_seen_at INTEGER, revoked_at INTEGER
) STRICT;
CREATE TABLE invites (
  id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, member_name TEXT NOT NULL, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, used_at INTEGER
) STRICT;
CREATE TABLE projects (
  id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, repo_url TEXT, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE sprints (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects (id), name TEXT NOT NULL, goal TEXT NOT NULL,
  starts_on TEXT NOT NULL, ends_on TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('open', 'closed')), created_at INTEGER NOT NULL
) STRICT;
-- R8: mỗi project tối đa một sprint đang mở.
CREATE UNIQUE INDEX sprints_one_open ON sprints (project_id) WHERE state = 'open';
CREATE TABLE cards (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects (id), number INTEGER NOT NULL, title TEXT NOT NULL,
  request TEXT NOT NULL, criteria_json TEXT NOT NULL, workflow TEXT NOT NULL, size TEXT, mode TEXT NOT NULL,
  assignee_id TEXT REFERENCES members (id), state TEXT NOT NULL, sprint_id TEXT REFERENCES sprints (id), position INTEGER NOT NULL,
  blocked_reason TEXT, pr_url TEXT, rework_json TEXT NOT NULL, rev INTEGER NOT NULL, created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, UNIQUE (project_id, number)
) STRICT;
CREATE INDEX cards_column ON cards (project_id, state, position);
CREATE TABLE claims (
  token TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards (id), member_id TEXT NOT NULL REFERENCES members (id),
  device_id TEXT NOT NULL REFERENCES devices (id), claimed_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, step TEXT,
  waiting_approval INTEGER NOT NULL DEFAULT 0, branch TEXT, commit_sha TEXT, checks TEXT, ended_at INTEGER,
  -- "Mất liên lạc" đã báo cho các app hay chưa (R26); trạng thái thật luôn tính từ lần nối cuối.
  lost_told INTEGER NOT NULL DEFAULT 0
) STRICT;
-- INV-24: mỗi thẻ tối đa một mã giữ còn hiệu lực.
CREATE UNIQUE INDEX claims_one_active ON claims (card_id) WHERE ended_at IS NULL;
CREATE TABLE comments (
  id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards (id), member_id TEXT NOT NULL REFERENCES members (id),
  at INTEGER NOT NULL, text TEXT NOT NULL, from_stale_claim INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX comments_card ON comments (card_id);
CREATE TABLE applied_commands (
  device_id TEXT NOT NULL REFERENCES devices (id), command_id TEXT NOT NULL, reply_json TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (device_id, command_id)
) STRICT;
CREATE INDEX applied_commands_at ON applied_commands (at);
`;

/** `INSERT OR REPLACE` không kích hoạt trigger xoá, nên phải chặn thêm lúc chèn đè một số đã có. */
const HISTORY = `
CREATE TABLE changes (
  project_id TEXT NOT NULL REFERENCES projects (id), seq INTEGER NOT NULL, at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('project', 'card', 'sprint', 'members', 'comment')),
  card_id TEXT REFERENCES cards (id), sprint_id TEXT REFERENCES sprints (id),
  member_id TEXT REFERENCES members (id), device_id TEXT REFERENCES devices (id),
  action TEXT NOT NULL, fields_json TEXT NOT NULL, moved_from TEXT, moved_to TEXT, reason TEXT,
  PRIMARY KEY (project_id, seq),
  -- Người giữ trạm đổi thành viên bằng dòng lệnh, ngoài ra dòng nào cũng phải có người và máy (R34).
  CHECK (kind = 'members' OR (member_id IS NOT NULL AND device_id IS NOT NULL))
) STRICT;
CREATE INDEX changes_card ON changes (card_id, seq);
CREATE TRIGGER changes_no_update BEFORE UPDATE ON changes BEGIN SELECT RAISE(ABORT, 'history_is_append_only'); END;
CREATE TRIGGER changes_no_delete BEFORE DELETE ON changes BEGIN SELECT RAISE(ABORT, 'history_is_append_only'); END;
CREATE TRIGGER changes_no_replace BEFORE INSERT ON changes
  WHEN EXISTS (SELECT 1 FROM changes WHERE project_id = NEW.project_id AND seq = NEW.seq)
  BEGIN SELECT RAISE(ABORT, 'history_is_append_only'); END;
`;

/** Ghi nhớ của sprint (R50–R52). Lịch sử của ghi nhớ ở bảng riêng và mất cùng ghi nhớ; `changes` không bao giờ xoá được. */
const NOTES = `
ALTER TABLE sprints ADD COLUMN closed_at INTEGER;
ALTER TABLE sprints ADD COLUMN notes_refused INTEGER NOT NULL DEFAULT 0;
UPDATE sprints SET closed_at = COALESCE((SELECT MAX(at) FROM changes WHERE changes.sprint_id = sprints.id AND action = 'sprint.close'), created_at) WHERE state = 'closed';
CREATE TABLE notes (
  id TEXT PRIMARY KEY, sprint_id TEXT NOT NULL REFERENCES sprints (id), card_id TEXT REFERENCES cards (id), origin TEXT NOT NULL,
  content_json TEXT NOT NULL, stop_json TEXT, commit_sha TEXT, pr_url TEXT, member_id TEXT NOT NULL REFERENCES members (id),
  device_id TEXT NOT NULL REFERENCES devices (id), rev INTEGER NOT NULL, edited INTEGER NOT NULL, late INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'chosen', 'dropped')), lesson_json TEXT, merged_into TEXT, decided_by TEXT REFERENCES members (id),
  decided_at INTEGER, lesson_pr_url TEXT, making_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX notes_sprint ON notes (sprint_id, created_at);
CREATE INDEX notes_card ON notes (card_id);
CREATE TABLE note_wants (
  note_id TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE, member_id TEXT NOT NULL REFERENCES members (id), at INTEGER NOT NULL, PRIMARY KEY (note_id, member_id)
) STRICT;
CREATE TABLE note_changes (
  id INTEGER PRIMARY KEY, note_id TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE, at INTEGER NOT NULL, member_id TEXT NOT NULL REFERENCES members (id),
  device_id TEXT NOT NULL REFERENCES devices (id), action TEXT NOT NULL, fields_json TEXT NOT NULL
) STRICT;
CREATE INDEX note_changes_note ON note_changes (note_id);
`;

export const STATION_MIGRATIONS: readonly Migration[] = [
  { version: 1, name: '001_station', sql: TABLES + HISTORY }, { version: 2, name: '002_notes', sql: NOTES },
];

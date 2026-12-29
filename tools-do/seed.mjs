// Dữ liệu đo: n thẻ kiểu thường gặp. 10% backlog, 4% ở sprint đang mở (đủ cột), còn lại đã xong ở 20 sprint cũ.
import { DatabaseSync } from 'node:sqlite';
const T0 = 1_760_000_000_000;
let k = 0;
const id = () => '01' + String(++k).padStart(24, '0');
const words = 'thêm nút xuất báo cáo cho màn hình danh sách và kiểm tra quyền trước khi ghi file ra đĩa rồi báo kết quả'.split(' ');
const text = (n, seed) => { let s = ''; for (let i = seed; s.length < n; i++) s += words[i % words.length] + ' '; return s.slice(0, n).trim(); };
export function seed(file, n, { an, binh }, chars = 600) {
  const db = new DatabaseSync(file, { timeout: 5000 });
  const project = id();
  db.exec('BEGIN');
  db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?, ?)').run(project, 'DO' + n, 'Đo ' + n, null, T0);
  const sprints = Array.from({ length: 21 }, (_, i) => { const s = id(); db.prepare('INSERT INTO sprints VALUES (?,?,?,?,?,?,?,?)').run(s, project, 'Sprint ' + (i + 1), 'Mục tiêu', '2026-01-05', '2026-01-16', i === 20 ? 'open' : 'closed', T0 + i); return s; });
  const put = db.prepare(`INSERT INTO cards (id, project_id, number, title, request, criteria_json, workflow, size, mode, assignee_id, state, sprint_id, position, blocked_reason, pr_url, rework_json, rev, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const count = {};
  for (let i = 0; i < n; i++) {
    const r = i / n;
    const open = r >= 0.1 && r < 0.14;
    // Không thẻ nào ở "Sẵn sàng" giao cho máy đang đo, để máy không tự lấy việc.
    const state = r < 0.1 ? 'backlog' : open ? ['ready', 'review', 'done'][i % 3] : 'done';
    const who = state === 'ready' ? binh : i % 5 === 0 ? an : binh;
    const position = (count[state] = (count[state] ?? 0) + 1);
    put.run(id(), project, i + 1, `Việc ${i + 1}: ${text(40, i)}`, text(chars, i), JSON.stringify([text(60, i), text(60, i + 3), text(60, i + 7)]), 'implement', 'S', 'agent', who, state,
      state === 'backlog' ? null : open ? sprints[20] : sprints[i % 20], position, null, state === 'done' || state === 'review' ? `https://git.example.test/nhom/web/pull/${i + 1}` : null, '[]', 1, T0 + i, T0 + i);
  }
  db.exec('COMMIT');
  db.close();
  return project;
}

// Nguồn memory `personal` (F15 R4, R8; T-15-04): bảng `personal_memory` trên máy, của project hoặc của mọi project. Chỉ đọc;
// thêm / sửa / xoá ở Phase 3 (R59). Không lên repo, không gửi Jev (R28).
import { createHash } from 'node:crypto';
import { MEMORY_ENTRY_LIMITS, type MemorySource, type MemoryUnit } from '@aidev/contracts';
import { clipBytes, safeLine, safeText, usablePath } from '@aidev/service-memory-retrieval';
import type { MemoryDb } from './episodes.ts';
import { NO_STORE_VERSION } from './team-source.ts';

/** Số mục mới nhất được đọc (spec không nêu). Từng mục theo giới hạn R15 (`MEMORY_ENTRY_LIMITS`), phần vượt bị cắt. */
export const PERSONAL_MAX = 500;
/** Như `FORMAT` của `episodes.ts`. */
const FORMAT = 1;
const L = MEMORY_ENTRY_LIMITS;

interface Row { id: string; title: string; summary: string | null; body: string | null; tags: string | null; paths: string | null }

function strings(json: string | null): string[] {
  try {
    const v: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function toUnit(r: Row, version: string): MemoryUnit {
  const id = `ca-nhan:${r.id}`;
  return {
    // Bảng không có cột loại: `domain` là loại không được cộng điểm theo vai trò (R24).
    id, tier: 'semantic', scope: 'personal', kind: 'domain', title: safeLine(r.title, L.titleChars) || id, summary: safeLine(r.summary ?? '', L.summaryChars),
    body: clipBytes(safeText(r.body ?? '').replace(/\r\n?/g, '\n').trim(), L.bodyBytes),
    paths: strings(r.paths).filter((p) => usablePath(p, 500)).slice(0, L.paths),
    tags: strings(r.tags).map((t) => safeLine(t, 100)).filter((t) => t !== '').slice(0, L.tags),
    links: [], status: 'active', provenance: { source: 'personal', version },
  };
}

/** Nguồn `personal`; mục mới nhất đứng trước. Version = băm nội dung, không dựa vào `updated_at`. */
export function createPersonalSource({ db }: { db: MemoryDb }): MemorySource {
  const query = db.prepare(`SELECT id, title, summary, body, tags_json AS tags, paths_json AS paths FROM personal_memory
    WHERE project_id = ? OR project_id IS NULL ORDER BY id DESC LIMIT ${PERSONAL_MAX}`);
  const read = (projectId: string): { rows: Row[]; version: string } => {
    const rows = query.all<Row>(projectId);
    return { rows, version: rows.length === 0 ? NO_STORE_VERSION : createHash('sha256').update(JSON.stringify([FORMAT, rows])).digest('hex').slice(0, 32) };
  };
  return {
    id: 'personal',
    tier: 'semantic',
    version: ({ projectId }) => Promise.resolve(read(projectId).version),
    load: ({ projectId }) => {
      const { rows, version } = read(projectId);
      return Promise.resolve(rows.map((r) => toUnit(r, version)));
    },
  };
}

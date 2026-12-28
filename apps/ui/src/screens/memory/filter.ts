// Bộ lọc màn Memory (F15 R55 phần Phase 2; T-15-17): loại, tag, đường dẫn, trạng thái, "cần xác minh". Ô chữ (tag, đường
// dẫn) bỏ khoảng trắng hai đầu, rỗng = không lọc; vượt độ dài contract thì không gọi engine, báo ngay ở ô.
import { MEMORY_ENTRY_TYPES, MEMORY_STATUSES, type ApiInput, type MemoryEntryType, type MemoryStatus } from '@aidev/contracts';

type MemoryListFilter = NonNullable<ApiInput<'memory.list'>['filter']>;

export interface MemoryDraft {
  type: MemoryEntryType | '';
  status: MemoryStatus | '';
  tag: string;
  path: string;
  /** `any` = không lọc; `yes` / `no` = chỉ mục cần / không cần xác minh. */
  needsVerify: 'any' | 'yes' | 'no';
}

export const EMPTY_DRAFT: MemoryDraft = { type: '', status: '', tag: '', path: '', needsVerify: 'any' };

/** Độ dài tối đa của ô chữ (`MemoryListFilterSchema`). */
export const TEXT_MAX = { tag: 100, path: 500 } as const;

export const isTypeChoice = (v: string): v is MemoryDraft['type'] => v === '' || (MEMORY_ENTRY_TYPES as readonly string[]).includes(v);
export const isStatusChoice = (v: string): v is MemoryDraft['status'] => v === '' || (MEMORY_STATUSES as readonly string[]).includes(v);
export const isVerifyChoice = (v: string): v is MemoryDraft['needsVerify'] => v === 'any' || v === 'yes' || v === 'no';

/** Số bộ lọc đang đặt trong nút "Lọc". Không tính tag: ô tag luôn hiện. */
export const hiddenFilterCount = (d: MemoryDraft): number => [d.type !== '', d.status !== '', d.needsVerify !== 'any', d.path.trim() !== ''].filter(Boolean).length;

export type FilterResult = { ok: true; filter: MemoryListFilter } | { ok: false; tooLong: 'tag' | 'path' };

export function toMemoryFilter(d: MemoryDraft): FilterResult {
  const tag = d.tag.trim();
  const path = d.path.trim();
  if (tag.length > TEXT_MAX.tag) return { ok: false, tooLong: 'tag' };
  if (path.length > TEXT_MAX.path) return { ok: false, tooLong: 'path' };
  return {
    ok: true,
    filter: {
      ...(d.type === '' ? {} : { type: d.type }),
      ...(d.status === '' ? {} : { status: d.status }),
      ...(tag === '' ? {} : { tag }),
      ...(path === '' ? {} : { path }),
      ...(d.needsVerify === 'any' ? {} : { needsVerify: d.needsVerify === 'yes' }),
    },
  };
}

// Dòng Memory mỗi lượt agent (F03 R14, F15 R31, AC-03-13): gom bản ghi `memory_usage` của một step run thành số liệu
// hiển thị. Thuần (không React). UI không tính lại dữ liệu engine: chỉ đếm và cộng đúng các bản ghi engine trả về.
// - Mục được đưa vào = bản ghi `injected` của chiến lược `active`, trừ mục cắt vì hết trần (`reason: budget`).
// - Mục agent tự đọc (`kind: read`) không tính vào số mục, có dấu riêng trong danh sách.
// - Chiến lược shadow chọn khác (theo `unitId`) → "+a / −b mục" so với `active`.
import { SELECTION_LEVELS, type MemoryLevel, type MemoryUsageRecord, type SelectionLevel, type SessionMemoryUsageGroup } from '@aidev/contracts';

export type InjectedRecord = Extract<MemoryUsageRecord, { kind: 'injected' }>;
export type ReadRecord = Extract<MemoryUsageRecord, { kind: 'read' }>;
export type ChosenReason = Exclude<InjectedRecord['reason'], 'budget'>;

export const CHOSEN_REASONS: readonly ChosenReason[] = ['engine', 'jev', 'default'];

export interface ShadowDiff {
  strategy: string;
  added: number;
  removed: number;
}

export interface MemorySummary {
  /** Số mục được đưa vào (active, không tính mục cắt vì trần). */
  count: number;
  byReason: Record<ChosenReason, number>;
  /** Tổng `tokensEst` của các mục được đưa vào. */
  tokens: number;
  level: MemoryLevel | null;
  /** Chiến lược `active` của step run; null khi không có mục `injected` active nào. */
  strategy: string | null;
  /** Mục được đưa vào theo cấp chèn (R26: map → summary → full), giữ thứ tự engine trả. */
  byLevel: { level: SelectionLevel; records: InjectedRecord[] }[];
  /** Mục bị cắt vì hết trần (`reason: budget`). */
  cut: InjectedRecord[];
  reads: ReadRecord[];
  /** Chỉ chiến lược shadow chọn khác `active`. */
  shadow: ShadowDiff[];
  moreRecords: number;
}

export function summarizeMemory(group: SessionMemoryUsageGroup): MemorySummary {
  const injected = group.records.filter((r): r is InjectedRecord => r.kind === 'injected');
  const active = injected.filter((r) => r.mode === 'active');
  const chosen = active.filter((r) => r.reason !== 'budget');
  const byReason: Record<ChosenReason, number> = { engine: 0, jev: 0, default: 0 };
  for (const r of chosen) if (r.reason !== 'budget') byReason[r.reason] += 1;

  const activeIds = new Set(chosen.map((r) => r.unitId));
  const shadowSets = new Map<string, Set<string>>();
  for (const r of injected) {
    if (r.mode !== 'shadow' || r.reason === 'budget') continue;
    const set = shadowSets.get(r.strategy) ?? new Set<string>();
    set.add(r.unitId);
    shadowSets.set(r.strategy, set);
  }
  const shadow: ShadowDiff[] = [];
  for (const [strategy, ids] of shadowSets) {
    const added = [...ids].filter((id) => !activeIds.has(id)).length;
    const removed = [...activeIds].filter((id) => !ids.has(id)).length;
    if (added > 0 || removed > 0) shadow.push({ strategy, added, removed });
  }

  return {
    count: chosen.length,
    byReason,
    tokens: chosen.reduce((sum, r) => sum + r.tokensEst, 0),
    level: group.level,
    strategy: active[0]?.strategy ?? null,
    byLevel: SELECTION_LEVELS.map((level) => ({ level, records: chosen.filter((r) => r.level === level) })).filter((g) => g.records.length > 0),
    cut: active.filter((r) => r.reason === 'budget'),
    reads: group.records.filter((r): r is ReadRecord => r.kind === 'read'),
    shadow,
    moreRecords: group.moreRecords,
  };
}

/** "6,2k" / "850": token ước lượng gọn theo ngôn ngữ giao diện (F15 §5 "≈ 6,2k token"). */
export function compactTokens(n: number, lang: string): string {
  if (n < 1000) return n.toLocaleString(lang);
  return `${(n / 1000).toLocaleString(lang, { maximumFractionDigits: 1 })}k`;
}

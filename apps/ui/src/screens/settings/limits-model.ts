// Settings › Giới hạn (F12 R8, R9): kiểm giá trị đang gõ và dựng patch `settings.update`. Thuần.
// Cùng quy tắc với `LimitsSettingsSchema` / `BudgetSettingsSchema` của contracts; engine vẫn kiểm lại khi lưu.
import { SCHEDULER_LIMITS, SESSION_BUDGET_HARD_CAP, TREE_BUDGET_CAP, type AppSettings, type BudgetSettings, type SettingsPatch } from '@aidev/contracts';

/** Số nguyên dương gõ trong ô; sai dạng → null. */
export function parseCount(raw: string): number | null {
  const s = raw.trim();
  const n = Number(s);
  return /^\d+$/.test(s) && n > 0 && Number.isSafeInteger(n) ? n : null;
}

// ───────────── Chạy song song (R8) ─────────────

/** `maxParallel`, `maxPerProject`, hoặc `provider:<id>` (= `providers.<id>.maxConcurrent`). */
export type SlotKey = 'maxParallel' | 'maxPerProject' | `provider:${string}`;
export type SlotDraft = Partial<Record<SlotKey, string>>;

export function slotValue(limits: AppSettings['limits'], key: SlotKey): number {
  if (key === 'maxParallel' || key === 'maxPerProject') return limits[key];
  return limits.providers[key.slice('provider:'.length)]?.maxConcurrent ?? SCHEDULER_LIMITS.defaultMaxConcurrent;
}

/** Ô sai khoảng 1–8 vào `invalid` (AC-12-05); `patch` chỉ gồm khoá đã đổi, `undefined` khi không có gì để lưu. */
export function checkSlots(draft: SlotDraft, limits: AppSettings['limits']): { invalid: ReadonlySet<SlotKey>; patch: SettingsPatch['limits'] } {
  const invalid = new Set<SlotKey>();
  const patch: NonNullable<SettingsPatch['limits']> = {};
  for (const [k, raw] of Object.entries(draft) as [SlotKey, string][]) {
    const n = parseCount(raw);
    if (n === null || n < SCHEDULER_LIMITS.min || n > SCHEDULER_LIMITS.max) invalid.add(k);
    else if (n === slotValue(limits, k)) continue;
    else if (k === 'maxParallel' || k === 'maxPerProject') patch[k] = n;
    // Engine thay nguyên `providers` khi vá nhóm `limits` → gửi cả map, giữ provider khác.
    else patch.providers = { ...limits.providers, ...patch.providers, [k.slice('provider:'.length)]: { maxConcurrent: n } };
  }
  return { invalid, patch: Object.keys(patch).length > 0 ? patch : undefined };
}

// ───────────── Budget (R9) ─────────────

export const BUDGET_SECTIONS = ['session', 'chat', 'tree'] as const;
export type BudgetSection = (typeof BUDGET_SECTIONS)[number];
export type BudgetField = 'tokens' | 'turns' | 'minutes';
export type BudgetKey = `${BudgetSection}.${BudgetField}`;
export type BudgetDraft = Partial<Record<BudgetKey, string>>;
export interface BudgetFieldError {
  code: 'invalid' | 'over' | 'below';
  /** Trần (`over`) hoặc sàn (`below`). */
  cap: number;
}

/** Phút không cộng dồn theo cây nên `tree` không có ô phút (02 §14.2). */
export function budgetFields(section: BudgetSection): readonly BudgetField[] {
  return section === 'tree' ? ['tokens', 'turns'] : ['tokens', 'turns', 'minutes'];
}

function savedValue(budget: BudgetSettings, section: BudgetSection, f: BudgetField): number | null {
  return (budget[section] as Partial<Record<BudgetField, number | null>>)[f] ?? null;
}

export function budgetText(draft: BudgetDraft, budget: BudgetSettings, section: BudgetSection, f: BudgetField): string {
  return draft[`${section}.${f}`] ?? String(savedValue(budget, section, f) ?? '');
}

export interface BudgetCheck {
  errors: Partial<Record<BudgetKey, BudgetFieldError>>;
  /** Trần đang áp cho từng ô, theo giá trị đang gõ (trần của chat = trần session trong form). */
  caps: Record<BudgetSection, Record<BudgetField, number>>;
  /** Mục đã đổi, đủ trường (engine thay nguyên từng mục); `undefined` khi còn lỗi hoặc không có gì để lưu. */
  patch: SettingsPatch['budget'];
}

/** Trần session ≤ trần cứng; chat ≤ trần session; trần session ≤ trần cây ≤ trần cây của app. Phút chỉ được trống ở chat. */
export function checkBudgetSettings(draft: BudgetDraft, budget: BudgetSettings): BudgetCheck {
  const errors: BudgetCheck['errors'] = {};
  const session: Record<BudgetField, number> = { ...SESSION_BUDGET_HARD_CAP };
  const caps = { session: { ...SESSION_BUDGET_HARD_CAP }, chat: session, tree: { ...TREE_BUDGET_CAP, minutes: 0 } };
  const patch: NonNullable<SettingsPatch['budget']> = {};
  // `session` đứng đầu: hai mục sau so với nó.
  for (const s of BUDGET_SECTIONS) {
    let changed = false;
    const next: Partial<Record<BudgetField, number | null>> = {};
    for (const f of budgetFields(s)) {
      const raw = budgetText(draft, budget, s, f);
      const n = parseCount(raw);
      const unlimited = s === 'chat' && f === 'minutes' && raw.trim() === '';
      const cap = caps[s][f];
      let error: BudgetFieldError | undefined;
      if (n === null) error = unlimited ? undefined : { code: 'invalid', cap };
      else if (n > cap) error = { code: 'over', cap };
      else if (s === 'tree' && n < session[f]) error = { code: 'below', cap: session[f] };
      if (error) errors[`${s}.${f}`] = error;
      // Ô trần session đang sai thì hai mục sau so với giá trị đã lưu, không báo lỗi dây chuyền.
      if (s === 'session') session[f] = error || n === null ? (savedValue(budget, s, f) ?? cap) : n;
      next[f] = n;
      changed ||= n !== savedValue(budget, s, f);
    }
    if (changed) Object.assign(patch, { [s]: next });
  }
  const ready = Object.keys(patch).length > 0 && Object.keys(errors).length === 0;
  return { errors, caps, patch: ready ? patch : undefined };
}

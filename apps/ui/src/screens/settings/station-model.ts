// Settings › Trạm (F12 R26; T-17-22): kiểm giá trị đang gõ theo schema của contracts. Thuần.
import { BoardSettingsPatchSchema, StationAddressSchema, type BoardSettings, type SettingsPatch } from '@aidev/contracts';
import { parseCount } from './limits-model.ts';

type BoardSettingsPatch = NonNullable<SettingsPatch['board']>;

/** Bỏ khoảng trắng và dấu `/` cuối do chép từ trình duyệt; sai dạng → null. */
export function parseAddress(text: string): string | null {
  const r = StationAddressSchema.safeParse(text.trim().replace(/\/+$/, ''));
  return r.success ? r.data : null;
}

/** Chỉ các ô đã sửa. `allDay`: không giới hạn giờ, tức `hours: null`. */
export interface StationDraft {
  address?: string;
  level?: BoardSettings['level'];
  allDay?: boolean;
  from?: string;
  to?: string;
  maxSessions?: string;
  dailyTokens?: string;
}
export type StationForm = Required<StationDraft>;
export type StationInvalid = Exclude<keyof BoardSettingsPatch, 'level'>;

/** Giờ điền sẵn khi vừa bỏ "Cả ngày". */
const HOURS = { from: '09:00', to: '18:00' };

export function stationForm(b: BoardSettings): StationForm {
  return { address: b.address ?? '', level: b.level, allDay: b.hours === null, ...(b.hours ?? HOURS), maxSessions: String(b.maxSessions), dailyTokens: String(b.dailyTokens) };
}

/** `patch` chỉ gồm giá trị đã đổi; ô sai nằm trong `invalid`. */
export function checkStation(draft: StationDraft, board: BoardSettings): { invalid: ReadonlySet<StationInvalid>; patch: BoardSettingsPatch } {
  const f = { ...stationForm(board), ...draft };
  const next = {
    address: parseAddress(f.address),
    level: f.level,
    hours: f.allDay ? null : { from: f.from, to: f.to },
    maxSessions: parseCount(f.maxSessions),
    dailyTokens: parseCount(f.dailyTokens),
  };
  const invalid = new Set<StationInvalid>(BoardSettingsPatchSchema.safeParse(next).error?.issues.map((i) => i.path[0] as StationInvalid));
  // Đang nối trạm thì địa chỉ không được trống; muốn bỏ trạm thì dùng "Ngắt trạm".
  if (next.address === null) invalid.add('address');
  const changed = Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(board[k as keyof typeof next]));
  return { invalid, patch: Object.fromEntries(changed) };
}

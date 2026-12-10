// Chuỗi giao diện do main tự vẽ (khay, hộp xác nhận thoát, thông báo OS — F16 R17, R18, R21), VI + JA.
// Renderer dùng i18next (apps/ui/src/locales); main không nạp được bundle đó nên giữ bảng nhỏ ở đây.
export type MainLocale = 'vi' | 'ja';

export interface MainStrings {
  /** R17: tooltip và dòng đầu menu khay (không bấm được), luôn đủ hai số. */
  trayTooltip(running: number, queued: number): string;
  trayOpen: string;
  trayNeedsYou(n: number): string;
  trayNewSession: string;
  trayQuit: string;
  trayNoticeTitle: string;
  trayNoticeBody(n: number): string;
  quitTitle: string;
  quitMessage(n: number): string;
  quitDetail(titles: readonly string[], more: number): string;
  quitNow: string;
  cancel: string;
}

const VI: MainStrings = {
  trayTooltip: (r, q) => `aidev — ${r} đang chạy · ${q} đang chờ`,
  trayOpen: 'Mở aidev',
  trayNeedsYou: (n) => `Cần bạn (${n})`,
  trayNewSession: 'Session mới',
  trayQuit: 'Thoát',
  trayNoticeTitle: 'aidev vẫn đang chạy',
  trayNoticeBody: (n) => `aidev vẫn chạy ${n} session ở khay hệ thống.`,
  quitTitle: 'Thoát aidev',
  quitMessage: (n) => `Còn ${n} session đang chạy hoặc đang chờ. Thoát ngay sẽ dừng chúng (đánh dấu bị gián đoạn, chạy tiếp được khi mở lại).`,
  quitDetail: (t, more) => [...t.map((x) => `• ${x}`), ...(more > 0 ? [`… và ${more} session khác`] : [])].join('\n'),
  quitNow: 'Thoát ngay',
  cancel: 'Huỷ',
};

const JA: MainStrings = {
  trayTooltip: (r, q) => `aidev — 実行中 ${r} 件 · 待機中 ${q} 件`,
  trayOpen: 'aidev を開く',
  trayNeedsYou: (n) => `対応待ち (${n})`,
  trayNewSession: '新しいセッション',
  trayQuit: '終了',
  trayNoticeTitle: 'aidev は実行中です',
  trayNoticeBody: (n) => `aidev はシステムトレイで ${n} 件のセッションを実行しています。`,
  quitTitle: 'aidev を終了',
  quitMessage: (n) => `実行中または待機中のセッションが ${n} 件あります。今すぐ終了すると停止します（中断として記録され、次回起動時に再開できます）。`,
  quitDetail: (t, more) => [...t.map((x) => `• ${x}`), ...(more > 0 ? [`… ほか ${more} 件`] : [])].join('\n'),
  quitNow: '今すぐ終了',
  cancel: 'キャンセル',
};

export function mainStrings(locale: string): MainStrings {
  return locale.toLowerCase().startsWith('ja') ? JA : VI;
}

/** Icon khay 32×32 (PNG). */
export const TRAY_ICON_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAWUlEQVR4nGNgwAJUk1//pwXGZhfNLSXKMfS2HMMRI9sBA2U53BGjDhh1ALEKSQWjDqCpAyhRM+qAUQcMDwcQA0YdQHUH0AqPOmDUAQPfLB91wKDonA5k9xwAjikM/4+As0wAAAAASUVORK5CYII=';

// Chuỗi giao diện do main tự vẽ (khay, hộp xác nhận thoát, thông báo OS — F16 R17, R18, R21; F09 R1), VI + JA.
// Renderer dùng i18next (apps/ui/src/locales); main không nạp được bundle đó nên giữ bảng nhỏ ở đây.
import type { ApprovalKind } from '@aidev/contracts';

export type MainLocale = 'vi' | 'ja';

export interface MainStrings {
  /** R17: tooltip và dòng đầu menu khay (không bấm được), luôn đủ hai số. */
  trayTooltip(running: number, queued: number): string;
  trayOpen: string;
  /** R17 + glossary "needs you": cùng tên màn Cần bạn (VI Cần bạn, JA 要対応; T-16-21, câu hỏi mở 7 của plan F16). */
  trayNeedsYou(n: number): string;
  trayNewSession: string;
  /** R6: mô tả overlay taskbar cho trình đọc màn hình, cùng câu với badge của thanh icon. */
  overlayNeedsYou(n: number): string;
  trayQuit: string;
  trayNoticeTitle: string;
  trayNoticeBody(n: number): string;
  quitTitle: string;
  quitMessage(n: number): string;
  quitDetail(titles: readonly string[], more: number): string;
  /** R18: "Dừng ở ranh giới bước rồi thoát". */
  quitPause: string;
  quitNow: string;
  quitWaiting(steps: number): string;
  quitWaitingDetail: string;
  /** Ẩn hộp chờ, app vẫn chờ rồi thoát. */
  quitWaitingHide: string;
  cancel: string;
  /** F12 R25 (T-16-48): hộp hỏi khi bản nháp sắp mất; `n` = số nhóm có thay đổi chưa lưu. */
  draftsCloseTitle: string;
  draftsMessage(n: number): string;
  draftsDetail: string;
  draftsDiscard: string;
  draftsStay: string;
  /** T-12-76: cửa sổ vừa tải lại mà lại trắng. */
  blankTitle: string;
  blankMessage: string;
  blankDetail: string;
  blankReload: string;
  blankLater: string;
  /** F09 R1 (T-16-33): tiêu đề thông báo OS của một việc chờ người; thân là tiêu đề của việc. */
  notifyTitle(kind: ApprovalKind, session: string): string;
}

/** Cùng chữ với cột loại của màn Cần bạn (`needsYou.kind` trong f16.json của renderer). */
const VI_KIND: Record<ApprovalKind, string> = {
  plan: 'Duyệt plan', changes: 'Duyệt thay đổi', policy_override: 'Override policy', input: 'Trả lời câu hỏi',
  decision: 'Chọn phương án', memory_proposal: 'Đề xuất memory',
};

const VI: MainStrings = {
  trayTooltip: (r, q) => `aidev — ${r} đang chạy · ${q} đang chờ`,
  trayOpen: 'Mở aidev',
  trayNeedsYou: (n) => `Cần bạn (${n})`,
  trayNewSession: 'Session mới',
  overlayNeedsYou: (n) => `Cần bạn, ${n} việc đang chờ`,
  trayQuit: 'Thoát',
  trayNoticeTitle: 'aidev vẫn đang chạy',
  trayNoticeBody: (n) => `aidev vẫn chạy ${n} session ở khay hệ thống.`,
  quitTitle: 'Thoát aidev',
  quitMessage: (n) => `Còn ${n} session đang chạy hoặc đang chờ. Dừng ở ranh giới bước: chờ bước hiện tại xong rồi tạm dừng. Thoát ngay: dừng luôn (đánh dấu bị gián đoạn, chạy tiếp được khi mở lại).`,
  quitDetail: (t, more) => [...t.map((x) => `• ${x}`), ...(more > 0 ? [`… và ${more} session khác`] : [])].join('\n'),
  quitPause: 'Dừng ở ranh giới bước rồi thoát',
  quitNow: 'Thoát ngay',
  quitWaiting: (n) => `Đang chờ ${n} bước kết thúc…`,
  quitWaitingDetail: 'aidev tự thoát khi xong. Ẩn hộp này thì aidev vẫn chờ rồi thoát; chọn Thoát lần nữa để hiện lại.',
  quitWaitingHide: 'Ẩn',
  cancel: 'Huỷ',
  draftsCloseTitle: 'Đóng cửa sổ',
  draftsMessage: (n) => `Có ${n} nhóm cài đặt đang sửa mà chưa lưu.`,
  draftsDetail: 'Bỏ thay đổi thì nội dung chưa lưu mất hẳn. Ở lại để lưu trước.',
  draftsDiscard: 'Bỏ thay đổi',
  draftsStay: 'Ở lại',
  blankTitle: 'Cửa sổ gặp lỗi',
  blankMessage: 'Cửa sổ này vừa được tải lại nhưng vẫn không hiện được.',
  blankDetail: 'Session đang chạy không bị ảnh hưởng. Nếu tải lại vẫn không được, hãy thoát aidev rồi mở lại.',
  blankReload: 'Tải lại cửa sổ',
  blankLater: 'Để sau',
  notifyTitle: (kind, session) => `${VI_KIND[kind]} · ${session}`,
};

const JA_KIND: Record<ApprovalKind, string> = {
  plan: 'プランの承認', changes: '変更の承認', policy_override: 'ポリシーのオーバーライド', input: '質問への回答', decision: '選択肢の決定', memory_proposal: 'メモリの提案',
};

const JA: MainStrings = {
  trayTooltip: (r, q) => `aidev — 実行中 ${r} 件 · 待機中 ${q} 件`,
  trayOpen: 'aidev を開く',
  trayNeedsYou: (n) => `要対応 (${n})`,
  trayNewSession: '新しいセッション',
  overlayNeedsYou: (n) => `要対応、対応待ち ${n} 件`,
  trayQuit: '終了',
  trayNoticeTitle: 'aidev は実行中です',
  trayNoticeBody: (n) => `aidev はシステムトレイで ${n} 件のセッションを実行しています。`,
  quitTitle: 'aidev を終了',
  quitMessage: (n) => `実行中または待機中のセッションが ${n} 件あります。「ステップの区切りで停止して終了」は現在のステップの完了を待って一時停止します。「今すぐ終了」はすぐに停止します（中断として記録され、次回起動時に再開できます）。`,
  quitDetail: (t, more) => [...t.map((x) => `• ${x}`), ...(more > 0 ? [`… ほか ${more} 件`] : [])].join('\n'),
  quitPause: 'ステップの区切りで停止して終了',
  quitNow: '今すぐ終了',
  quitWaiting: (n) => `${n} 件のステップの完了を待っています…`,
  quitWaitingDetail: '完了すると aidev は自動的に終了します。このダイアログを隠しても待機は続きます。もう一度「終了」を選ぶと再表示されます。',
  quitWaitingHide: '隠す',
  cancel: 'キャンセル',
  draftsCloseTitle: 'ウィンドウを閉じる',
  draftsMessage: (n) => `未保存の変更がある設定グループが ${n} 件あります。`,
  draftsDetail: '変更を破棄すると、未保存の内容は元に戻せません。保存する場合は編集に戻ってください。',
  draftsDiscard: '変更を破棄',
  draftsStay: '編集に戻る',
  blankTitle: 'ウィンドウのエラー',
  blankMessage: 'このウィンドウを再読み込みしましたが、まだ表示できません。',
  blankDetail: '実行中のセッションには影響しません。再読み込みしても直らない場合は、aidev を終了してからもう一度開いてください。',
  blankReload: 'ウィンドウを再読み込み',
  blankLater: 'あとで',
  notifyTitle: (kind, session) => `${JA_KIND[kind]} · ${session}`,
};

export function mainStrings(locale: string): MainStrings {
  return locale.toLowerCase().startsWith('ja') ? JA : VI;
}

/** Icon khay 32×32 (PNG). */
export const TRAY_ICON_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAWUlEQVR4nGNgwAJUk1//pwXGZhfNLSXKMfS2HMMRI9sBA2U53BGjDhh1ALEKSQWjDqCpAyhRM+qAUQcMDwcQA0YdQHUH0AqPOmDUAQPfLB91wKDonA5k9xwAjikM/4+As0wAAAAASUVORK5CYII=';

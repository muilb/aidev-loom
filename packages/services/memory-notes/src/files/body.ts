// Thân của một bài học (F15 R39): ba đoạn, dòng mâu thuẫn nếu có, rồi dòng ai chốt. Không tự cắt: quá 2 KB thì người dùng rút ngắn.
import { oneLine } from './suggest.ts';
import type { LessonChoice, LessonStamp } from './types.ts';

/** Ngôn ngữ của các nhãn trong file, theo ngôn ngữ app của người tạo. Nội dung ghi nhớ giữ nguyên ngôn ngữ của nó (R19). */
export type LessonLang = 'vi' | 'ja';

const TEXT = {
  vi: {
    what: 'Chuyện gì', why: 'Vì sao', next: 'Lần sau làm gì',
    conflict: (ids: string) => `> ⚠️ Mâu thuẫn: có thể trái với ${ids}. Người chốt đã xem và vẫn giữ.`,
    stamp: (who: string, date: string, from: string) => `Chốt: ${who}, ${date}.${from && ` Lấy từ: ${from}`}`,
    moc: 'Bài học của nhóm', mocSummary: 'Các bài học chưa thuộc trang mục lục nào khác',
  },
  ja: {
    what: '何が起きたか', why: 'なぜ', next: '次にすること',
    conflict: (ids: string) => `> ⚠️ 矛盾: ${ids} と食い違う可能性があります。確認のうえ残しました。`,
    stamp: (who: string, date: string, from: string) => `確定: ${who}、${date}。${from && `出典: ${from}`}`,
    moc: 'チームの教訓', mocSummary: 'ほかの目次ページに入っていない教訓',
  },
} as const;

export const mocText = (lang: LessonLang): { title: string; summary: string } => ({ title: TEXT[lang].moc, summary: TEXT[lang].mocSummary });

const paragraph = (s: string): string => s.replace(/\r\n?/g, '\n').trim();

export function lessonBody({ note, conflicts = [] }: Pick<LessonChoice, 'note' | 'conflicts'>, { decidedBy, date, sprint, lang }: LessonStamp): string {
  const t = TEXT[lang];
  const from = [...new Set([...note.cards, ...(sprint ? [sprint] : [])].map(oneLine))].filter((s) => s !== '').join(', ');
  return [
    ...(['what', 'why', 'next'] as const).map((k) => `**${t[k]}:** ${paragraph(note[k])}`),
    ...(conflicts.length > 0 ? [t.conflict(conflicts.map((id) => `[[${id}]]`).join(', '))] : []),
    t.stamp(oneLine(decidedBy), date, from),
  ].join('\n\n');
}

/** `[[id]]` trỏ tới mục không có trong kho thì chỉ còn chữ, để lint R21 không báo link hỏng. */
export const unlink = (text: string, known: (id: string) => boolean): string =>
  text.replace(/\[\[([^\]|#\n]+)(?:[#|]([^\]\n]*))?\]\]/g, (all, id: string, alias?: string) => (known(id.trim()) ? all : (alias ?? id).trim()));

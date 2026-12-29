// Ký tự ẩn và ký tự đảo chiều trong chữ sẽ đưa cho agent (F12 R2d, F17 R10b, INV-21; T-05-13). Người đọc phải thấy đúng chữ sẽ
// gửi cho agent: ký tự đổi hướng chữ (Trojan Source), ký tự không độ rộng, `\r` đơn (Claude Code coi là xuống dòng, trình duyệt
// thì không), ký tự điều khiển C0 / C1 và ký tự "bị bỏ qua mặc định" (ký tự tag, variation selector dùng để giấu chữ nhắm vào
// LLM) được tách thành đoạn riêng để hiện thành `⟨U+XXXX⟩` có màu. Chỉ giữ tab và xuống dòng (`\n`, `\r\n`).
// Khác `visibleCode`: không chừa ZWJ / ZWNJ trong chữ không phải ASCII, có đánh dấu `\r` đơn.

export type HiddenKind = 'bidi' | 'zeroWidth' | 'cr' | 'control' | 'other';
export type HiddenSegment = string | { mark: string; kind: HiddenKind };

const HIDDEN = /\r(?!\n)|(?![\t\n\r])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu;

const between = (cp: number, lo: number, hi: number) => cp >= lo && cp <= hi;

function kindOf(cp: number): HiddenKind {
  if (cp === 0x0d) return 'cr';
  if (between(cp, 0x202a, 0x202e) || between(cp, 0x2066, 0x2069) || cp === 0x200e || cp === 0x200f || cp === 0x061c) return 'bidi';
  if (between(cp, 0x200b, 0x200d) || cp === 0x2060 || cp === 0xfeff) return 'zeroWidth';
  if (cp < 0x20 || between(cp, 0x7f, 0x9f)) return 'control';
  return 'other';
}

const markOf = (cp: number) => `⟨U+${cp.toString(16).toUpperCase().padStart(4, '0')}⟩`;

/** Chữ thường và ký tự ẩn xen kẽ, theo đúng thứ tự trong `text`; ghép các đoạn chữ thường lại được đúng `text` trừ ký tự ẩn. */
export function hiddenSegments(text: string): HiddenSegment[] {
  const out: HiddenSegment[] = [];
  let at = 0;
  for (const m of text.matchAll(HIDDEN)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const cp = m[0].codePointAt(0) ?? 0;
    out.push({ mark: markOf(cp), kind: kindOf(cp) });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** Số ký tự ẩn / đảo chiều trong `text`. */
export function hiddenCount(text: string): number {
  return [...text.matchAll(HIDDEN)].length;
}

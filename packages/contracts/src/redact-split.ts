// Khoá có tiền tố rõ mà bị ngắt bởi khoảng trắng hay xuống dòng (chữ tự xuống dòng ở terminal, trong JSON thì là `\n`), cho bộ che secret
// (`redact.ts`). Từ tiền tố, đi qua từng mảnh chữ liền sau và chỉ nhận những mảnh trông như phần ngẫu nhiên của khoá.

import { collectKey } from './redact-split-body.ts';
import { type Kind, KINDS } from './redact-split-kinds.ts';

/** Một khoảng trắng, hay dấu xuống dòng viết thoát trong JSON. Giữa hai mảnh có tối đa `GAP_MAX` cái. */
const GAP = '(?:\\s|\\\\{1,4}[nrt])';
const GAP_MAX = 200;
const GAPS = `${GAP}{0,${GAP_MAX}}`;

/** Đầu một từ, để `through p_x` không thành tiền tố. Chữ Nhật, chữ Hàn viết liền nên khoá có thể đứng ngay sau. */
const IN_WORD = '[\\p{Script=Latin}\\p{N}\\p{M}]';
const WORD_HEAD = `(?<!${IN_WORD})`;
/** Mẫu của nhiều tiền tố, phần đầu giống nhau chỉ viết một lần để dò nhanh; loại đứng trước trong bảng được thử trước. */
function anyLead(leads: readonly (readonly string[])[], gaps = ''): string {
  const rest = new Map<string, string[][]>();
  for (const [c = '', ...more] of leads) rest.set(c, [...(rest.get(c) ?? []), more]);
  // Khoảng trắng đứng trước từng ký tự, không đứng sau tiền tố.
  const branches = [...rest].map(([c, more]) => (c === '' ? '' : `${gaps}${c}${anyLead(more, GAPS)}`));
  return branches.length === 1 ? (branches[0] ?? '') : `(?:${branches.join('|')})`;
}
const LEAD = new RegExp(anyLead(KINDS.map((k) => k.lead)), 'g');
/** Tiền tố đang viết dở ở cuối chữ. */
const LEAD_PARTIAL = new RegExp(`${WORD_HEAD}(?:${KINDS.map((k) => k.lead.reduceRight((rest, c) => `${c}${GAPS}${rest === '' ? '' : `(?:${rest})?`}`, '')).join('|')})\\\\{0,4}$`, 'u');
const LEAD_PARTIAL_MAX = 2_400;

const ANY_GAPS = new RegExp(`${GAP}+`, 'g');
const ANY_GAP = new RegExp(GAP);
const GAPS_HERE = new RegExp(GAPS, 'y');
/** Sau đây còn có thể là khoảng trắng: chữ dừng giữa chừng dấu `\n` viết thoát. */
const GAP_PARTIAL = /^\\{1,4}$/;

const isAscii = (c: string): boolean => c <= '\x7f';
const ENDS_IN_WORD = new RegExp(`${IN_WORD}$`, 'u');
/** Ký tự ngay trước `at` thuộc một từ. Chữ ASCII là phần lớn nên hỏi bằng mẫu rẻ hơn. */
function afterWord(s: string, at: number): boolean {
  const c = s[at - 1] ?? '';
  return isAscii(c) ? /^[A-Za-z0-9]/.test(c) : ENDS_IN_WORD.test(s.slice(Math.max(0, at - 2), at));
}
/** Từ `at` là chữ của một từ hay một tên. */
function beforeWord(s: string, at: number): boolean {
  const c = s[at] ?? '';
  return isAscii(c) ? /^\w/.test(c) : /^[\p{L}\p{N}]/u.test(s.slice(at, at + 2));
}

interface Lead {
  at: number;
  end: number;
  kind: Kind;
  /** Có chỗ ngắt bên trong. */
  split: boolean;
  /** Đứng ở đầu một từ. */
  head: boolean;
  /** Có thể là đầu một khoá: đứng ở đầu từ, hay dính liền với khoá khác. */
  live: boolean;
}

/** Loại của từng cách viết liền của tiền tố, nhớ lại sau lần hỏi đầu: chỉ có vài chục cách. */
const PLAIN_LEADS = new Map<string, Kind>();
const WHOLE_LEAD = KINDS.map((k) => ({ k, re: new RegExp(`^${k.lead.join('')}$`) }));
function plainLead(text: string): Kind | undefined {
  const known = PLAIN_LEADS.get(text) ?? WHOLE_LEAD.find(({ re }) => re.test(text))?.k;
  if (known) PLAIN_LEADS.set(text, known);
  return known;
}

/** Mọi tiền tố trong `s`, theo thứ tự; cả tiền tố nằm giữa từ. */
function findLeads(s: string): Lead[] {
  const out: Lead[] = [];
  LEAD.lastIndex = 0;
  for (let m = LEAD.exec(s); m; m = LEAD.exec(s)) {
    const [text, at] = [m[0], m.index];
    const plain = PLAIN_LEADS.get(text);
    const kind = plain ?? plainLead(text.replace(ANY_GAPS, ''));
    const head = !afterWord(s, at);
    if (kind) out.push({ at, end: at + text.length, kind, split: !plain && ANY_GAP.test(text), head, live: head });
    LEAD.lastIndex = at + 1;
  }
  return out;
}

/** Cuối đoạn chữ liền gồm toàn ký tự của loại `k`. Các chỗ hỏi đi dần về sau, nên nhớ đoạn vừa đọc để không đọc lại. */
function bodyRuns(s: string): (k: Kind, from: number) => number {
  const runs = new Map<string, { re: RegExp; from: number; to: number }>();
  return ({ body }, from) => {
    let run = runs.get(body);
    if (!run) runs.set(body, (run = { re: new RegExp(`[${body}]*`, 'y'), from: 0, to: 0 }));
    if (from < run.from || from >= run.to) {
      run.re.lastIndex = from;
      run.re.test(s);
      [run.from, run.to] = [from, Math.max(from, run.re.lastIndex)];
    }
    return run.to;
  };
}

interface Walk {
  start: number;
  /** Cuối khoá; null = không phải khoá bị ngắt. */
  end: number | null;
  /** Chữ từ sau đây không ảnh hưởng tới kết quả. `open`: hết chữ mà chưa biết, chữ viết tiếp có thể đổi kết quả. */
  reach: number;
  open: boolean;
}

/** Ký tự cuối của tiền tố cũng là ký tự của phần sau tiền tố: tiền tố nằm giữa chữ có thể chỉ là tình cờ. */
const HOLDS_LEADS: ReadonlySet<Kind> = new Set(KINDS.filter((k) => /_-$/.test(k.body)));
/**
 * Khoá nhiều phần rất dài nên được đi xa: gặp chừng này đầu khoá cùng loại ở giữa chữ thì thôi. Khoá thật gần như không có cái nào, và nhờ vậy mỗi
 * mảnh chữ chỉ được đọc vài lần dù chữ có bao nhiêu tiền tố.
 */
const SAME_LEADS_MAX = 4;

/** Đi từ sau tiền tố `leads[i]`, từng mảnh một, tới khi đủ dài hay gặp thứ không thuộc khoá. Đánh dấu các tiền tố dính liền với khoá này. */
function walk(s: string, leads: readonly Lead[], i: number, runEnd: ReturnType<typeof bodyRuns>): Walk {
  const { at: start, end: leadEnd, kind: k, split } = leads[i] as Lead;
  const w: Walk = { start, end: null, reach: start, open: false };
  let key: ReturnType<typeof collectKey> | undefined; // phần lớn tiền tố dừng ở ngay mảnh đầu, chưa cần gom gì
  let [next, same] = [i + 1, 0];
  for (let at = leadEnd, more = true; more; ) {
    GAPS_HERE.lastIndex = at;
    GAPS_HERE.test(s);
    const from = Math.max(at, GAPS_HERE.lastIndex);
    w.open = from === s.length || (s.length - from <= 4 && GAP_PARTIAL.test(s.slice(from)));
    // Mảnh dài hơn cả khoá thì không đọc hết: chữ liền sau sẽ cho biết nó không phải một mảnh.
    const end = Math.min(runEnd(k, from), from + k.full + 1);
    if (end === from) break;
    while ((leads[next]?.at ?? from) < from) next += 1;
    const here = leads[next];
    if (at !== leadEnd && !key?.atDot() && here?.at === from) {
      w.reach = here.end; // tới lượt khoá khác
      break;
    }
    const left = k.exact ? (key?.left() ?? k.full) : null;
    let cut: Lead | undefined;
    for (let l = here; l && l.at < end && same <= SAME_LEADS_MAX; l = leads[(next += 1)]) {
      // `eyJ` và `AKIA` chỉ gồm chữ nên dễ tình cờ nằm trong phần ngẫu nhiên: chỉ tính khi đứng đúng chỗ khoá đang đọc kết thúc.
      const glued = l.at - from === left || !/[a-z]/i.test(s[l.end - 1] ?? '');
      l.live ||= glued;
      if (glued && !HOLDS_LEADS.has(k)) cut ??= l;
      if (k.parts && l.kind === k && l.head && s[l.at - 1] !== '.' && (same += 1) > SAME_LEADS_MAX) cut = l;
    }
    const to = cut?.at ?? end;
    w.open = to === s.length;
    if (cut) w.reach = cut.end;
    // Chưa qua chỗ ngắt nào và sau mảnh này cũng không có: khoá liền một mạch, hay chữ thường.
    if (at === leadEnd && from === at && !split && (cut || !/[\s\\]/.test(s[to] ?? ''))) break;
    // Mảnh là đầu của một từ có dấu hay một tên (`ngu` + `ồn`, `foo_bar`).
    if (at !== leadEnd && !cut && beforeWord(s, to)) break;
    key ??= collectKey(k, s.slice(start, leadEnd).split(ANY_GAPS));
    const { real, done } = key.add(s.slice(from, to), from > at);
    if (real) w.end = to;
    more = !cut && !done;
    at = to;
  }
  w.reach = Math.max(w.reach, w.end ?? 0);
  return w;
}

/** Mọi chỗ có thể là khoá bị ngắt mà `wanted` cần, theo thứ tự. */
function walks(s: string, wanted: (w: Walk) => boolean): Walk[] {
  const leads = findLeads(s);
  const runEnd = bodyRuns(s);
  const out: Walk[] = [];
  for (let i = 0; i < leads.length; i += 1) {
    if (!leads[i]?.live) continue;
    const w = walk(s, leads, i, runEnd);
    if (wanted(w)) out.push(w);
  }
  return out;
}

/** Các khoá bị ngắt trong `s`, kể cả khoảng trắng nằm giữa. Khoá liền một mạch do mẫu của `redact.ts` lo. */
export function splitKeys(s: string): [start: number, end: number][] {
  return walks(s, (w) => w.end !== null).map((w) => [w.start, w.end ?? w.start]);
}

/**
 * Chữ đang viết dở: trả hàm lùi `cut` ra khỏi mọi khoá mà chữ trước `cut` chưa đủ để biết có bị ngắt hay không. `snap` đưa một vị trí về ranh giới
 * chữ gần nhất phía trước.
 */
export function splitSafeCut(raw: string, snap: (at: number) => number): (cut: number) => number {
  const tail = Math.max(0, raw.length - LEAD_PARTIAL_MAX);
  const partial = LEAD_PARTIAL.exec(raw.slice(tail));
  // Từ khoá cuối lùi lên: `safe` chỉ giảm nên khoá đã qua không cần xem lại.
  const found = walks(raw, (w) => w.open || w.reach > w.start).reverse();
  return (cut) => {
    let safe = partial && tail + partial.index < cut ? snap(tail + partial.index) : cut;
    for (const w of found) if (w.start < safe && (w.open || w.reach > safe)) safe = snap(w.start);
    return safe;
  };
}

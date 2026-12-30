// Đọc khối thẻ nháp trong câu trả lời của agent (F17 R43, AC-17-54). Khối sai khuôn thì hỏng cả khối và nói rõ sai ở đâu, không trả về nửa
// danh sách. Chữ quá dài hay workflow không có thật là lỗi của từng thẻ, người dùng sửa được: xem `draft-check.ts`.
import { z } from 'zod';
import { DRAFT_FENCE, DRAFT_LIMITS, type DraftCard, DraftCardSchema } from './draft.ts';

const note = z.string().trim().min(1);
/** Như `DraftCardSchema` nhưng không chặn độ dài và nội dung, để thẻ quá dài vẫn hiện ra cho người dùng sửa. */
const ReadCardSchema = DraftCardSchema.extend({ title: z.string(), request: z.string(), criteria: z.array(z.string()), workflow: z.string(), sizeReason: note, from: note });

/**
 * `unclosed`: khối chưa có dấu đóng, câu trả lời bị dừng giữa chừng. `several`: một câu trả lời có hơn một khối. `card`: thẻ thứ `card` (từ 1)
 * sai ở `field`; `field` rỗng = cả thẻ không đúng dạng.
 */
export type DraftBlockProblem =
  | { reason: 'unclosed' | 'several' | 'not_json' | 'not_list' | 'empty' }
  | { reason: 'too_many'; count: number }
  | { reason: 'card'; card: number; field: string };
export type DraftBlockRead = { state: 'none' } | { state: 'broken'; problems: DraftBlockProblem[] } | { state: 'ready'; cards: DraftCard[] };

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;

interface Block { body: string; closed: boolean }

/** Khối nằm trong một khối mã khác (agent đưa ví dụ) không được tính, nên phải theo dõi mọi khối mã, không chỉ tìm tên. */
function draftBlocks(text: string): Block[] {
  const found: Block[] = [];
  let open: { fence: string; lines: string[] | null } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = FENCE.exec(line);
    if (open === null) {
      if (m) open = { fence: m[1] ?? '', lines: m[2] === DRAFT_FENCE ? [] : null };
    } else if (m && m[2] === '' && m[1]?.startsWith(open.fence)) {
      if (open.lines) found.push({ body: open.lines.join('\n'), closed: true });
      open = null;
    } else open.lines?.push(line);
  }
  if (open?.lines) found.push({ body: open.lines.join('\n'), closed: false });
  return found;
}

const broken = (...problems: DraftBlockProblem[]): DraftBlockRead => ({ state: 'broken', problems });

function parseJson(body: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(body) as unknown };
  } catch {
    return null;
  }
}

/** Các trường sai của một thẻ; `after` chỉ được trỏ tới thẻ đứng trước. */
function readCard(raw: unknown, number: number): { card: DraftCard } | { fields: string[] } {
  const r = ReadCardSchema.safeParse(raw);
  if (r.success) return r.data.after.every((n) => n < number) ? { card: r.data } : { fields: ['after'] };
  const fields = r.error.issues.flatMap((i) => (i.code === 'unrecognized_keys' ? i.keys : [String(i.path[0] ?? '')]));
  return { fields: [...new Set(fields)] };
}

/** Chỉ gọi với câu trả lời của agent ở lượt "Soạn thẻ" (R43), không gọi với tin của người dùng (AC-04-17). */
export function readDraftBlock(reply: string): DraftBlockRead {
  const [block, ...rest] = draftBlocks(reply);
  if (!block) return { state: 'none' };
  if (rest.length > 0) return broken({ reason: 'several' });
  if (!block.closed) return broken({ reason: 'unclosed' });
  const json = parseJson(block.body);
  if (!json) return broken({ reason: 'not_json' });
  const list = z.strictObject({ cards: z.array(z.unknown()) }).safeParse(json.value);
  if (!list.success) return broken({ reason: 'not_list' });
  const { cards: raw } = list.data;
  if (raw.length === 0) return broken({ reason: 'empty' });
  if (raw.length > DRAFT_LIMITS.chat) return broken({ reason: 'too_many', count: raw.length });
  const cards: DraftCard[] = [];
  const problems: DraftBlockProblem[] = [];
  raw.forEach((c, i) => {
    const r = readCard(c, i + 1);
    if ('card' in r) cards.push(r.card);
    else problems.push(...r.fields.map((field) => ({ reason: 'card' as const, card: i + 1, field })));
  });
  return problems.length > 0 ? broken(...problems) : { state: 'ready', cards };
}

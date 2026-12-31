// Giá trị của project không vừa khuôn API thì bỏ riêng giá trị đó, lúc ghi và lúc đọc: một project hỏng không làm mất cả danh sách (F12 R22).
import { type Project, ProjectSchema } from '@aidev/contracts';

const { remote, baseBranch, identity, lastFetchAt, name, createdAt } = ProjectSchema.shape;
const NAME_MAX = 200;

/** Khoá của `meta` có mặt trong `Project`. `settings` đã được đọc từng khoá theo khuôn của nó. */
export function fitMeta<T extends Partial<Pick<Project, 'remote' | 'baseBranch' | 'identity' | 'lastFetchAt'> & { suggestedBase: string | null }>>(meta: T): T {
  const keep = { remote, baseBranch, identity, lastFetchAt, suggestedBase: baseBranch };
  const bad = Object.entries(keep).filter(([k, schema]) => k in meta && !schema.safeParse(meta[k as keyof typeof keep]).success);
  return bad.length === 0 ? meta : { ...meta, ...Object.fromEntries(bad.map(([k]) => [k, null])) };
}

/** Tên hiển thị quá dài thì cắt; không dùng được thì lấy `id`. */
export const fitName = (value: string, id: string): string => [value, String(value).slice(0, NAME_MAX)].find((v) => name.safeParse(v).success) ?? id;

export const fitTime = (value: number): number => (createdAt.safeParse(value).success ? value : 0);

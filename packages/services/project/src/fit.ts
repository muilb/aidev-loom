// Giá trị của project không vừa khuôn API thì chỉ sửa ở bản trả ra màn hình: một project hỏng không làm mất cả danh sách (F12 R22). Dữ liệu đã
// lưu và phần còn lại của app vẫn dùng giá trị gốc.
import { type Project, ProjectSchema } from '@aidev/contracts';

const { remote, baseBranch, identity, lastFetchAt, name, createdAt } = ProjectSchema.shape;

const cut = (v: unknown, max: number): unknown => (typeof v === 'string' ? v.slice(0, max) : v);
const orNull = <T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, v: unknown): T | null => {
  const r = schema.safeParse(v);
  return r.success ? r.data : null;
};

/**
 * Địa chỉ remote và tên quá dài thì cắt chứ không bỏ: bỏ thì màn hình báo sai là repo không có remote, hay thiếu danh tính. Tên branch thì bỏ,
 * vì cắt ra tên của một branch khác. `settings` đã được đọc từng khoá theo khuôn của nó.
 */
export const fitProject = ({ suggestedBase, ...p }: Project): Project => ({
  ...p,
  name: orNull(name, cut(p.name, 200)) ?? p.id,
  createdAt: orNull(createdAt, p.createdAt) ?? 0,
  remote: orNull(remote, cut(p.remote, 2048)),
  baseBranch: orNull(baseBranch, p.baseBranch),
  lastFetchAt: orNull(lastFetchAt, p.lastFetchAt),
  identity: orNull(identity, p.identity && { ...p.identity, name: cut(p.identity.name, 200) }),
  ...(orNull(baseBranch, suggestedBase) === null ? {} : { suggestedBase }),
});

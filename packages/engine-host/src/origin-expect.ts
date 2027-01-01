// Địa chỉ `origin` mà app đã ghi nhận, để adapter git kiểm ngay trước khi đẩy (F10 R5). Session: như lúc tạo session đầu chuỗi (T-10-52), hoặc mọi
// địa chỉ là địa chỉ project đã ghi nhận. PR bài học và xoá branch trên remote: địa chỉ project đã ghi nhận (F15 R39, F10 R9). Chữ báo người dùng
// cách đi tiếp ở cùng một chỗ; màn hình hiện chữ riêng theo mã `remote_changed` (tiếng Việt, tiếng Nhật).
import { type OriginRecord, originHash, originIsRepo, originMatches } from '@aidev/adapter-git';
import type { Db, ExpectedOrigin } from '@aidev/contracts';
import { createProjectStore } from '@aidev/service-project';
import { ownPin, startPin } from './pr-clean-copy.ts';

const SESSION_FIX = 'Nếu bạn tự đổi origin, hãy tạo session mới từ branch base để app ghi nhận địa chỉ mới; nếu không, trả origin về địa chỉ cũ rồi chạy tiếp.';
const LESSON_FIX = 'Nếu bạn tự đổi origin hay repo đã chuyển địa chỉ, hãy xác nhận địa chỉ mới ở trang project rồi bấm "Tạo PR" lại; nếu không, trả origin về địa chỉ cũ.';
const CLEANUP_FIX = 'Nếu bạn tự đổi origin hay repo đã chuyển địa chỉ, hãy xác nhận địa chỉ mới ở trang project rồi xoá lại; nếu không, trả origin về địa chỉ cũ.';

type At = Parameters<ExpectedOrigin['matches']>[0];
/** Phần project cần để so: địa chỉ chính lúc thêm project, và nơi lấy về, nơi đẩy lên đã ghi nhận. */
export interface ProjectOrigin { remote: string | null; origin: OriginRecord | null }

/**
 * Mọi địa chỉ lúc này là địa chỉ project đã ghi nhận. Project thêm trước khi app ghi nhận nơi lấy về, nơi đẩy lên: mọi địa chỉ là repo `remote`.
 * Null = project chưa có remote nào, không có gì để so.
 */
export function projectOriginCheck({ remote, origin }: ProjectOrigin): ((at: At) => boolean) | null {
  if (origin !== null) return (at) => originMatches(at, origin);
  return remote === null ? null : (at) => originIsRepo(at, remote);
}

const sessionProject = (db: Db, sessionId: string): ProjectOrigin | null => {
  const projectId = db.prepare('SELECT project_id AS id FROM sessions WHERE id = ?').get<{ id: string | null }>(sessionId)?.id;
  return (projectId ? createProjectStore(db).getActive(projectId)?.meta : undefined) ?? null;
};

/**
 * Đổi cách viết địa chỉ của cùng repo (https hay ssh, thêm `/`) vẫn đẩy được, như AC-10-71; có địa chỉ lạ thì không. Không lần được tới session đầu
 * chuỗi (base là branch `aidev/…` máy này không biết) thì dùng bản băm của chính session. Vắng = session tạo trước khi app ghi nhận địa chỉ `origin`.
 */
export function sessionOriginExpect(db: Db, sessionId: string): ExpectedOrigin | undefined {
  const pin = startPin(db, sessionId) ?? ownPin(db, sessionId);
  if (pin?.originHash === undefined) return undefined;
  const { baseSha, originHash: kept } = pin;
  const project = sessionProject(db, sessionId);
  const ofProject = project ? projectOriginCheck(project) : null;
  return { matches: (at) => originHash(baseSha, { fetch: [...at.fetch], push: [...at.push] }) === kept || ofProject?.(at) === true, fix: SESSION_FIX };
}

const projectExpect = (p: ProjectOrigin, fix: string): ExpectedOrigin | undefined => {
  const check = projectOriginCheck(p);
  return check === null ? undefined : { matches: check, fix };
};

/** PR bài học (F15 R39). Project chưa ghi nhận remote nào → không có gì để so. */
export const lessonOriginExpect = (p: ProjectOrigin): ExpectedOrigin | undefined => projectExpect(p, LESSON_FIX);

/** Xoá branch trên remote (F10 R9). */
export const cleanupOriginExpect = (p: ProjectOrigin): ExpectedOrigin | undefined => projectExpect(p, CLEANUP_FIX);

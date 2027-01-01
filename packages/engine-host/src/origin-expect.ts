// Địa chỉ `origin` mà app đã ghi nhận, để adapter git kiểm ngay trước khi đẩy (F10 R5). Session: như lúc tạo session đầu chuỗi (T-10-52), hoặc mọi
// địa chỉ vẫn là repo lúc thêm project. PR bài học: repo lúc thêm project (F15 R39). Chữ báo người dùng cách đi tiếp ở cùng một chỗ.
import { originHash, originIsRepo } from '@aidev/adapter-git';
import type { Db, ExpectedOrigin } from '@aidev/contracts';
import { createProjectStore } from '@aidev/service-project';
import { startPin } from './pr-clean-copy.ts';

const SESSION_FIX = 'Nếu bạn tự đổi origin, hãy tạo session mới để app ghi nhận địa chỉ mới; nếu không, trả origin về địa chỉ cũ rồi chạy tiếp.';
const LESSON_FIX = 'Nếu không phải bạn đổi, trả origin về địa chỉ cũ rồi bấm "Tạo PR" lại. Project vẫn giữ địa chỉ lúc thêm project, nên repo đã chuyển sang địa chỉ mới thì chưa tạo được PR bài học từ project này.';

const projectRemote = (db: Db, sessionId: string): string | null => {
  const projectId = db.prepare('SELECT project_id AS id FROM sessions WHERE id = ?').get<{ id: string | null }>(sessionId)?.id;
  return projectId ? (createProjectStore(db).getActive(projectId)?.meta.remote ?? null) : null;
};

/**
 * Đổi cách viết địa chỉ của cùng repo (https hay ssh, thêm `/`) vẫn đẩy được, như AC-10-71; có địa chỉ của repo khác thì không. Vắng = session tạo
 * trước khi app ghi nhận địa chỉ `origin`, hay không lần được tới session đầu chuỗi: không có gì để so.
 */
export function sessionOriginExpect(db: Db, sessionId: string): ExpectedOrigin | undefined {
  const pin = startPin(db, sessionId);
  if (pin?.originHash === undefined) return undefined;
  const { baseSha, originHash: kept } = pin;
  const remote = projectRemote(db, sessionId);
  return { matches: (at) => originHash(baseSha, { fetch: [...at.fetch], push: [...at.push] }) === kept || originIsRepo(at, remote), fix: SESSION_FIX };
}

/** Project chưa ghi nhận remote nào → không có gì để so. */
export const lessonOriginExpect = (remote: string | null): ExpectedOrigin | undefined =>
  remote === null ? undefined : { matches: (at) => originIsRepo(at, remote), fix: LESSON_FIX };

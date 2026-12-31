// Dữ liệu trạm trả cho app: danh sách project, ảnh chụp cả bảng, chi tiết một thẻ (plan F17 §5.1).
import type { Db } from '@aidev/adapter-store';
import { STATION_LIMITS, type BoardSnapshot, type StationChange, type StationProject } from '@aidev/contracts';
import { listDevices } from '../access/members.ts';
import { type ChangedItem, lastSeq } from '../store/changes.ts';
import { readBoardCard, readBoardCards } from '../store/claims.ts';
import { readEpoch } from '../store/index.ts';
import { readSprint, readSprints } from '../store/sprints.ts';

const SELECT_PROJECT = 'SELECT id, key, name, repo_url AS repoUrl FROM projects';

export const readProjects = (db: Db): StationProject[] => db.prepare(`${SELECT_PROJECT} ORDER BY key LIMIT ?`).all<StationProject>(STATION_LIMITS.projects);

export const projectExists = (db: Db, id: string): boolean => db.prepare('SELECT 1 FROM projects WHERE id = ?').get(id) !== undefined;

/** Mọi thành viên, kể cả người không còn máy nào: thẻ và lịch sử cũ vẫn cần tên. Máy đã thu hồi thì không kèm. */
export function readMembers(db: Db): BoardSnapshot['members'] {
  const devices = listDevices(db).filter((d) => d.revokedAt === null);
  return db.prepare('SELECT id, name FROM members ORDER BY name').all<{ id: string; name: string }>()
    .map((m) => ({ ...m, devices: devices.filter((d) => d.memberId === m.id).map(({ id, name }) => ({ id, name })) }));
}

/** Đọc trong một transaction, để `seq` khớp đúng với dữ liệu kèm theo dù dòng lệnh đang ghi cùng lúc. */
export function readSnapshot(db: Db, projectId: string, now: number): BoardSnapshot | undefined {
  return db.tx(() => {
    const project = db.prepare(`${SELECT_PROJECT} WHERE id = ?`).get<StationProject>(projectId);
    if (!project) return undefined;
    return {
      epoch: readEpoch(db), seq: lastSeq(db, projectId), project, members: readMembers(db), sprints: readSprints(db, projectId),
      cards: readBoardCards(db, projectId, now),
    };
  });
}

/** Một thay đổi để đẩy xuống app, mang bản hiện tại của thứ đã đổi. */
export function toStationChange(db: Db, { seq, kind, cardId, sprintId }: ChangedItem, now: number): StationChange | undefined {
  if (kind === 'members') return { seq, change: { type: 'members', members: readMembers(db) } };
  if (kind === 'comment') return cardId === null ? undefined : { seq, change: { type: 'comment', cardId } };
  if (kind === 'sprint') {
    const sprint = readSprint(db, sprintId ?? '');
    return sprint && { seq, change: { type: 'sprint', sprint } };
  }
  const card = readBoardCard(db, cardId ?? '', now);
  return card && { seq, change: { type: 'card', ...card } };
}

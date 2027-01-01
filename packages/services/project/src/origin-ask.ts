// `originToConfirm` của `Project` (F10 R5): địa chỉ đã ghi nhận và địa chỉ lúc này, để người dùng xác nhận.
import type { Project } from '@aidev/contracts';
import type { OriginRecord } from './repo-port.ts';

const fit = ({ fetch, push }: OriginRecord) => ({ fetch: fetch.slice(0, 8).map((u) => u.slice(0, 2048)), push: push.slice(0, 8).map((u) => u.slice(0, 2048)) });

/** Phần `originToConfirm` của `Project`; `kept` của project chưa có mốc là địa chỉ chính lúc thêm. */
export function originAsk({ origin, remote, originToConfirm: now }: { origin: OriginRecord | null; remote: string | null; originToConfirm: OriginRecord | null }): Pick<Project, 'originToConfirm'> {
  const kept = origin ?? (remote === null ? null : { fetch: [remote], push: [remote] });
  return now === null || kept === null ? {} : { originToConfirm: { kept: fit(kept), now: fit(now) } };
}

// Đưa commit đã kiểm tới PR (F10 R6, R8b): mở PR từ branch riêng của session, hoặc đẩy tiếp vào PR đang review khi session có
// `workspace_pin_json.continues`. Mọi điều kiện (INV-06, INV-08) đã kiểm ở `git-gateway.ts` trước khi vào đây.
import {
  PR_CONTENT_LIMITS, PrConfigSchema, PrContentSchema, PrCreatedPayloadSchema, PrUpdatedPayloadSchema, redactSecrets,
  type BaseStatus, type GitPrOutput, type PrContent, type PrContinues, type WorkspaceInfo,
} from '@aidev/contracts';
import type { Emit } from '../events/index.ts';
import type { KernelServices } from '../services.ts';
import type { SessionRow } from '../session/repo.ts';
import type { PinnedWorktree, PrMade, SessionGitPort } from './git-port.ts';
import { prBody, readProvenance } from './git-provenance.ts';
import { lastBlockHash, prBlock, withBlock, type PrBlock } from './pr-block.ts';
import type { Snapshot } from './snapshot.ts';

export interface PrDeliveryDeps {
  services: KernelServices;
  git: SessionGitPort;
  row: SessionRow;
  snap: Snapshot;
  ws: WorkspaceInfo;
  signal: AbortSignal;
}

interface Target { user: string; checkedSha: string; continues?: PrContinues | undefined; base: BaseStatus | null }
/** Kết quả đẩy: phần output riêng của từng cách, branch đã đẩy tới (`null` = không có remote), event của cách đó. */
interface Delivered {
  output: Omit<GitPrOutput, 'pushedSha' | 'baseStatus'>;
  pushedTo: string | null;
  announce(emit: Emit): void;
}

/** Nội dung để người dùng dán vào trang của host (R6d). Quá trần thì bỏ: branch đã đẩy xong, output không được làm hỏng bước. */
const pasteable = (content: PrContent): Partial<PrContent> => PrContentSchema.safeParse(content).data ?? {};

/** Phần cuối stderr của lệnh tạo PR: che như nội dung PR (INV-12) rồi mới cắt, vì che có thể làm chữ dài ra. */
function shownStderr(text: string): string {
  const bytes = Buffer.from(redactSecrets(text));
  let at = Math.max(0, bytes.length - PR_CONTENT_LIMITS.stderrTail);
  while (((bytes[at] ?? 0) & 0xc0) === 0x80) at += 1;
  return bytes.subarray(at).toString();
}

export function createPrDelivery(d: PrDeliveryDeps) {
  const { services, ws, row } = d;
  /** Che secret ở đây (INV-12), nên mọi cách đưa lên PR và bản để sao chép dùng cùng một nội dung (R6). */
  const blockFor = ({ checkedSha, base }: Target): PrBlock =>
    prBlock(redactSecrets(prBody(readProvenance(services.db, { sessionId: row.id, snap: d.snap, checkedSha, aidevVersion: d.git.appVersion }), base)));
  /** Commit đã đẩy xong nên lỗi ở đây không làm hỏng bước (R8b). */
  const updateBlock = async (at: PinnedWorktree, prUrl: string, next: PrBlock): Promise<boolean> => {
    try {
      const body = await d.git.readPrBody({ ...at, prUrl });
      const updated = withBlock(body, next, lastBlockHash(services.db, prUrl));
      if (updated !== body) await d.git.writePrBody({ ...at, prUrl, body: updated });
      return true;
    } catch {
      return false;
    }
  };
  /** R8b: đẩy tiếp vào PR đang review, không tạo PR. */
  const pushInto = async (at: PinnedWorktree, continues: PrContinues, target: Target): Promise<Delivered> => {
    const { user, checkedSha } = target;
    const { prUrl: url, branch } = continues;
    await d.git.pushContinued({ ...at, continues, user, checkedSha, lfs: ws.lfs, signal: d.signal });
    const block = blockFor(target);
    const bodyUpdated = await updateBlock(at, url, block);
    return {
      output: { kind: 'pr', url, continued: true, bodyUpdated, ...(bodyUpdated ? { bodyBlockHash: block.hash } : {}) }, pushedTo: branch,
      announce: (emit) => emit({ type: 'pr_updated', actor: 'system', sessionId: row.id, payload: PrUpdatedPayloadSchema.parse({ url, branch, sha: checkedSha, bodyUpdated }) }),
    };
  };
  /** R5, R6: đẩy lên branch riêng của session rồi tạo PR; không có remote → `local`. */
  const openPr = async (at: PinnedWorktree, target: Target): Promise<Delivered> => {
    const { user, checkedSha } = target;
    const { branch, baseBranch } = ws;
    const block = blockFor(target);
    const pushed = await d.git.push({ ...at, branch, user, checkedSha, lfs: ws.lfs, signal: d.signal });
    const content = { title: redactSecrets(row.title), body: block.text };
    const pr = PrConfigSchema.optional().parse(d.snap.slots.pr);
    const session = { id: row.id, snapshotHash: d.snap.hash };
    const result: PrMade = pushed ? await d.git.createPr({ ...at, session, branch, user, baseBranch, ...content, pr, signal: d.signal }) : { kind: 'local' };
    const { commandStderrTail: stderr, ...made } = result;
    return {
      output: { ...made, ...(stderr === undefined ? {} : { commandStderrTail: shownStderr(stderr) }), ...(made.kind === 'pr' ? { bodyBlockHash: block.hash } : made.kind === 'compare' ? pasteable(content) : {}) },
      pushedTo: pushed ? branch : null,
      // Event không mang tiêu đề, nội dung PR hay chữ lệnh in ra (F13 R1).
      announce: (emit) => emit({ type: 'pr_created', actor: 'system', sessionId: row.id, payload: PrCreatedPayloadSchema.parse({ ...made, branch, baseBranch }) }),
    };
  };

  return (at: PinnedWorktree, target: Target): Promise<Delivered> => (target.continues ? pushInto(at, target.continues, target) : openPr(at, target));
}

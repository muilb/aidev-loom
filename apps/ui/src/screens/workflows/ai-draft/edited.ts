// Bản AI sửa của một workflow đã lưu (F05 R12, AC-05-34; T-05-60), thành bản nháp sửa từ bản đang lưu. Hàm thuần.
import { eolOf, toLf, withEol } from '../../../components/editor/text.ts';
import { basedOn } from '../editor/disk/useDiskChange.ts';
import type { MyDraft } from '../editor/my-drafts.ts';
import { fileKey, type WorkflowText } from '../editor/yaml-text.ts';

/** Kiểu xuống dòng và phần trống ở cuối là của file đang lưu: AI không giữ được, mà đó không phải là chỗ sửa. */
function likeSaved(text: string, saved: string): string {
  const tail = /\s*$/.exec(toLf(saved))?.[0] ?? '';
  return withEol(toLf(text).trimEnd() + tail, eolOf(saved));
}

/** File prompt mà YAML mới còn trỏ tới nhưng AI không gửi lại thì giữ nguyên của bản đang lưu. */
export function editOf({ yaml, prompts }: WorkflowText, saved: MyDraft): MyDraft {
  const old = new Map(saved.prompts.map((p) => [fileKey(p.path), p]));
  const files = prompts.map((p) => {
    const was = old.get(fileKey(p.path));
    return was ? { path: was.path, text: likeSaved(p.text, was.text) } : p;
  });
  return basedOn({ yaml: likeSaved(yaml, saved.yaml), prompts: files, hash: null, base: 'unconfirmed' }, saved);
}

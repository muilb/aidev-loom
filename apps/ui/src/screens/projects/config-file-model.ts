// Sáu file cấu hình của nhóm trên các tab của project (02 §3.9; F12 R2; T-05-67), thuần: tên file đang dùng, file trùng tên bị bỏ, file chưa commit.
import { type ConfigFile, type ConfigFileUse, configFileInUse, configFileOf, type ProjectConfigOutput, ymlTwin } from '@aidev/contracts';

export type ConfigFiles = Pick<ProjectConfigOutput, 'files' | 'configFiles' | 'problems'>;

export interface ConfigFileView {
  /** File để ghi lên màn: bản ở commit cấu hình, rồi file chưa commit, rồi bản nhóm; chưa có file nào → đuôi `.yaml`. */
  path: string;
  /** Có ở commit cấu hình hay thư mục repo (không tính bản nhóm). */
  present: boolean;
  /** Có thay đổi chưa commit (AC-12-13). */
  uncommitted: string[];
  /** Bản nào có cả hai đuôi: `path` đang dùng, `ignored` bị bỏ. Hai bản như nhau thì nói một lần. */
  doubled: (Required<ConfigFileUse> & { team: boolean })[];
}

/** File cấu hình đang dùng ở bản nhóm hay ở commit cấu hình; engine không cho biết thì undefined. */
export const configFileAt = (config: Pick<ConfigFiles, 'configFiles'>, file: ConfigFile, source: 'team' | 'local'): string | undefined =>
  config.configFiles?.find((f) => f.source === source && configFileOf(f.path) === file)?.path;

/**
 * Lỗi của chính file đó, mỗi bản một lần: nội dung sai, hoặc cần app mới hơn. Không kể `team_ref_missing`: mất branch base trên
 * origin không phải lỗi của file, và tab Ràng buộc nhóm đã nói riêng.
 */
export function configFileProblems(config: Pick<ConfigFiles, 'problems'> | undefined, file: ConfigFile) {
  const own = (config?.problems ?? []).flatMap(({ source, file: path, reason }) => (reason === 'team_ref_missing' || configFileOf(path) !== file ? [] : [{ source, path, reason }]));
  return own.filter((p, i) => own.findIndex((o) => o.source === p.source && o.reason === p.reason) === i);
}

export function configFileView(config: ConfigFiles | undefined, file: ConfigFile): ConfigFileView {
  const uses = (config?.configFiles ?? []).filter((f) => configFileOf(f.path) === file);
  const listed = (config?.files ?? []).filter((f) => configFileOf(f.path) === file);
  const local = uses.find((f) => f.source === 'local');
  const own = local ?? configFileInUse(file, (path) => listed.some((f) => f.path === path));
  return {
    path: (own ?? uses[0])?.path ?? file,
    present: own !== null,
    uncommitted: [file, ymlTwin(file)].filter((path) => listed.some((f) => f.path === path && f.uncommitted)),
    doubled: uses.flatMap(({ path, ignored, source }) => (ignored === undefined || (source === 'team' && local?.ignored === ignored) ? [] : [{ path, ignored, team: source === 'team' }])),
  };
}

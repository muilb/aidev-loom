// Sáu file cấu hình của nhóm trong `.aidev/` và cách chọn đuôi (02 §3.9; T-05-67). Đường dẫn chỉ ghi ở đây: thêm file mới thì thêm vào đây, để
// mọi màn hình và engine cùng biết. Tên viết đuôi `.yaml`; repo đặt đuôi `.yml` cũng được đọc.
export const CONFIG_FILES = {
  project: '.aidev/project.yaml',
  checks: '.aidev/checks.yaml',
  guards: '.aidev/guards.yaml',
  policy: '.aidev/policy.yaml',
  roles: '.aidev/roles.yaml',
  memory: '.aidev/memory.yaml',
} as const;
export type ConfigFile = (typeof CONFIG_FILES)[keyof typeof CONFIG_FILES];

/** Cùng tên, đuôi `.yml`. */
export const ymlTwin = (file: ConfigFile): string => file.replace(/\.yaml$/, '.yml');

/** `path` là file cấu hình nào (đuôi nào cũng được); không phải file cấu hình → undefined. */
export const configFileOf = (path: string): ConfigFile | undefined => Object.values(CONFIG_FILES).find((f) => path === f || path === ymlTwin(f));

export interface ConfigFileUse {
  /** File đang dùng. */
  path: string;
  /** File `.yml` bị bỏ vì có file `.yaml` cùng tên. */
  ignored?: string;
}

/**
 * File nào đang dùng, ở một commit hay một thư mục: có `.yaml` thì dùng nó, không có mới dùng `.yml`; không có file nào → null. `has` chỉ hỏi
 * có mặt hay không: `.yaml` hỏng vẫn là file đang dùng, để lỗi của nó được báo.
 */
export function configFileInUse(file: ConfigFile, has: (path: string) => boolean): ConfigFileUse | null {
  const yml = ymlTwin(file);
  if (has(file)) return { path: file, ...(has(yml) ? { ignored: yml } : {}) };
  return has(yml) ? { path: yml } : null;
}

// Mọi thiết lập của một `checks.yaml`, cho cả bản ở commit và bản nháp (R14, R15).
import { checkDefs, type ChecksFile, type ChecksFileView } from '@aidev/contracts';

export const fileView = (file: ChecksFile): ChecksFileView => ({ checks: checkDefs(file), sharedCache: file.shared_cache ?? {}, cacheDirs: file.cache_dirs ?? [] });

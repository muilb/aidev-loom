// Runtime của kernel do engine-host gắn một lần lúc khởi động (`attachRuntime`, TRƯỚC vòng `register` vì
// `registerRecoverHandlers` chạy `recover()` ngay lúc đăng ký). Kernel chỉ biết interface (01 §3.1).
// Phần luồng B chưa nối (nối ở các đợt sau, mỗi đợt một PR `T-04-07: engine-host nối …`):
// - workflows: catalog built-in đọc `<resources>/workflows/*.yaml` (#36) → tạm rỗng: session báo không có workflow;
// - agents: `resolveAgent` theo cài đặt (F12 T-12-05) → tạm không resolve được vai trò nào;
// - settings: đọc bảng `settings` (F12) → tạm giá trị mặc định 02 §14.1, ngôn ngữ `vi`.
// Đã nối: provider (createProviders), project (RepoInspector), `gitIgnored` (adapter-git checkIgnored, chung `git`).
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { checkIgnored, createDefaultGit, type GitClient, RepoMutex } from '@aidev/adapter-git';
import { SCHEDULER_LIMITS } from '@aidev/contracts';
import {
  createProjectService, type KernelRuntime, type KernelServices, type ProviderRegistry, stepRegistry,
} from '@aidev/kernel';
import { BUILTIN_STEP_TYPES } from '@aidev/steps';

/** git dùng chung trong engine: một `GitClient` + một `RepoMutex` cho mọi repo (INV-19). */
export interface EngineGit {
  git: GitClient;
  mutex: RepoMutex;
}

/** Thư mục hook rỗng trong `<AIDEV_HOME>` (adapter-git: app thật không dùng TEMP). */
export const EMPTY_HOOKS_DIR = 'git-empty-hooks';

/** git thật của máy (Job Object, env allowlist, hook rỗng). Không có git trong PATH → `null` + `onError`. */
export function defaultEngineGit(aidevHome: string, onError: (err: unknown) => void): EngineGit | null {
  try {
    const mutex = new RepoMutex();
    const { git } = createDefaultGit({ mutex, emptyHooksDir: path.join(aidevHome, EMPTY_HOOKS_DIR) });
    return { git, mutex };
  } catch (err) {
    onError(err);
    return null;
  }
}

export interface EngineRuntimeOptions {
  services: KernelServices;
  home: string;
  providers: ProviderRegistry;
  /** git dùng chung; có → `gitIgnored` lọc `.gitignore` cho `project.files` (adapter-git `checkIgnored`). */
  git: EngineGit | null;
  onError: (err: unknown) => void;
}

export interface EngineRuntime extends KernelRuntime {
  /** Chạy các việc dọn đã đăng ký qua `onClose` (dừng lượt đang chạy); lỗi từng việc báo `onError`. */
  close(): void;
}

export function createEngineRuntime(o: EngineRuntimeOptions): EngineRuntime {
  const projects = createProjectService(o.services);
  const git = o.git;
  const closers: (() => void)[] = [];
  return {
    home: o.home,
    executorId: randomUUID(),
    workflows: { get: () => undefined },
    projects: {
      get(id) {
        const p = projects.get(id);
        return p ? { id: p.id, name: p.name, path: p.path, readAllow: [] } : undefined;
      },
    },
    agents: { resolve: () => Promise.resolve({ ok: false, skipped: [] }) },
    providers: o.providers,
    steps: stepRegistry(BUILTIN_STEP_TYPES),
    settings: { maxParallel: () => SCHEDULER_LIMITS.defaultMaxParallel, locale: () => 'vi' },
    onClose: (fn) => void closers.push(fn),
    onError: o.onError,
    ...(git ? { gitIgnored: (root: string, paths: readonly string[]) => checkIgnored(git.git, root, paths) } : {}),
    close() {
      for (const fn of closers.splice(0).reverse()) {
        try {
          fn();
        } catch (err) {
          o.onError(err);
        }
      }
    },
  };
}

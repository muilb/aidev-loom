// @aidev/service-workspace-precheck — tiền kiểm git lúc tạo session: chốt base, namespace, `git lfs` (F10 R1, R18). Tách từ
// `service-project` theo ADR-041; cổng tạo session ở lại `service-project` và gọi các hàm này.
export { pinPr } from './pr-pin.ts';
export {
  type BaseUnavailable, checkWorkspace, type NamespaceCheck, type NamespaceTaken, pinBase, type PinnedBase, type PrecheckProject, readNamespace,
  type WorkspacePrecheckPort,
} from './precheck.ts';

/**
 * Hằng số build (README Phase 1 §8 Q6): `true` chỉ khi đóng gói bản E2E (`node build/build.ts --e2e`), thay bằng
 * `define` của esbuild. Bản phát hành build với `false` → nhánh test bị loại khỏi bundle. Không có cờ env lúc chạy.
 */
declare const __AIDEV_E2E__: boolean;

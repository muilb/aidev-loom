// CSP renderer cấm `eval` (01 §6.4). zod v4 dò `new Function('')` ngay khi tạo `z.object` (bỏ qua nếu `jitless`);
// lỗi bị nuốt nhưng trình duyệt vẫn báo `securitypolicyviolation`. zod đọc cấu hình chung ở
// `globalThis.__zod_globalConfig` và giữ object có sẵn, nên đặt `jitless` ở đây — module này phải được import
// ĐẦU TIÊN trong main.tsx, trước mọi module nạp `@aidev/contracts`. UI chỉ import contracts nên không gọi `z.config`.
type ZodGlobal = { __zod_globalConfig?: { jitless?: boolean } };

const g = globalThis as ZodGlobal;
g.__zod_globalConfig = { ...g.__zod_globalConfig, jitless: true };

export {};

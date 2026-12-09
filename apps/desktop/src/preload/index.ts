// Preload duy nhất của app (01 §6.4). T-16-01: CHƯA phơi API nào — renderer không có kênh nào tới main.
// T-16-02 thêm `window.aidev = { call, subscribe, dialog.pickFolder }` qua contextBridge, theo contracts/client.ts.
// Bundle CJS (renderer sandboxed không nạp được preload ESM).
export {};

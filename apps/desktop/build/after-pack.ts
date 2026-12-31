// Hook `afterPack` của electron-builder (electron-builder.yml): chạy sau khi đã có `win-unpacked`, trước khi làm bộ cài.
import { moveRuntimeLicenses } from './licenses.ts';

export default function afterPack({ appOutDir }: { appOutDir: string }): void {
  moveRuntimeLicenses(appOutDir);
}

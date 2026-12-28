// Màn theo project khi app chưa có project nào (F16 R5; T-16-19): trang trống có nút "Thêm project", dùng lại luồng thêm của
// F12. Thêm xong → project mới thành project đang chọn, như thêm từ cây session. Màn vẫn có nội dung khi không có project
// (Workflows: danh sách built-in, F05 AC-05-15) thì không dùng khung này.
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AddProjectDialog } from '../../screens/sessions/tree/AddProjectDialog.tsx';
import { useShell } from '../context.tsx';
import { useProjectList } from './useScreenProject.ts';

export function NoProjectGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation('f16');
  const qc = useQueryClient();
  const { selectProject } = useShell();
  const projects = useProjectList();
  const [adding, setAdding] = useState(false);
  // Chưa đọc được danh sách → để màn tự hiện, không kết luận là chưa có project.
  if (!adding && projects?.length !== 0) return children;
  return (
    <div className="screen-no-project">
      <p>{t('screenProject.empty')}</p>
      <button type="button" onClick={() => setAdding(true)}>
        {t('screenProject.add')}
      </button>
      {adding && (
        <AddProjectDialog
          onClose={() => setAdding(false)}
          onAdded={(id) => {
            void qc.invalidateQueries({ queryKey: ['projects.list'] });
            selectProject(id);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

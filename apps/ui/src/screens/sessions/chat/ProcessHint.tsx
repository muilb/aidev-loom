// Dưới ô nhập chat: file mà "Soạn workflow" sẽ dựa vào, và file được nhắc tới mà chưa dùng được (F05 R13; T-05-50).
import { useTranslation } from 'react-i18next';
import { fileNames, type ProcessSources } from './process.ts';

export function ProcessHint({ process }: { process: ProcessSources }) {
  const { t } = useTranslation('f04');
  return (
    <>
      {process.named.length > 0 && <p className="ch-process sh-hint">{t('process.will', { files: fileNames(process.named) })}</p>}
      {process.miscased.length > 0 && <p className="ch-process sh-hint is-unusable">{t('process.miscased', { files: fileNames(process.miscased) })}</p>}
      {process.unusable.length > 0 && <p className="ch-process sh-hint is-unusable">{t('process.unusable', { files: fileNames(process.unusable) })}</p>}
    </>
  );
}

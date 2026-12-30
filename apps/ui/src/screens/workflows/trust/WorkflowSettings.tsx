// Phần chung của workflow ở màn tin cậy (F12 R2d, INV-21; T-05-13): mọi thứ khai ngoài `steps` đều quyết định session chạy thế nào
// (workspace, ô yêu cầu, budget, policy, tham số) và đều nằm trong mã nội dung được tin cậy, nên hiện hết. Trường chưa có chỗ hiện
// riêng rơi vào `Rest` (hiện nguyên dạng JSON), không mất im lặng; test duyệt schema giữ điều đó.
import type { ParamDecl, Workflow } from '@aidev/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Body, HiddenText } from '../../../components/HiddenText.tsx';

/** Các trường còn lại, đúng tên và giá trị trong file; rỗng thì không hiện. */
export function Rest({ value }: { value: object }) {
  return Object.keys(value).length === 0 ? null : <Body text={JSON.stringify(value, null, 2)} />;
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** Một tham số: `default`, `pattern`, `values`, chữ hướng dẫn hiện nguyên văn vì giá trị mặc định đi thẳng vào prompt. */
function Param({ name, decl: { type, required, ...rest } }: { name: string; decl: ParamDecl }) {
  const { t } = useTranslation('f12');
  return (
    <li className="wt-step">
      <p>
        <strong><HiddenText text={name} /></strong> ({type}){required === true && ` · ${t('workflowTrust.param.required')}`}
      </p>
      <Rest value={rest} />
    </li>
  );
}

export function WorkflowSettings({ workflow }: { workflow: Workflow }) {
  const { t } = useTranslation('f12');
  // `title`, `description`, `steps` có chỗ hiện riêng ở `TrustContent`; `schema` là hằng số.
  const { schema: _schema, title: _title, description: _description, steps: _steps, id, workspace, input, budget, policy, params = {}, ...rest } = workflow;
  const { request = 'optional', ...inputRest } = input ?? {};
  const { tokens, turns, minutes, ...budgetRest } = budget ?? {};
  const limits = Object.entries({ tokens, turns, minutes }).filter(([, n]) => n !== undefined);
  return (
    <>
      <section aria-label={t('workflowTrust.settings')}>
        <h5>{t('workflowTrust.settings')}</h5>
        <dl className="wt-settings">
          <Row name="ID"><code><HiddenText text={id} /></code></Row>
          <Row name={t('workflowTrust.workspace.label')}>{t(`workflowTrust.workspace.${workspace ?? 'unset'}`)}</Row>
          <Row name={t('workflowTrust.request.label')}>
            {t(`workflowTrust.request.${request}`)}
            <Rest value={inputRest} />
          </Row>
          <Row name={t('workflowTrust.budget.label')}>
            {limits.length === 0 ? t('workflowTrust.budget.unset') : limits.map(([k, n]) => t(`workflowTrust.budget.${k as 'tokens'}`, { n })).join(' · ')}
            <Rest value={budgetRest} />
          </Row>
          {policy !== undefined && <Row name={t('workflowTrust.policy')}><code><HiddenText text={policy} /></code></Row>}
        </dl>
        <Rest value={rest} />
      </section>
      {Object.keys(params).length > 0 && (
        <section aria-label={t('workflowTrust.params')}>
          <h5>{t('workflowTrust.params')}</h5>
          <ul className="wt-files">{Object.entries(params).map(([name, decl]) => <Param key={name} name={name} decl={decl} />)}</ul>
        </section>
      )}
    </>
  );
}

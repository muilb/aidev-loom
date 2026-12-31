// Màn thẻ nháp kèm phần tạo thẻ trên trạm (F17 R44, R45; T-17-88).
import { DraftCreateBar } from './DraftCreateBar.tsx';
import { DraftCreated } from './DraftCreated.tsx';
import { isCreated } from './draft-send-model.ts';
import { DraftsView, type DraftsViewProps } from './DraftsView.tsx';
import { StationFix } from './StationFix.tsx';
import { useDraftSend } from './useDraftSend.ts';

export function CreateDraftsView(props: Omit<DraftsViewProps, 'create'>) {
  const { projectId, drafts: { source } } = props;
  const { send } = useDraftSend(projectId, source);
  return (
    <DraftsView
      {...props}
      create={{
        send,
        bar: ({ cards, blocked, back }) => (
          <DraftCreateBar
            projectId={projectId}
            source={source}
            cards={[...cards]}
            blocked={blocked}
            back={back}
            fixButton={(fix) => <StationFix fix={fix} projectId={projectId} />}
          />
        ),
        created: (item) => isCreated(item) && <DraftCreated projectId={projectId} item={item} />,
      }}
    />
  );
}

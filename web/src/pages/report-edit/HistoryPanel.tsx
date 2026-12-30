import { DraftHistoryPanel } from '../../components/DraftHistoryPanel';
import type { DraftHistoryPanelState } from '../../hooks/useDraftHistoryPanel';
import type { DraftHistoryMeta, DraftHistoryPanelProps } from '../../components/DraftHistoryPanel';

export function HistoryPanel({
  state,
  renderMeta,
}: {
  state: DraftHistoryPanelState;
  renderMeta: (item: Parameters<NonNullable<DraftHistoryPanelProps['renderMeta']>>[0]) => DraftHistoryMeta;
}) {
  return (
    <>
      <DraftHistoryPanel state={state} renderMeta={renderMeta} />

      {/* 移动端抽屉遮罩 */}
      {state.open && (
        <div className="fixed inset-0 z-50 lg:hidden" onClick={() => state.close()} aria-hidden="true">
          <div className="absolute inset-0 bg-black/30" />
        </div>
      )}
    </>
  );
}

import { X } from 'lucide-react';
import Modal from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { cn } from '../../lib/utils';
import {
  MULTIMODAL_OBSERVATION_TYPE_COLORS,
  MULTIMODAL_OBSERVATION_TYPE_LABELS,
  type MultimodalObservation,
} from '../../types/index';

interface ObservationModalProps {
  open: boolean;
  onClose: () => void;
  observations: MultimodalObservation[];
  onObservationsChange: (obs: MultimodalObservation[]) => void;
  imagesCount: number;
  canGenerate: boolean;
  onGenerate: () => void;
}

/** 「图片观察提取」弹窗：AI 从课堂图片识别出的教学信息，可增删改后作为生成上下文 */
export function ObservationModal({
  open,
  onClose,
  observations,
  onObservationsChange,
  imagesCount,
  canGenerate,
  onGenerate,
}: ObservationModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="图片观察提取"
      description="AI 从课堂图片中识别出的教学信息。请检查、修改或删除后，再点击「生成回访」将观察作为上下文传给 AI。"
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            稍后处理
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onClose();
              onGenerate();
            }}
            disabled={!canGenerate}
          >
            生成回访
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 观察列表 */}
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {observations.length === 0 ? (
            <div className="text-center py-8 text-slate-500 dark:text-slate-400">
              <p className="text-sm">未识别出观察信息</p>
              <p className="text-xs mt-1">可能是图片模糊或内容关联度不高</p>
            </div>
          ) : (
            observations.map((obs, idx) => (
              <div
                key={idx}
                className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 ring-1 ring-slate-100 dark:ring-slate-800"
              >
                <span
                  className={cn(
                    'shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset mt-0.5',
                    MULTIMODAL_OBSERVATION_TYPE_COLORS[obs.type],
                  )}
                >
                  {MULTIMODAL_OBSERVATION_TYPE_LABELS[obs.type]}
                </span>

                {/* 详情编辑 */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      图片 {obs.evidence_image_index + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => onObservationsChange(observations.filter((_, i) => i !== idx))}
                      className="text-slate-300 dark:text-slate-500 hover:text-red-500 transition-colors p-1"
                      aria-label="删除此观察"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <textarea
                    value={obs.detail}
                    onChange={(e) =>
                      onObservationsChange(
                        observations.map((o, i) => (i === idx ? { ...o, detail: e.target.value } : o)),
                      )
                    }
                    rows={2}
                    className="w-full resize-none rounded-lg border border-slate-200 dark:border-slate-700/60 px-3 py-2 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/10"
                    placeholder="观察详情"
                  />
                </div>
              </div>
            ))
          )}
        </div>

        {/* 添加观察按钮 */}
        <Button
          variant="outline"
          className="w-full"
          onClick={() =>
            onObservationsChange([
              ...observations,
              { type: 'other', detail: '', evidence_image_index: imagesCount > 0 ? 0 : 0 },
            ])
          }
        >
          <span className="flex items-center justify-center gap-1.5">
            <span className="h-4 w-4 rounded-full border border-dashed border-slate-300 dark:border-slate-600" />
            添加观察
          </span>
        </Button>

        {/* 观察文本预览 */}
        {observations.length > 0 && (
          <details className="group">
            <summary className="flex items-center justify-between cursor-pointer text-xs text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
              <span>生成的观察文本预览（将作为上下文传给 AI）</span>
              <span className="transition-transform group-open:rotate-180">▼</span>
            </summary>
            <div className="mt-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap font-mono max-h-40 overflow-auto">
              {observations
                .map(
                  (obs) =>
                    `【${MULTIMODAL_OBSERVATION_TYPE_LABELS[obs.type]}】图片${obs.evidence_image_index + 1}：${obs.detail}`,
                )
                .join('\n')}
            </div>
          </details>
        )}
      </div>
    </Modal>
  );
}

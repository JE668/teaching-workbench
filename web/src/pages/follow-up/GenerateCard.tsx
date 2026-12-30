import { Card, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { AlertCircle, Sparkles, Wand2 } from 'lucide-react';

export interface GenerateCardProps {
  subject: string;
  grade: string;
  studentName: string;
  imageCount: number;
  canGenerate: boolean;
  generating: boolean;
  elapsed: number;
  hasContent: boolean;
  regenerating: boolean;
  generationError: { status?: number; detail?: any; message: string } | null;
  onGenerate: () => void;
  onCancel: () => void;
}

export function GenerateCard({
  subject,
  grade,
  studentName,
  imageCount,
  canGenerate,
  generating,
  elapsed,
  hasContent,
  regenerating,
  generationError,
  onGenerate,
  onCancel,
}: GenerateCardProps) {
  return (
    <Card>
      <CardHeader title="AI 生成回访" description="内容生成后可自由编辑" icon={<Wand2 className="h-4 w-4" />} />
      <div className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge tone="brand">{subject}</Badge>
          <Badge tone="neutral">{grade}</Badge>
          {studentName && <Badge tone="violet">{studentName}</Badge>}
          {imageCount > 0 && <Badge tone="info">{imageCount} 张图片</Badge>}
        </div>
        {!canGenerate && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/30 px-4 py-3 ring-1 ring-amber-100 dark:ring-amber-900/50">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <p className="text-xs leading-relaxed text-amber-700 dark:text-amber-300">
              请先填写学生姓名、课程主题和课堂表现，然后即可生成回访内容。
            </p>
          </div>
        )}
        <Button
          variant="gradient"
          size="lg"
          className="w-full"
          loading={generating}
          disabled={!canGenerate}
          onClick={onGenerate}
          icon={!generating ? <Sparkles className="h-4 w-4" /> : undefined}
        >
          {generating ? 'AI 正在生成… ' + elapsed + 's' : hasContent ? '重新生成' : '生成课后回访内容'}
        </Button>
        {generating && (
          <div className="mt-2 flex items-center justify-center gap-3">
            <button
              onClick={onCancel}
              className="text-xs font-medium text-slate-500 dark:text-slate-400 underline-offset-2 transition-colors hover:text-slate-600 dark:hover:text-slate-300 hover:underline"
            >
              取消生成
            </button>
            {elapsed >= 20 && <span className="text-xs text-amber-600">已 {elapsed} 秒，通常 60 秒内返回</span>}
          </div>
        )}
        {regenerating && <p className="mt-2 text-center text-xs text-brand-600">首轮字数不达标，正在重新生成…</p>}
        {generationError && !generating && (
          <div className="mt-3 p-3 rounded-xl bg-red-50 dark:bg-red-900/30 ring-1 ring-red-100">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
              <div className="flex-1">
                <p className="text-xs font-medium text-red-700 dark:text-red-300">AI 生成失败</p>
                <p className="mt-1 text-xs text-red-600 font-mono">{generationError.message}</p>
                {generationError.status && <p className="mt-1 text-xs text-red-500">HTTP {generationError.status}</p>}
                {generationError.detail && (
                  <details className="mt-2">
                    <summary className="text-xs text-red-500 cursor-pointer underline">查看完整错误详情</summary>
                    <pre className="mt-1 text-[11px] text-red-400 bg-red-100 dark:bg-red-900/40 p-2 rounded overflow-auto max-h-24 whitespace-pre-wrap">
                      {JSON.stringify(generationError.detail, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

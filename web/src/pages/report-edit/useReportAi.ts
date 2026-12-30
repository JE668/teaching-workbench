import { useRef, useState } from 'react';
import { api } from '../../api/client';
import { useToast } from '../../components/ui/Toast';
import type { MonthlyReport, ReportItem } from '../../types/reports';

interface AiErrorDetail {
  error?: string;
  message?: string;
  [key: string]: unknown;
}

export function useReportAi(
  report: MonthlyReport | null,
  summaryItems: ReportItem[],
  planItems: ReportItem[],
  setIntro: (field: 'summary_intro' | 'plan_intro', value: string) => void,
  appendIntro: (field: 'summary_intro' | 'plan_intro', text: string) => void,
  patchText: (field: 'summary_intro' | 'plan_intro' | 'farewell', value: string) => Promise<void>,
) {
  const toast = useToast();
  const [aiField, setAiField] = useState<'summary' | 'plan' | null>(null);
  const [aiError, setAiError] = useState<{ status?: number; detail?: AiErrorDetail; message: string } | null>(null);
  const aiAbort = useRef<AbortController | null>(null);

  async function runAi(field: 'summary' | 'plan') {
    if (!report) return;
    const introKey = field === 'summary' ? 'summary_intro' : 'plan_intro';
    const courses = field === 'summary' ? summaryItems : planItems;
    if (courses.length === 0) {
      toast.error((field === 'summary' ? '总结' : '规划') + '里还没有课程内容，先添加课程再让 AI 写');
      return;
    }
    if ((report[introKey] || '').trim() && !window.confirm('要用 AI 生成的内容替换现在这段文字，继续吗？')) return;

    const controller = new AbortController();
    aiAbort.current = controller;
    setAiField(field);
    setAiError(null); // 清除之前的错误
    setIntro(introKey, '');

    try {
      await api.streamPost(
        `/reports/${report.id}/ai/stream`,
        { field },
        {
          onDelta: (text) => appendIntro(introKey, text),
          onRegenerating: () => toast.info('字数不达标，正在重新生成一次……'),
          onDone: ({ content }) => {
            if (!content) {
              toast.error('AI 未返回任何内容，请检查模型配置后重试');
              return;
            }
            void patchText(introKey, content);
            toast.success('AI 编写完成，可以直接改');
          },
          onError: (msg, err) => {
            const status = err?.status;
            // detail 来自服务端 SSE 事件（动态形状），按错误详情结构断言
            const detail = err?.detail as AiErrorDetail | undefined;
            setAiError({
              status,
              detail,
              message: msg,
            });
            toast.error(msg);
          },
        },
        controller.signal,
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        const err = e as { status?: number; detail?: AiErrorDetail };
        const status = err?.status;
        const detail = err?.detail;
        setAiError({
          status,
          detail,
          message: e instanceof Error ? e.message : 'AI 编写失败',
        });
        toast.error(e instanceof Error ? e.message : 'AI 编写失败');
      }
    } finally {
      if (aiAbort.current === controller) {
        aiAbort.current = null;
        setAiField(null);
      }
    }
  }

  return { runAi, aiField, aiError };
}

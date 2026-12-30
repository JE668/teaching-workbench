import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import {
  MonthlyReport,
  ReportItem,
  UndeliveredCourse,
  KnowledgeRadarData,
  WeakPoint,
  RemedialExercise,
  ExamAnalysisResult,
  StudentMistakeTrendItem,
} from '../../types/reports';

export function useReportData(id: string | undefined, toast: { error: (m: string) => void }) {
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [items, setItems] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [undelivered, setUndelivered] = useState<UndeliveredCourse[]>([]);
  const [importingUndelivered, setImportingUndelivered] = useState(false);
  const [knowledgeRadar, setKnowledgeRadar] = useState<KnowledgeRadarData | null>(null);
  const [weakPoints, setWeakPoints] = useState<WeakPoint[]>([]);
  const [remedialExercises, setRemedialExercises] = useState<RemedialExercise[]>([]);
  const [loadingKnowledge, setLoadingKnowledge] = useState(false);
  const [examAnalysis, setExamAnalysis] = useState<ExamAnalysisResult | null>(null);
  const [examTrend, setExamTrend] = useState<StudentMistakeTrendItem[]>([]);
  const [loadingExamAnalysis, setLoadingExamAnalysis] = useState(false);

  // 请求序号：切换报告 id 时旧响应可能后到，必须丢弃（否则 B 页显示 A 的内容）
  const reloadSeq = useRef(0);

  const reload = useCallback(
    async (silent = true) => {
      if (!id) return;
      const seq = ++reloadSeq.current;
      if (!silent) setLoading(true);
      try {
        const data = await api.request<{ report: MonthlyReport; items: ReportItem[] }>(`/reports/${id}`);
        if (seq !== reloadSeq.current) return;
        setReport(data.report);
        setItems(data.items);
      } catch (e) {
        if (seq === reloadSeq.current && !silent) toast.error(e instanceof Error ? e.message : '加载失败');
      } finally {
        if (seq === reloadSeq.current) setLoading(false);
      }
    },
    [id],
  );

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // 方向 B：加载「上月规划了、本月却没上」的课，供顶部提示 + 一键顺延
  const loadUndelivered = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api.request<{ prevReportId: number | null; undelivered: UndeliveredCourse[] }>(
        `/reports/${id}/undelivered`,
      );
      setUndelivered(data.undelivered || []);
    } catch {
      // 这个提示是锦上添花，加载失败不阻塞报告编辑
      setUndelivered([]);
    }
  }, [id]);

  useEffect(() => {
    void loadUndelivered();
  }, [loadUndelivered]);

  // 知识图谱：加载知识雷达、薄弱点、补缺推荐
  const loadKnowledge = useCallback(async () => {
    if (!report) return;
    setLoadingKnowledge(true);
    try {
      const [radarRes, weakRes, remedialRes] = await Promise.all([
        api.request<KnowledgeRadarData>(`/api/knowledge/radar/${report.student_id}/${report.subject}`),
        api.request<WeakPoint[]>(`/api/knowledge/weak-points/${report.student_id}/${report.subject}`),
        api.request<RemedialExercise[]>(`/api/knowledge/remedial/${report.student_id}/${report.subject}`),
      ]);
      setKnowledgeRadar(radarRes);
      setWeakPoints(weakRes || []);
      setRemedialExercises(remedialRes || []);
    } catch (e) {
      console.warn('知识图谱加载失败', e);
      setKnowledgeRadar({ concept: [], skill: [], method: [], habit: [] });
      setWeakPoints([]);
      setRemedialExercises([]);
    } finally {
      setLoadingKnowledge(false);
    }
  }, [report]);

  useEffect(() => {
    void loadKnowledge();
  }, [loadKnowledge]);

  // 阶测错因分析：加载错因分析结果和趋势
  const loadExamAnalysis = useCallback(async () => {
    if (!report) return;
    // 只有当有阶测明细时才加载分析
    const hasExamItems = items.some((i) => i.kind === 'exam');
    if (!hasExamItems) {
      setExamAnalysis(null);
      setExamTrend([]);
      return;
    }
    setLoadingExamAnalysis(true);
    try {
      const [analysisRes, trendRes] = await Promise.all([
        api.request<ExamAnalysisResult>(
          '/api/exam-analysis/' + report.student_id + '/latest?subject=' + encodeURIComponent(report.subject),
        ),
        api.request<StudentMistakeTrendItem[]>(
          '/api/exam-analysis/student/' + report.student_id + '/trend?subject=' + encodeURIComponent(report.subject),
        ),
      ]);
      setExamAnalysis(analysisRes);
      setExamTrend(trendRes || []);
    } catch (e) {
      console.warn('阶测错因分析加载失败', e);
      setExamAnalysis(null);
      setExamTrend([]);
    } finally {
      setLoadingExamAnalysis(false);
    }
  }, [report, items]);

  useEffect(() => {
    void loadExamAnalysis();
  }, [loadExamAnalysis]);

  return {
    report,
    setReport,
    items,
    setItems,
    loading,
    setLoading,
    undelivered,
    setUndelivered,
    importingUndelivered,
    setImportingUndelivered,
    knowledgeRadar,
    weakPoints,
    remedialExercises,
    loadingKnowledge,
    examAnalysis,
    examTrend,
    loadingExamAnalysis,
    reload,
    loadUndelivered,
    loadKnowledge,
    loadExamAnalysis,
  };
}

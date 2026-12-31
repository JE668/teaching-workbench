import { AlertCircle } from 'lucide-react';
import type { ExamAnalysisResult, StudentMistakeTrendItem } from '../../types/reports';
import { Panel } from './ReportEditPanels';
import { ExamAnalysisPanel } from './ExamAnalysisPanel';

export function ExamPanel({
  analysis,
  loading,
  trend,
}: {
  analysis: ExamAnalysisResult | null;
  loading: boolean;
  trend: StudentMistakeTrendItem[];
}) {
  return (
    <Panel
      title="阶测错因分析"
      icon={<AlertCircle className="h-4 w-4" />}
      enabled={true}
      onToggle={() => {}}
      empty={!analysis && !loading && !trend.length}
      body={<ExamAnalysisPanel analysis={analysis} loading={loading} trend={trend} />}
    />
  );
}

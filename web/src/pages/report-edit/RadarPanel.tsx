import { Target } from 'lucide-react';
import type { KnowledgeRadarData, RemedialExercise, WeakPoint } from '../../types/reports';
import { Panel } from './ReportEditPanels';
import { KnowledgeRadarPanel } from './KnowledgeRadarPanel';

export function RadarPanel({
  data,
  loading,
  weakPoints,
  remedialExercises,
}: {
  data: KnowledgeRadarData | null;
  loading: boolean;
  weakPoints: WeakPoint[];
  remedialExercises: RemedialExercise[];
}) {
  return (
    <Panel
      title="知识雷达"
      icon={<Target className="h-4 w-4" />}
      enabled={true}
      onToggle={() => {}}
      empty={!data && !loading}
      body={
        <KnowledgeRadarPanel
          data={data}
          loading={loading}
          weakPoints={weakPoints}
          remedialExercises={remedialExercises}
        />
      }
    />
  );
}

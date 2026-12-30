import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { Card } from '../ui/Card';
import TeacherCapacitySection, { type TeacherCapacityData } from '../renewal/bi/TeacherCapacitySection';

/** 经营看板课时与产能：沿用续费批次的 BI 教师续科口径，不再在续费页重复一张。 */
export default function TeacherCapacityCard({ reportId }: { reportId: number | null }) {
  const [teacher, setTeacher] = useState<TeacherCapacityData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const load = useCallback(async () => {
    if (reportId === null) {
      setLoading(false);
      setTeacher(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ insights: { teacher?: TeacherCapacityData } }>(
        '/renewal/analytics/insights?reportId=' + reportId,
      );
      if (!res.insights?.teacher) throw new Error('当前批次没有教师续科明细');
      setTeacher(res.insights.teacher);
    } catch (err) {
      setTeacher(null);
      setError(err instanceof Error ? err.message : '教师续科与产能加载失败');
    } finally {
      setLoading(false);
    }
  }, [reportId]);
  useEffect(() => {
    void load();
  }, [load, reload]);
  return (
    <Card className="p-4">
      {loading ? (
        <p className="py-5 text-center text-xs text-slate-500">教师续科与产能加载中…</p>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReload((n) => n + 1)}
            className="rounded-lg border border-slate-200 px-3 py-1 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            重试教师产能
          </button>
        </div>
      ) : teacher ? (
        <TeacherCapacitySection teacher={teacher} />
      ) : (
        <p className="py-5 text-center text-xs text-slate-500">选择批次后查看教师续科率、课耗与剩余课时</p>
      )}
    </Card>
  );
}

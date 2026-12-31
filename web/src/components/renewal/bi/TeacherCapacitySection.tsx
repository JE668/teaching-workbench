import { useMemo, useState } from 'react';
import { cn } from '../../../lib/utils';
import { pct } from '../../../lib/renewal';

export interface TeacherCapacityData {
  summary: { teachers: number; students: number; courses: number; rate: number | null; consumeHours: number };
  rows: {
    teacher: string;
    teacherNo: string | null;
    students: number;
    courses: number;
    renewed: number;
    rate: number | null;
    remainingHours: number;
    consumeHours: number;
    sessions: number;
    hoursPerStudent: number | null;
  }[];
}

/** 教师续科与产能：只展示续科率、课耗与剩余课时；门槛默认 3 人，避免 1 人 100% 霸榜。 */
export default function TeacherCapacitySection({ teacher }: { teacher: TeacherCapacityData }) {
  const [minStudents, setMinStudents] = useState(3);
  const teacherRows = useMemo(
    () => teacher.rows.filter((row) => row.students >= minStudents).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1)),
    [teacher.rows, minStudents],
  );
  return (
    <section data-testid="teacher-capacity-section">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">教师续科与产能</h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {'带生 ' +
            teacher.summary.students +
            ' 人次 · 科次 ' +
            teacher.summary.courses +
            '（按老师计次）· 整体续科率 ' +
            pct(teacher.summary.rate)}
        </p>
        <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          带生 ≥
          <input
            type="number"
            min={1}
            max={50}
            value={minStudents}
            onChange={(event) => setMinStudents(Math.max(1, Number(event.target.value) || 1))}
            aria-label="教师带生下限"
            className="w-14 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] tabular-nums text-slate-700 outline-none focus:border-brand-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          />
          人（避免 1 人 100% 霸榜）
        </label>
      </div>
      {teacherRows.length === 0 ? (
        <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">没有达到门槛的教师</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-slate-500 dark:text-slate-400">
              <tr className="border-b border-slate-100 dark:border-slate-800">
                <th className="py-2 pr-3 font-medium">教师</th>
                <th className="py-2 pr-3 text-right font-medium">带生</th>
                <th className="py-2 pr-3 text-right font-medium">科次</th>
                <th className="py-2 pr-3 text-right font-medium">续科率</th>
                <th className="py-2 pr-3 text-right font-medium">课耗课时</th>
                <th className="py-2 pr-3 text-right font-medium">剩余课时</th>
                <th className="py-2 text-right font-medium">人均剩余</th>
              </tr>
            </thead>
            <tbody>
              {teacherRows.map((row) => (
                <tr
                  key={row.teacherNo ?? row.teacher}
                  className="border-b border-slate-50 last:border-0 dark:border-slate-800/60"
                >
                  <td className="py-1.5 pr-3">
                    <span className="font-medium text-slate-800 dark:text-slate-100">{row.teacher}</span>
                    {row.teacherNo && (
                      <span className="ml-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {row.teacherNo}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {row.students}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {row.courses}
                  </td>
                  <td
                    className={cn(
                      'py-1.5 pr-3 text-right tabular-nums font-medium',
                      (row.rate ?? 0) >= 60
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : (row.rate ?? 0) < 40
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-700 dark:text-slate-200',
                    )}
                  >
                    {pct(row.rate)}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {row.consumeHours.toFixed(0)}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {row.remainingHours.toFixed(0)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {row.hoursPerStudent === null ? '—' : row.hoursPerStudent.toFixed(1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { CalendarRange, Download, ExternalLink, RefreshCw, Search } from 'lucide-react';
import { api } from '../api/client';
import { Card, CardBody } from '../components/ui/Card';
import { downloadCsv, type CsvColumn } from '../lib/exportCsv';

interface ScheduleRow {
  subject: string;
  teacher: string;
  student: string;
  classType?: string;
  timeSlot?: string;
  stage: string;
}
interface StageInfo {
  stage: string;
  name: string;
  enabled: boolean;
}
interface ScheduleResponse {
  rows: ScheduleRow[];
  fetchedAt: string | null;
}
interface ConfigResponse {
  configs: { stage: string; name: string; fileId: string; sheetId: number; docUrl?: string; enabled: boolean }[];
}

export default function ScheduleView() {
  const [rows, setRows] = useState<ScheduleRow[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [stages, setStages] = useState<StageInfo[]>([]);
  const [stage, setStage] = useState<string>('winter');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subject, setSubject] = useState<string>('');
  const [teacher, setTeacher] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [docUrl, setDocUrl] = useState<string>('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<ScheduleResponse>(
        '/renewal/analytics/winter-schedule' + (stage ? '?stage=' + encodeURIComponent(stage) : ''),
      );
      setRows(res.rows ?? []);
      setFetchedAt(res.fetchedAt ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '课表加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await api.get<{ stages: StageInfo[] }>('/renewal/analytics/winter-schedule/stages');
        if (alive && res.stages.length > 0) {
          setStages(res.stages);
          setStage((prev) => (res.stages.some((s) => s.stage === prev) ? prev : res.stages[0].stage));
        }
      } catch {
        /* stages 拉取失败不阻断主列表 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    void load();
    (async () => {
      try {
        const cfg = await api.get<ConfigResponse>('/renewal/analytics/winter-schedule/config');
        const active = cfg.configs.find((c) => c.enabled && c.stage === stage);
        if (active?.docUrl) setDocUrl(active.docUrl);
        else setDocUrl('');
      } catch {
        /* 配置拉取失败不影响主列表 */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  const subjects = useMemo(() => Array.from(new Set(rows.map((r) => r.subject))).sort(), [rows]);
  const teachers = useMemo(() => Array.from(new Set(rows.map((r) => r.teacher))).sort(), [rows]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (subject && r.subject !== subject) return false;
      if (teacher && r.teacher !== teacher) return false;
      if (search) {
        const q = search.trim().toLowerCase();
        if (!r.student.toLowerCase().includes(q) && !r.teacher.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [rows, subject, teacher, search]);

  // 按「老师 × 科目」聚合学生
  const grouped = useMemo(() => {
    const map = new Map<string, { teacher: string; subject: string; students: string[]; timeSlots: Set<string> }>();
    for (const r of filtered) {
      const key = r.teacher + '|' + r.subject;
      const cur = map.get(key) ?? {
        teacher: r.teacher,
        subject: r.subject,
        students: [],
        timeSlots: new Set<string>(),
      };
      if (!cur.students.includes(r.student)) cur.students.push(r.student);
      if (r.timeSlot) cur.timeSlots.add(r.timeSlot);
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => a.teacher.localeCompare(b.teacher, 'zh'));
  }, [filtered]);

  const exportCsv = () => {
    const columns: CsvColumn<ScheduleRow>[] = [
      { label: '老师', value: (r) => r.teacher },
      { label: '科目', value: (r) => r.subject },
      { label: '学生', value: (r) => r.student },
      { label: '时段', value: (r) => r.timeSlot ?? '' },
      { label: '班型', value: (r) => r.classType ?? '' },
      { label: '阶段', value: (r) => r.stage },
    ];
    downloadCsv('课表-' + stage, columns, filtered);
  };

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6">
      <header className="rounded-3xl border border-brand-100 bg-gradient-to-br from-brand-50 via-white to-sky-50 p-6 shadow-soft dark:border-brand-900 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm">
            <CalendarRange className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">课表</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">
              由金山文档课表同步而来（{stages.map((s) => s.name).join('、') || '各阶段'}）。
              {fetchedAt ? '最近同步：' + fetchedAt : '尚未同步课表，可到教师提成页点击「同步课表」。'}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <div className="flex overflow-hidden rounded-lg border border-slate-200 text-xs dark:border-slate-700">
                {stages.map((s) => (
                  <button
                    key={s.stage}
                    type="button"
                    aria-pressed={stage === s.stage}
                    onClick={() => setStage(s.stage)}
                    className={
                      'px-3 py-1.5 ' +
                      (stage === s.stage
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800')
                    }
                  >
                    {s.name}
                  </button>
                ))}
              </div>
              {docUrl && (
                <a
                  href={docUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> 打开原文档
                </a>
              )}
              <button
                type="button"
                onClick={() => void load()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" /> 刷新
              </button>
              <button
                type="button"
                onClick={exportCsv}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" /> 导出 CSV
              </button>
            </div>
          </div>
        </div>
      </header>

      <Card>
        <CardBody>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索学生 / 老师"
                className="w-56 rounded-lg border border-slate-300 py-1.5 pl-8 pr-2 text-xs dark:border-slate-600 dark:bg-slate-900"
              />
            </div>
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900"
            >
              <option value="">全部科目</option>
              {subjects.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              value={teacher}
              onChange={(e) => setTeacher(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900"
            >
              <option value="">全部老师</option>
              {teachers.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <span className="text-xs text-slate-500">
              共 {filtered.length} 条 · {grouped.length} 组老师×科目
            </span>
          </div>
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">加载中…</div>
          ) : error ? (
            <div className="py-16 text-center text-sm text-rose-600">{error}</div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500">暂无课表数据</div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[800px] text-left text-xs" aria-label="课表明细">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-700">
                    <th className="py-2 pr-3">老师</th>
                    <th className="py-2 pr-3">科目</th>
                    <th className="py-2 pr-3">学生（{filtered.length} 条）</th>
                    <th className="py-2 pr-3">时段</th>
                    <th className="py-2 pr-3">班型</th>
                  </tr>
                </thead>
                <tbody>
                  {grouped.map((g) => (
                    <tr
                      key={g.teacher + g.subject}
                      className="border-b border-slate-100 align-top dark:border-slate-800"
                    >
                      <td className="py-2.5 pr-3 font-medium text-slate-800 dark:text-slate-100">{g.teacher}</td>
                      <td className="py-2.5 pr-3">
                        <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-medium text-brand-700 dark:bg-brand-900/30 dark:text-brand-300">
                          {g.subject}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {g.students.map((st) => (
                            <span
                              key={st}
                              className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              {st}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                        {Array.from(g.timeSlots).sort().join('、') || '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                        {new Set(
                          filtered
                            .filter((r) => r.teacher === g.teacher && r.subject === g.subject)
                            .map((r) => r.classType)
                            .filter(Boolean),
                        ).size > 0
                          ? Array.from(
                              new Set(
                                filtered
                                  .filter((r) => r.teacher === g.teacher && r.subject === g.subject)
                                  .map((r) => r.classType)
                                  .filter(Boolean),
                              ),
                            ).join('、')
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

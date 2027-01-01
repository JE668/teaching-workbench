import { useEffect, useMemo, useState } from 'react';
import { CalendarRange, Download, ExternalLink, RefreshCw, Search, Settings, Users } from 'lucide-react';
import { api } from '../api/client';
import { Card, CardBody } from '../components/ui/Card';
import Modal from '../components/ui/Modal';
import { downloadCsv, type CsvColumn } from '../lib/exportCsv';
import { useAuth } from '../context/AuthContext';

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
interface GridSlot {
  time: string;
  /** 周末时段（春秋季表有周中/周末两列时段）。 */
  weekendTime?: string;
  courseType: string;
  cells: string[];
  cellColors?: string[];
}
interface GridStudent {
  name: string;
  /** 小组课名（如 1-提高 / 2-基础 / 1-物理-提高），不是学生本人。 */
  isGroup?: boolean;
  school?: string;
  grade: string;
  gradeRaw?: string;
  manager?: string;
  managerColor?: string;
  /** 该学生被排课的次数。 */
  sessions?: number;
}
interface ManagerLegend {
  manager: string;
  color: string;
  css: string;
}
interface GridTeacher {
  teacher: string;
  /** 科组（老师列第一行，如 数学/理综/英语）。 */
  group?: string;
  subject: string;
  slots: GridSlot[];
  students: GridStudent[];
  sessions: number;
}
interface ScheduleGrid {
  dates: string[];
  weekdays: string[];
  holidays: string[];
  stages: string[];
  stageLabels?: string[];
  teachers: GridTeacher[];
  managers?: ManagerLegend[];
  /** 原表独立的「小组课」子表（秋季/寒假各一张，可选）。 */
  groupClasses?: GroupClass[];
}

interface GroupClass {
  grade?: string;
  name: string;
  teacher: string;
  date?: string;
  time?: string;
  room?: string;
  students: string[];
}
interface ScheduleResponse {
  rows: ScheduleRow[];
  fetchedAt: string | null;
  grid?: ScheduleGrid | null;
}
interface ConfigResponse {
  configs: WinterStageConfig[];
}
interface WinterStageConfig {
  stage: string;
  name: string;
  fileId: string;
  sheetId: number;
  docUrl?: string;
  enabled: boolean;
}
interface SheetInfo {
  sheetId: number;
  sheetName: string;
  isVisible: boolean;
  isEmpty: boolean;
  isSchedule?: boolean;
}

export default function ScheduleView() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [rows, setRows] = useState<ScheduleRow[]>([]);
  const [grid, setGrid] = useState<ScheduleGrid | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [stages, setStages] = useState<StageInfo[]>([]);
  const [stage, setStage] = useState<string>('winter');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<string>('');
  const [teacher, setTeacher] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [docUrl, setDocUrl] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [stageConfigs, setStageConfigs] = useState<WinterStageConfig[]>([]);
  const [showConfig, setShowConfig] = useState(false);
  const [configMsg, setConfigMsg] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configDraft, setConfigDraft] = useState<WinterStageConfig[]>([]);
  const [sheetOptions, setSheetOptions] = useState<Record<string, SheetInfo[]>>({});
  const [loadingSheets, setLoadingSheets] = useState<string | null>(null);

  const load = async (targetStage: string = stage) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<ScheduleResponse>(
        '/renewal/analytics/winter-schedule' + (targetStage ? '?stage=' + encodeURIComponent(targetStage) : ''),
      );
      setRows(res.rows ?? []);
      setGrid(res.grid ?? null);
      setFetchedAt(res.fetchedAt ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '课表加载失败');
    } finally {
      setLoading(false);
    }
  };

  async function loadConfigs() {
    try {
      const res = await api.get<ConfigResponse>('/renewal/analytics/winter-schedule/config');
      setStageConfigs(res.configs);
      setConfigDraft(res.configs.map((c) => ({ ...c })));
      // 打开配置时自动读取每个阶段的线上子表列表（有链接或 fileId 就预取）
      for (const c of res.configs) {
        if (c.fileId || c.docUrl) {
          void prefetchSheets(c.stage, c.fileId, c.docUrl);
        }
      }
    } catch (err) {
      setConfigMsg(err instanceof Error ? err.message : '读取阶段配置失败');
    }
  }
  async function prefetchSheets(key: string, fileIdIn: string, docUrlIn?: string) {
    try {
      let fileId = fileIdIn?.trim();
      if (docUrlIn?.trim()) {
        const resolved = await api.post<{ fileId: string }>('/renewal/analytics/winter-schedule/resolve-file-id', {
          url: docUrlIn.trim(),
        });
        fileId = resolved.fileId;
      }
      if (!fileId) return;
      const res = await api.get<{ sheets: SheetInfo[]; suggestedSheetId?: number }>(
        '/renewal/analytics/winter-schedule/sheets?fileId=' + encodeURIComponent(fileId),
      );
      setSheetOptions((prev) => ({ ...prev, [key]: res.sheets }));
    } catch {
      /* 预取失败不影响手动操作 */
    }
  }
  async function refreshStages(preferStage?: string) {
    try {
      const res = await api.get<{ stages: StageInfo[] }>('/renewal/analytics/winter-schedule/stages');
      if (res.stages.length > 0) {
        setStages(res.stages);
        if (preferStage && res.stages.some((s) => s.stage === preferStage)) {
          setStage(preferStage);
        } else {
          setStage((prev) => (res.stages.some((s) => s.stage === prev) ? prev : res.stages[0].stage));
        }
      }
    } catch {
      /* stages 拉取失败不阻断主列表 */
    }
  }
  function openConfig() {
    setShowConfig(true);
    setConfigMsg(null);
    void loadConfigs();
  }
  async function saveConfigs() {
    if (savingConfig) return;
    setSavingConfig(true);
    setConfigMsg(null);
    try {
      // 保存前统一解析文档链接：只要填了链接就以链接为准（替换链接时也能更新 file_id）
      const draft = configDraft.map((c) => ({ ...c }));
      for (const c of draft) {
        if (c.docUrl?.trim()) {
          const resolved = await api.post<{ fileId: string }>('/renewal/analytics/winter-schedule/resolve-file-id', {
            url: c.docUrl.trim(),
          });
          c.fileId = resolved.fileId;
        }
      }
      const res = await api.put<ConfigResponse>('/renewal/analytics/winter-schedule/config', {
        configs: draft,
      });
      setStageConfigs(res.configs);
      setConfigDraft(res.configs.map((c) => ({ ...c })));
      setConfigMsg('配置已保存，正在同步课表…');
      const firstEnabled = res.configs.find((c) => c.enabled)?.stage;
      const nextStage = firstEnabled ?? stage;
      await refreshStages(nextStage);
      // 自动同步启用的阶段，让新保存的课表立刻出现在界面上
      const targets = res.configs.filter((c) => c.enabled && c.stage);
      const results: string[] = [];
      for (const s of targets) {
        try {
          const syncRes = await api.post<{ status: string; message?: string }>(
            '/renewal/analytics/winter-schedule/sync',
            { stage: s.stage },
          );
          results.push(syncRes.message || s.name + (syncRes.status === 'succeeded' ? ' 同步成功' : ' 同步失败'));
        } catch (err) {
          results.push(s.name + '：' + (err instanceof Error ? err.message : '同步失败'));
        }
      }
      setConfigMsg(results.length > 0 ? '配置已保存并同步：' + results.join('；') : '配置已保存');
      await load(nextStage);
    } catch (err) {
      setConfigMsg(err instanceof Error ? err.message : '保存配置失败');
    } finally {
      setSavingConfig(false);
    }
  }
  async function loadSheets(index: number) {
    const cfg = configDraft[index];
    if (!cfg) return;
    let fileId = cfg.fileId?.trim();
    try {
      setLoadingSheets(cfg.stage || String(index));
      if (!fileId && cfg.docUrl?.trim()) {
        const resolved = await api.post<{ fileId: string }>('/renewal/analytics/winter-schedule/resolve-file-id', {
          url: cfg.docUrl.trim(),
        });
        fileId = resolved.fileId;
        setConfigDraft((list) => list.map((c, j) => (j === index ? { ...c, fileId: resolved.fileId } : c)));
      }
      if (!fileId) {
        setConfigMsg('请先填写文档链接或 file_id');
        return;
      }
      const res = await api.get<{ sheets: SheetInfo[]; suggestedSheetId?: number }>(
        '/renewal/analytics/winter-schedule/sheets?fileId=' + encodeURIComponent(fileId),
      );
      setSheetOptions((prev) => ({ ...prev, [cfg.stage || String(index)]: res.sheets }));
      if (res.suggestedSheetId != null) {
        setConfigDraft((list) =>
          list.map((c, j) => (j === index ? { ...c, sheetId: res.suggestedSheetId as number } : c)),
        );
      }
      setConfigMsg('已读取子表：' + res.sheets.map((s) => s.sheetName).join('、'));
    } catch (err) {
      setConfigMsg(err instanceof Error ? err.message : '读取子表失败');
    } finally {
      setLoadingSheets(null);
    }
  }
  async function syncWinter() {
    if (syncing) return;
    setSyncing(true);
    setSyncMsg(null);
    try {
      const stages = stageConfigs.length > 0 ? stageConfigs.filter((c) => c.enabled) : [];
      const targets = stages.length > 0 ? stages : [{ stage: 'winter', name: '寒假课表' }];
      const results: string[] = [];
      for (const s of targets) {
        const res = await api.post<{
          status: string;
          rows: number;
          teachers: number;
          students: number;
          message: string;
        }>('/renewal/analytics/winter-schedule/sync', { stage: s.stage });
        if (res.status === 'succeeded') {
          results.push(res.message || s.name + ' 同步成功');
        } else {
          results.push((res.message ?? res.status) || s.name + ' 同步失败');
        }
      }
      setSyncMsg(results.join('；'));
      await load();
    } catch (err) {
      setSyncMsg(err instanceof Error ? err.message : '同步失败，请检查本机 kdocs-cli 认证');
    } finally {
      setSyncing(false);
    }
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [stagesRes, cfgRes] = await Promise.all([
          api.get<{ stages: StageInfo[] }>('/renewal/analytics/winter-schedule/stages'),
          api.get<ConfigResponse>('/renewal/analytics/winter-schedule/config'),
        ]);
        if (!alive) return;
        if (cfgRes.configs.length > 0) setStageConfigs(cfgRes.configs);
        if (stagesRes.stages.length > 0) {
          setStages(stagesRes.stages);
          setStage((prev) => (stagesRes.stages.some((s) => s.stage === prev) ? prev : stagesRes.stages[0].stage));
        }
      } catch {
        /* stages/config 拉取失败不阻断主列表 */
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
        if (isAdmin && active?.docUrl) setDocUrl(active.docUrl);
        else setDocUrl('');
      } catch {
        /* 配置拉取失败不影响主列表 */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, isAdmin]);

  const groups = useMemo(() => {
    const fromGrid = grid ? grid.teachers.map((t) => t.group || t.subject) : [];
    return Array.from(new Set(fromGrid.filter(Boolean))).sort();
  }, [grid]);
  const teachers = useMemo(() => {
    if (grid && grid.teachers.length > 0) {
      return Array.from(new Set(grid.teachers.map((t) => t.teacher))).sort();
    }
    return Array.from(new Set(rows.map((r) => r.teacher))).sort();
  }, [rows, grid]);

  const filteredGridTeachers = useMemo(() => {
    if (!grid) return [];
    const q = search.trim().toLowerCase();
    return grid.teachers.filter((t) => {
      if (group && (t.group || t.subject) !== group) return false;
      if (teacher && t.teacher !== teacher) return false;
      if (q) {
        const inTeacher = t.teacher.toLowerCase().includes(q);
        const inCells = t.slots.some((s) => s.cells.some((c) => c.toLowerCase().includes(q)));
        const inStudents = t.students.some((s) => s.name.toLowerCase().includes(q));
        if (!inTeacher && !inCells && !inStudents) return false;
      }
      return true;
    });
  }, [grid, group, teacher, search]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (teacher && r.teacher !== teacher) return false;
      if (search) {
        const q = search.trim().toLowerCase();
        if (!r.student.toLowerCase().includes(q) && !r.teacher.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [rows, teacher, search]);

  const exportCsv = () => {
    const columns: CsvColumn<ScheduleRow>[] = [
      { label: '老师', value: (r) => r.teacher },
      { label: '科目', value: (r) => r.subject },
      { label: '学生', value: (r) => r.student },
      { label: '时段', value: (r) => r.timeSlot ?? '' },
      { label: '班型', value: (r) => r.classType ?? '' },
      { label: '阶段', value: (r) => r.stage },
    ];
    if (grid && filteredGridTeachers.length > 0) {
      const exportRows: ScheduleRow[] = [];
      for (const t of filteredGridTeachers) {
        for (const slot of t.slots) {
          const idxs = shownDatesForExport(grid, slot, t);
          for (const idx of idxs) {
            const cell = slot.cells[idx] ?? '';
            if (!cell) continue;
            exportRows.push({
              teacher: t.teacher,
              subject: t.group || t.subject,
              student: cell,
              timeSlot: slot.weekendTime ? slot.time + ' / 周末 ' + slot.weekendTime : slot.time,
              classType: slot.courseType || undefined,
              stage: grid.stageLabels?.[idx] ?? '',
            });
          }
        }
      }
      downloadCsv('课表-' + stage, columns, exportRows);
      return;
    }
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
            <h1 className="text-2xl font-bold tracking-tight heading-gradient">课表</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">
              由金山文档课表同步而来（{stages.map((s) => s.name).join('、') || '各阶段'}）。
              {fetchedAt ? '最近同步：' + fetchedAt : '尚未同步课表，点击上方「同步课表」拉取最新金山文档。'}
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
              {isAdmin && docUrl && (
                <a
                  href={docUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> 打开原文档
                </a>
              )}
              {syncMsg && <span className="text-xs text-slate-500">{syncMsg}</span>}
              <button
                type="button"
                onClick={() => void syncWinter()}
                disabled={syncing}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" /> {syncing ? '同步中…' : '同步课表'}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={openConfig}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Settings className="h-3.5 w-3.5" /> 管理配置
                </button>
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
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-900"
            >
              <option value="">全部科组</option>
              {groups.map((s) => (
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
              {grid
                ? '共 ' + filteredGridTeachers.length + ' 位老师 · ' + grid.dates.length + ' 天'
                : '共 ' + filtered.length + ' 条'}
            </span>
            {grid && (grid.managers?.length ?? 0) > 0 && (
              <span className="ml-auto flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="text-slate-400">学管配色</span>
                {(grid.managers ?? []).map((m) => (
                  <span
                    key={m.manager}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white/70 px-1.5 py-0.5 dark:border-slate-700 dark:bg-slate-800/60"
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.css }} aria-hidden />
                    {m.manager}
                  </span>
                ))}
              </span>
            )}
          </div>
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">加载中…</div>
          ) : error ? (
            <div className="py-16 text-center text-sm text-rose-600">{error}</div>
          ) : grid && grid.teachers.length > 0 ? (
            <div className="mt-4 space-y-6">
              {filteredGridTeachers.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">没有匹配的老师</div>
              ) : (
                filteredGridTeachers.map((t) => <GridTeacherCard key={t.teacher} teacher={t} grid={grid} />)
              )}
              {grid.groupClasses && grid.groupClasses.length > 0 && (
                <GroupClassSection groupClasses={grid.groupClasses} search={search} group={group} teacher={teacher} />
              )}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500">暂无课表数据</div>
          ) : (
            <div className="py-16 text-center text-sm text-slate-500">课表尚未按原表结构解析，请重新同步</div>
          )}
        </CardBody>
      </Card>
      <Modal open={showConfig} onClose={() => setShowConfig(false)} title="课表阶段配置">
        <div className="space-y-3">
          <p className="text-xs text-slate-500">
            每个阶段对应一张金山课表，配置保存在本账号下（换设备也会记住）。file_id
            可留空，填文档链接即可，保存后会自动解析并同步。阶段标识用于区分多张课表（如
            winter_2027、autumn_2027），各阶段数据独立保存。
          </p>
          <div className="space-y-2">
            {configDraft.map((cfg, i) => (
              <div key={cfg.stage} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="text-xs text-slate-600 dark:text-slate-300">
                    阶段标识
                    <input
                      type="text"
                      value={cfg.stage}
                      onChange={(e) => {
                        const next = configDraft.map((c, j) => (j === i ? { ...c, stage: e.target.value } : c));
                        setConfigDraft(next);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                    />
                  </label>
                  <label className="text-xs text-slate-600 dark:text-slate-300">
                    名称
                    <input
                      type="text"
                      value={cfg.name}
                      onChange={(e) => {
                        const next = configDraft.map((c, j) => (j === i ? { ...c, name: e.target.value } : c));
                        setConfigDraft(next);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                    />
                  </label>
                  <label className="text-xs text-slate-600 dark:text-slate-300 sm:col-span-2">
                    文档链接
                    <input
                      type="text"
                      value={cfg.docUrl ?? ''}
                      placeholder="粘贴金山文档链接，保存后自动解析并同步"
                      onChange={(e) => {
                        const next = configDraft.map((c, j) => (j === i ? { ...c, docUrl: e.target.value } : c));
                        setConfigDraft(next);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                    />
                  </label>
                  <label className="text-xs text-slate-600 dark:text-slate-300">
                    课表子表
                    <div className="mt-1 flex gap-2">
                      {sheetOptions[cfg.stage || String(i)] && sheetOptions[cfg.stage || String(i)].length > 0 ? (
                        <select
                          value={
                            sheetOptions[cfg.stage || String(i)].some((s) => s.sheetId === cfg.sheetId)
                              ? cfg.sheetId
                              : 0
                          }
                          onChange={(e) => {
                            const next = configDraft.map((c, j) =>
                              j === i ? { ...c, sheetId: Number(e.target.value) } : c,
                            );
                            setConfigDraft(next);
                          }}
                          className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                        >
                          <option value={0}>自动识别课表子表</option>
                          {sheetOptions[cfg.stage || String(i)].map((s) => (
                            <option key={s.sheetId} value={s.sheetId}>
                              {s.sheetName}
                              {s.isSchedule ? '（课表）' : ''}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          min={0}
                          value={cfg.sheetId}
                          title="0 表示自动识别课表子表"
                          onChange={(e) => {
                            const next = configDraft.map((c, j) =>
                              j === i ? { ...c, sheetId: Number(e.target.value) } : c,
                            );
                            setConfigDraft(next);
                          }}
                          className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => void loadSheets(i)}
                        disabled={loadingSheets === (cfg.stage || String(i))}
                        title="根据文档链接读取线上子表列表"
                        className="shrink-0 rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        {loadingSheets === (cfg.stage || String(i)) ? '读取中…' : '读取子表'}
                      </button>
                    </div>
                    {cfg.fileId && <p className="mt-1 truncate text-[10px] text-slate-400">file_id：{cfg.fileId}</p>}
                  </label>
                </div>
                <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={cfg.enabled}
                    onChange={(e) => {
                      const next = configDraft.map((c, j) => (j === i ? { ...c, enabled: e.target.checked } : c));
                      setConfigDraft(next);
                    }}
                  />
                  启用该阶段
                </label>
              </div>
            ))}
          </div>
          {configMsg && <p className="text-xs text-slate-500">{configMsg}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowConfig(false)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              关闭
            </button>
            <button
              type="button"
              onClick={() => {
                const next = [...configDraft, { stage: '', name: '', fileId: '', sheetId: 0, enabled: true }];
                setConfigDraft(next);
              }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              新增阶段
            </button>
            <button
              type="button"
              onClick={() => void saveConfigs()}
              disabled={savingConfig}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
            >
              {savingConfig ? '保存中…' : '保存配置'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function managerOfColor(color: string | undefined, grid: ScheduleGrid): string {
  if (!color) return '';
  const hit = (grid.managers ?? []).find((m) => m.css.toLowerCase() === color.toLowerCase());
  return hit ? ' · 学管：' + hit.manager : '';
}

/** 小组课分区：原表独立子表里的班型 + 老师 + 时间 + 学生名单。 */
function GroupClassSection({
  groupClasses,
  search,
  group,
  teacher,
}: {
  groupClasses: GroupClass[];
  search: string;
  group: string;
  teacher: string;
}) {
  const q = search.trim().toLowerCase();
  const shown = groupClasses.filter((c) => {
    if (teacher && c.teacher !== teacher) return false;
    if (group && !(c.name || '').includes(group)) return false;
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.teacher.toLowerCase().includes(q) ||
      (c.room ?? '').toLowerCase().includes(q) ||
      c.students.some((s) => s.toLowerCase().includes(q))
    );
  });
  if (shown.length === 0) return null;
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white/70 shadow-sm dark:border-slate-700 dark:bg-slate-900/60">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/50">
        <span className="rounded-lg bg-violet-600 px-2 py-0.5 text-xs font-semibold text-white">小组课</span>
        <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{shown.length} 个班型</span>
        <span className="text-xs text-slate-500">来自原表「小组课」子表</span>
      </div>
      <div className="overflow-x-auto p-4">
        <table className="w-full min-w-[720px] border-collapse text-xs" aria-label="小组课安排">
          <thead>
            <tr className="bg-slate-50/70 dark:bg-slate-800/50">
              {['年级', '班型', '老师', '上课日期', '上课时间', '课室', '学生'].map((h) => (
                <th
                  key={h}
                  className="border border-slate-200 px-2 py-1.5 text-left font-semibold text-slate-500 dark:border-slate-700 dark:text-slate-300"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((c, i) => (
              <tr key={c.name + i}>
                <td className="border border-slate-200 px-2 py-1.5 dark:border-slate-700">{c.grade ?? ''}</td>
                <td className="border border-slate-200 px-2 py-1.5 font-medium text-violet-700 dark:border-slate-700 dark:text-violet-200">
                  {c.name}
                </td>
                <td className="border border-slate-200 px-2 py-1.5 dark:border-slate-700">{c.teacher}</td>
                <td className="border border-slate-200 px-2 py-1.5 dark:border-slate-700">{c.date ?? ''}</td>
                <td className="border border-slate-200 px-2 py-1.5 dark:border-slate-700">{c.time ?? ''}</td>
                <td className="border border-slate-200 px-2 py-1.5 dark:border-slate-700">{c.room ?? ''}</td>
                <td className="border border-slate-200 px-2 py-1.5 dark:border-slate-700">
                  {c.students.length > 0 ? c.students.join('、') : <span className="text-slate-400">暂无学生</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 小组课命名：1-提高 / 2-基础，以及带科目的 1-物理-提高 / 3-数学基础。 */
function isGroupClassName(text: string): boolean {
  return /^[一二三四五六七八九十0-9]+-(?:[\u4e00-\u9fa5]+-)?[\u4e00-\u9fa5]*(基础|提高)$/.test(
    String(text || '').trim(),
  );
}

/** 导出 CSV 时返回有课的日期列下标（全部日期轴）。 */
function shownDatesForExport(_grid: ScheduleGrid, slot: GridSlot, _teacher: GridTeacher): number[] {
  const out: number[] = [];
  for (let i = 0; i < slot.cells.length; i++) {
    if ((slot.cells[i] ?? '').trim()) out.push(i);
  }
  return out;
}

/** 单个老师块：左侧在读学生名单 + 右侧 时段 × 日期 二维课表。 */
function GridTeacherCard({ teacher, grid }: { teacher: GridTeacher; grid: ScheduleGrid }) {
  const { dates, weekdays, stageLabels } = grid;
  const [focusDate, setFocusDate] = useState<string>('');
  const focusIndex = focusDate ? dates.indexOf(focusDate) : -1;
  const totalDays = dates.length;
  // 日期轴按阶段/周分页（秋季表 154 天 / 22 段），避免一次铺开 150+ 列
  const stageRanges = useMemo(() => {
    const ranges: Array<{ label: string; from: number; to: number }> = [];
    for (let i = 0; i < totalDays; i++) {
      const label = (stageLabels?.[i] ?? '').trim() || '全部';
      const last = ranges[ranges.length - 1];
      if (last && last.label === label) last.to = i;
      else ranges.push({ label, from: i, to: i });
    }
    return ranges.length > 0 ? ranges : [{ label: '全部', from: 0, to: Math.max(0, totalDays - 1) }];
  }, [stageLabels, totalDays]);
  const [page, setPage] = useState<number>(0);
  const safePage = Math.min(Math.max(page, 0), Math.max(0, stageRanges.length - 1));
  const currentRange = focusIndex >= 0 ? null : stageRanges[safePage];
  const shownIdx = useMemo(() => {
    if (focusIndex >= 0) return [focusIndex];
    if (!currentRange) return dates.map((_, i) => i);
    return dates.map((_, i) => i).slice(currentRange.from, currentRange.to + 1);
  }, [currentRange, dates, focusIndex]);
  const pageTotal = totalDays;
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white/70 shadow-sm dark:border-slate-700 dark:bg-slate-900/60">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/50">
        {teacher.group && (
          <span className="rounded-lg bg-brand-600 px-2 py-0.5 text-xs font-semibold text-white">{teacher.group}</span>
        )}
        <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{teacher.teacher}</span>
        <span className="inline-flex items-center gap-1 text-xs text-slate-500">
          <Users className="h-3.5 w-3.5" /> {teacher.students.length} 名学生 · {teacher.sessions} 次课
        </span>
        <div className="ml-auto flex items-center gap-1 text-xs">
          <span className="text-slate-400">聚焦日期</span>
          <select
            value={focusDate}
            onChange={(e) => setFocusDate(e.target.value)}
            className="rounded-md border border-slate-300 px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900"
          >
            <option value="">全部 {pageTotal} 天</option>
            {dates.map((d, i) => (
              <option key={d} value={d}>
                {d} {weekdays[i] ?? ''}
              </option>
            ))}
          </select>
        </div>
      </div>
      {stageRanges.length > 1 && (
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50/40 px-4 py-2 text-xs dark:border-slate-700 dark:bg-slate-800/30">
          <button
            type="button"
            onClick={() => setPage(Math.max(0, safePage - 1))}
            disabled={safePage <= 0}
            className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 disabled:opacity-40 dark:border-slate-600 dark:text-slate-300"
          >
            上一段
          </button>
          <span className="text-slate-600 dark:text-slate-300">
            {stageRanges[safePage]?.label}（{safePage + 1}/{stageRanges.length} 段）
          </span>
          <button
            type="button"
            onClick={() => setPage(Math.min(stageRanges.length - 1, safePage + 1))}
            disabled={safePage >= stageRanges.length - 1}
            className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 disabled:opacity-40 dark:border-slate-600 dark:text-slate-300"
          >
            下一段
          </button>
          <span className="ml-auto text-slate-400">
            共 {pageTotal} 天 · {dates[0] ?? ''} ~ {dates[totalDays - 1] ?? ''}
          </span>
        </div>
      )}
      <div className="flex gap-4 overflow-x-auto p-4">
        {teacher.students.length > 0 && (
          <aside className="w-64 shrink-0">
            <div className="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">在读学生</div>
            <ul className="space-y-1">
              {teacher.students.map((s) => (
                <li
                  key={s.name}
                  className="flex items-center gap-1.5 rounded-lg bg-slate-50 px-2 py-1 text-xs dark:bg-slate-800/60"
                >
                  {s.isGroup && (
                    <span
                      className="shrink-0 rounded bg-violet-100 px-1 text-[10px] font-medium text-violet-700 dark:bg-violet-900/40 dark:text-violet-200"
                      title="小组课（1 对多）"
                    >
                      小组
                    </span>
                  )}
                  {s.managerColor && (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: s.managerColor }}
                      aria-hidden
                    />
                  )}
                  <span className="truncate font-medium text-slate-700 dark:text-slate-200">{s.name}</span>
                  <span className="flex shrink-0 items-baseline gap-1 text-[10px] text-slate-400">
                    {s.school && <span className="font-medium text-slate-500 dark:text-slate-300">{s.school}</span>}
                    {s.grade && <span>{s.grade}</span>}
                  </span>
                  {typeof s.sessions === 'number' && s.sessions > 0 && (
                    <span
                      className="ml-auto shrink-0 rounded bg-brand-50 px-1 text-[10px] font-medium text-brand-700 dark:bg-brand-900/30 dark:text-brand-200"
                      title={'排课 ' + s.sessions + ' 次'}
                    >
                      {s.sessions}次
                    </span>
                  )}
                  {s.manager && (
                    <span className="shrink-0 rounded bg-slate-200/70 px-1 text-[10px] text-slate-500 dark:bg-slate-700 dark:text-slate-300">
                      {s.manager}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </aside>
        )}
        <div className="min-w-0 flex-1">
          <table
            className="table-fixed border-collapse text-xs"
            style={{ width: 88 + shownIdx.length * 64 }}
            aria-label={teacher.teacher + ' 课表'}
          >
            <colgroup>
              <col className="w-[88px]" />
              {shownIdx.map((i) => (
                <col key={i} className="w-[64px]" />
              ))}
            </colgroup>
            <thead>
              <tr className="bg-slate-50/70 dark:bg-slate-800/50">
                <th className="sticky left-0 z-10 border border-slate-200 bg-slate-50/95 px-2 py-1.5 text-left font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800">
                  时间
                </th>
                {shownIdx.map((i) => (
                  <th
                    key={i}
                    className="border border-slate-200 px-1 py-1.5 text-center font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
                  >
                    <div>{dates[i]}</div>
                    <div className="text-[10px] text-slate-400">{weekdays[i] ?? ''}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {teacher.slots.map((slot) => (
                <tr key={slot.time}>
                  <th className="sticky left-0 z-10 h-11 w-[88px] border border-slate-200 bg-white/95 px-1.5 py-1 text-left align-middle font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900">
                    <div className="truncate">{slot.time}</div>
                    {slot.weekendTime && (
                      <div className="truncate text-[10px] font-normal text-slate-400">周末 {slot.weekendTime}</div>
                    )}
                  </th>
                  {shownIdx.map((i) => {
                    const cell = slot.cells[i] ?? '';
                    const isGroupCell = isGroupClassName(cell);
                    return (
                      <td
                        key={i}
                        title={
                          cell
                            ? cell +
                              managerOfColor(slot.cellColors?.[i], grid) +
                              (slot.courseType ? ' · ' + slot.courseType : '')
                            : slot.courseType || undefined
                        }
                        className={
                          'h-11 w-[64px] max-w-[64px] overflow-hidden border border-slate-200 px-1 py-0.5 text-center align-middle text-[11px] leading-tight dark:border-slate-700 ' +
                          (isGroupCell
                            ? 'bg-violet-50 font-medium text-violet-700 dark:bg-violet-900/30 dark:text-violet-200'
                            : cell
                              ? slot.cellColors?.[i]
                                ? 'font-medium text-slate-800'
                                : 'bg-brand-50/70 font-medium text-brand-700 dark:bg-brand-900/20 dark:text-brand-200'
                              : 'text-slate-300 dark:text-slate-600')
                        }
                        style={cell && slot.cellColors?.[i] ? { backgroundColor: slot.cellColors[i] } : undefined}
                      >
                        <span className="block truncate">{cell || '·'}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

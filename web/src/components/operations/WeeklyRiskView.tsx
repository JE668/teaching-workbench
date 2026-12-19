import { useEffect, useMemo, useState } from 'react';
import { Card, CardBody } from '../ui/Card';
import { BiStat } from '../renewal/bi/BiCharts';
import { downloadCsv, type CsvColumn } from '../../lib/exportCsv';
import { fetchWeeklyRisk, type WeeklyRiskBoard, type WeeklyRiskStudent } from '../../lib/weeklyRisk';

function stamp(value: string | null): string {
  if (!value) return '—';
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return value;
  // BI 快照时间是 UTC；这里统一按北京时间展示，避免周末/周一凌晨看错日期。
  return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

function actionHint(student: WeeklyRiskStudent): string {
  return student.statusFlag === '结课'
    ? '核实结课状态，本周内完成课时处理'
    : '核实是否漏排课，或本周内确认结课/补排';
}

export const WEEKLY_RISK_COLUMNS: CsvColumn<WeeklyRiskStudent>[] = [
  { label: '学生姓名', value: row => row.studentName },
  { label: '学生ID', value: row => row.studentId },
  { label: '年级', value: row => row.grade },
  { label: '上周状态', value: row => row.statusFlag },
  { label: '学管师', value: row => row.manager },
  { label: '学管师工号', value: row => row.managerNo },
  { label: '上周涉及科目', value: row => row.subjects.join('、') },
  { label: '涉及任课老师', value: row => row.teachers.join('、') },
  { label: '产品类型', value: row => row.productTypes.join('、') },
  { label: '分母来源', value: row => row.sources.map(s => s === 'student' ? '单位周平均' : '单科周平均').join('、') },
  { label: '建议动作', value: row => actionHint(row) },
];

export default function WeeklyRiskView({ refreshKey = 0 }: { refreshKey?: number }) {
  const [board, setBoard] = useState<WeeklyRiskBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [manager, setManager] = useState('全部');
  const [status, setStatus] = useState('全部');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fetchWeeklyRisk()
      .then(next => { if (alive) setBoard(next); })
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : '周均无排课名单加载失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [refreshKey, tick]);

  const statusOptions = useMemo(() => {
    const unique = Array.from(new Set((board?.riskStudents ?? []).map(row => row.statusFlag || '未知状态')));
    return unique.sort((a, b) => a === '在读' ? -1 : b === '在读' ? 1 : a.localeCompare(b, 'zh-CN'));
  }, [board]);

  if (!board) {
    if (error) {
      return (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-900/50 dark:bg-red-900/20" role="alert">
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          <button type="button" onClick={() => setTick(v => v + 1)} className="mt-2 text-xs font-medium text-red-700 underline dark:text-red-300">重试</button>
        </div>
      );
    }
    return <div className="py-16 text-center text-sm text-slate-400 dark:text-slate-500" role="status">正在读取上周周均分母与本周排课…</div>;
  }

  const week = board.week;
  const actionableManagers = board.byManager.filter(row => row.riskCount > 0);
  const q = query.trim().toLowerCase();
  const visible = board.riskStudents.filter(row => {
    if (manager !== '全部' && (row.manager || '未匹配学管') !== manager) return false;
    if (status !== '全部' && (row.statusFlag || '未知状态') !== status) return false;
    if (!q) return true;
    return [row.studentName, row.studentId, row.grade, row.manager, row.managerNo, row.statusFlag, ...row.subjects, ...row.teachers, ...row.productTypes]
      .filter(Boolean).join(' ').toLowerCase().includes(q);
  });
  const filtering = manager !== '全部' || status !== '全部' || q !== '';
  const managerCount = new Map(board.byManager.map(row => [row.manager, row]));
  const clearFilters = () => { setManager('全部'); setStatus('全部'); setQuery(''); };

  return (
    <div className="space-y-4">
      <Card>
        <CardBody>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">周均无排课名单</h2>
              <p className="mt-1 max-w-4xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                名单每周一 0 点后随新一期周均明细更新。上周在单科/单位周平均明细里的学生，若本周排课快照查不到正课时记录，就会出现在这里；请在周日 24:00 前核实并完成课时处理（如结课或补排课），避免名单进入下一轮分母却没有课时。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setTick(v => v + 1)} disabled={loading} className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
                {loading ? '读取中…' : '重新读取名单'}
              </button>
            </div>
          </div>
          {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300">刷新失败：{error}（当前显示上一次读取的名单）</p>}
          {week && (
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span>上周分母：<b className="font-medium text-slate-700 dark:text-slate-200">{week.weekName}（{week.weekStart} ~ {week.weekEnd}）</b></span>
              <span>对照本周排课：<b className="font-medium text-slate-700 dark:text-slate-200">{board.nextWeek.start} ~ {board.nextWeek.end}</b></span>
              <span>周均明细快照 {stamp(week.fetchedAt)} · 排课快照 {stamp(board.planSnapshotAt)}（北京时间）</span>
            </div>
          )}
        </CardBody>
      </Card>

      {board.status === 'waiting' ? (
        <Card>
          <CardBody>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-900/20">
              <p className="text-sm font-medium text-amber-800 dark:text-amber-200">名单暂未就绪</p>
              <p className="mt-1 text-xs leading-relaxed text-amber-700 dark:text-amber-300">{board.reason}</p>
              <p className="mt-2 text-[11px] leading-relaxed text-amber-700/80 dark:text-amber-300/80">点右上角「同步数据」会一起更新排课快照与已结算周的周均分母；本页不会拿未就绪的旧周名单充当本周行动清单。</p>
            </div>
          </CardBody>
        </Card>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <BiStat label="上周周均分母" value={board.denominatorStudents.toLocaleString('zh-CN') + ' 人'} tone="sky" hint={'两张明细按学生 ID 合并去重 · 单位 ' + (week?.studentRows ?? 0) + ' 行 / 单科 ' + (week?.subjectRows ?? 0) + ' 行'} />
            <BiStat label="本周已排课（分母内）" value={board.scheduledStudents.toLocaleString('zh-CN') + ' 人'} tone="emerald" hint={'本周排课快照共 ' + board.plannedStudents.toLocaleString('zh-CN') + ' 人'} />
            <BiStat label="本周无排课风险" value={board.riskStudents.length.toLocaleString('zh-CN') + ' 人'} tone="amber" hint="上周在分母、本周没有正课时排课记录" />
            <BiStat label="涉及学管" value={actionableManagers.length + ' 人'} tone="violet" hint="有待处理学生的学管人数" />
          </div>

          <Card>
            <CardBody>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">按学管分工</h3>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">点学管姓名只看 TA 名下学生；再次点击取消筛选</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" aria-pressed={manager === '全部'} onClick={() => setManager('全部')} className={manager === '全部' ? 'rounded-lg border border-brand-300 bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-200' : 'rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}>
                  全部学管 <span className="ml-1 tabular-nums opacity-70">{board.riskStudents.length}</span>
                </button>
                {actionableManagers.map(row => (
                  <button key={row.manager} type="button" aria-pressed={manager === row.manager} title={'上周分母 ' + row.denominatorStudents + ' 人，本周无排课 ' + row.riskCount + ' 人'} onClick={() => setManager(manager === row.manager ? '全部' : row.manager)} className={manager === row.manager ? 'rounded-lg border border-brand-300 bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-200' : 'rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}>
                    {row.manager} <span className="ml-1 font-semibold tabular-nums text-amber-700 dark:text-amber-300">{row.riskCount}</span>
                    <span className="ml-1 text-[10px] text-slate-400">待处理</span>
                  </button>
                ))}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">本周需要处理的学生</h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">筛出 {visible.length} / 共 {board.riskStudents.length} 人{managerCount.has(manager) ? ' · 当前学管上周分母 ' + managerCount.get(manager)!.denominatorStudents + ' 人' : ''}</p>
                </div>
                <button type="button" onClick={() => downloadCsv('周均无排课名单-' + board.nextWeek.start + '-至-' + board.nextWeek.end, WEEKLY_RISK_COLUMNS, visible)} disabled={visible.length === 0} className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
                  {filtering ? '导出筛选结果（' + visible.length + ' 人）' : '导出本周名单（' + visible.length + ' 人）'}
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索学生、学生 ID、学管、科目或老师" aria-label="搜索无排课名单" className="min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 placeholder:text-slate-400 focus:border-brand-400 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" />
                <button type="button" aria-pressed={status === '全部'} onClick={() => setStatus('全部')} className={status === '全部' ? 'rounded-full bg-slate-800 px-3 py-1 text-[11px] font-medium text-white dark:bg-slate-200 dark:text-slate-900' : 'rounded-full border border-slate-200 px-3 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300'}>全部状态（{board.riskStudents.length}）</button>
                {statusOptions.map(flag => (
                  <button key={flag} type="button" aria-pressed={status === flag} onClick={() => setStatus(status === flag ? '全部' : flag)} className={status === flag ? 'rounded-full bg-slate-800 px-3 py-1 text-[11px] font-medium text-white dark:bg-slate-200 dark:text-slate-900' : 'rounded-full border border-slate-200 px-3 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300'}>
                    {flag}（{board.riskStudents.filter(row => (row.statusFlag || '未知状态') === flag).length}）
                  </button>
                ))}
                {filtering && <button type="button" onClick={clearFilters} className="text-[11px] font-medium text-brand-600 hover:underline dark:text-brand-300">清空筛选</button>}
              </div>

              <div className="mt-3 overflow-x-auto rounded-xl border border-slate-100 dark:border-slate-800">
                <table className="w-full min-w-[980px] text-left text-xs" aria-label="本周未排课学生名单">
                  <thead className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-900/80 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-medium">学生</th>
                      <th className="px-3 py-2 font-medium">年级</th>
                      <th className="px-3 py-2 font-medium">学管师</th>
                      <th className="px-3 py-2 font-medium">上周状态</th>
                      <th className="px-3 py-2 font-medium">产品类型</th>
                      <th className="px-3 py-2 font-medium">上周在分母的科目</th>
                      <th className="px-3 py-2 font-medium">涉及任课老师</th>
                      <th className="px-3 py-2 font-medium">本周排课</th>
                      <th className="px-3 py-2 font-medium">建议动作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(row => (
                      <tr key={row.studentId} className="border-t border-slate-100 align-top text-slate-600 dark:border-slate-800 dark:text-slate-300">
                        <td className="px-3 py-2"><div className="font-medium text-slate-800 dark:text-slate-100">{row.studentName}</div><div className="mt-0.5 font-mono text-[10px] text-slate-400">{row.studentId}</div></td>
                        <td className="whitespace-nowrap px-3 py-2">{row.grade || '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2"><div>{row.manager || '未匹配学管'}</div>{row.managerNo && <div className="mt-0.5 text-[10px] text-slate-400">{row.managerNo}</div>}</td>
                        <td className="whitespace-nowrap px-3 py-2"><span className={row.statusFlag === '在读' ? 'rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : row.statusFlag === '结课' ? 'rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300' : 'rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-300'}>{row.statusFlag || '未标注'}</span></td>
                        <td className="px-3 py-2"><div className="flex flex-wrap gap-1">{row.productTypes.length > 0 ? row.productTypes.map(item => <span key={item} className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-700 dark:bg-sky-900/30 dark:text-sky-300">{item}</span>) : '—'}</div></td>
                        <td className="px-3 py-2"><div className="flex flex-wrap gap-1">{row.subjects.length > 0 ? row.subjects.map(item => <span key={item} className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] text-violet-700 dark:bg-violet-900/30 dark:text-violet-300">{item}</span>) : '—'}</div></td>
                        <td className="px-3 py-2">{row.teachers.length > 0 ? row.teachers.join('、') : '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2"><span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">未排课</span></td>
                        <td className="min-w-[160px] px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">{actionHint(row)}</td>
                      </tr>
                    ))}
                    {visible.length === 0 && (
                      <tr><td colSpan={9} className="px-3 py-8 text-center text-sm text-slate-400 dark:text-slate-500">{board.riskStudents.length === 0 ? '上周周均分母里的学生，本周排课快照里都有正课时记录。' : '没有符合当前筛选条件的学生。'}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">口径：{board.note} 同一学生可能同时出现在单位周平均（学生级）与单科周平均（学生×科目级），名单按学生 ID 合并去重；只认本周排课快照中计划课时或课次数大于 0 的记录，不拿姓名匹配，也不把已结课学生自动排除。周均明细来源：BI {week?.weekName || ''}；排课快照读本地库，本页不重新请求 BI。</p>
            </CardBody>
          </Card>
        </>
      )}
    </div>
  );
}

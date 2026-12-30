import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  Save,
  Sparkles,
  Download,
  Plus,
  GraduationCap,
  Star,
  FileText,
  ClipboardList,
  Pencil,
} from 'lucide-react';
import { api } from '../api/client';
import { validatePayload } from '../lib/validation';
import { observationCreateSchema } from '@shared/schemas.js';
import { useObservationDraftSync, ObservationDraftPayload } from '../hooks/useObservationDraftSync';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import {
  Observation,
  Teacher,
  LESSON_TYPES,
  OVERALL_GRADES,
  OBSERVATION_STATUS,
  SUBJECTS,
  ObservationV2Item,
} from '../types/index';
import {
  OBSERVATION_V2_BLOCKS,
  OBSERVATION_V2_FULL_TOTAL,
  emptyObservationV2Items,
  clampScore,
  totalScore,
  hasAnyScore,
  formatObservationReportV2,
  parseObservationReportV2,
  normalizeObservationV2Items,
} from '@shared/observationV2.js';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input, Select, Textarea } from '../components/ui/Field';
import { useToast } from '../components/ui/Toast';
import { VoiceButton } from '../components/ui/VoiceButton';
import { copyText, saveBlob, relativeTime, localNowISO } from '../lib/utils';
import { buildReportFilename } from '../lib/observation';

const NEW = '__new__';
const DEFAULT_CAMPUS = '小榄龙山学习中心';

/** 基本信息（不含评分结构）。评分结构单独存，因为它是一个数组，不能塞进表单键值 */
interface BasicForm {
  teacherSel: string;
  newTeacherName: string;
  topic: string;
  lessonType: string;
  observedAt: string;
  grade: string;
  subject: string;
  subjectGroup: string;
  campus: string;
  studentName: string;
  classNotes: string;
  overallGrade: string;
  status: string;
  teacherReply: string;
}

const emptyForm = (): BasicForm => ({
  teacherSel: '',
  newTeacherName: '',
  topic: '',
  lessonType: 'new',
  observedAt: '',
  grade: '',
  subject: '',
  subjectGroup: '',
  campus: DEFAULT_CAMPUS,
  studentName: '',
  classNotes: '',
  overallGrade: '',
  status: 'draft',
  teacherReply: '',
});

/** 显示名以「选中的老师」为准；只有新建或未关联的老记录才用手填名 */
function teacherNameOf(form: Pick<BasicForm, 'teacherSel' | 'newTeacherName'>, teachers: Teacher[]): string {
  if (form.teacherSel === NEW) return form.newTeacherName;
  if (form.teacherSel) return teachers.find((t) => String(t.id) === form.teacherSel)?.name ?? '';
  return form.newTeacherName;
}

/** 各等级对 AI 内容口径的影响（与 v1 一致，让用户生成前就知道代价） */
const GRADE_HINTS: Record<string, string> = {
  excellent: '亮点为主，优化点 1 点',
  good: '亮点与不足大体平衡',
  pass: '优化点 2-3 点，建议要落地',
  needs_work: '直指问题，建议具体充分',
};

/** 总分对应等级（只用于页面配色，不写库：等级仍以用户选的那格为准） */
function toneOf(total: number): { text: string; ring: string; bar: string; label: string } {
  if (total >= 90)
    return {
      text: 'text-emerald-600 dark:text-emerald-400',
      ring: 'ring-emerald-200 dark:ring-emerald-900/60',
      bar: 'bg-emerald-500',
      label: '优秀',
    };
  if (total >= 80)
    return {
      text: 'text-sky-600 dark:text-sky-400',
      ring: 'ring-sky-200 dark:ring-sky-900/60',
      bar: 'bg-sky-500',
      label: '良好',
    };
  if (total >= 70)
    return {
      text: 'text-amber-600 dark:text-amber-400',
      ring: 'ring-amber-200 dark:ring-amber-900/60',
      bar: 'bg-amber-500',
      label: '合格',
    };
  return {
    text: 'text-rose-600 dark:text-rose-400',
    ring: 'ring-rose-200 dark:ring-rose-900/60',
    bar: 'bg-rose-500',
    label: '有待提高',
  };
}

/**
 * 听评课表 v2 编辑页（A4 横向 13 行新表）。
 *
 * 与 v1 页面的关系：数据结构不同，所以是独立页面而不是开关 —— v1 是「8 项各一句话」，
 * v2 是「8 个板块打分 + 8 条得分依据 + 亮点/待优化两块长文本」，两套字段没法共用一个表单。
 *
 * 唯一事实源是结构化状态（items / highlight / optimize）：
 * 存库时用它拼出报告正文，导出 Word 时后端也从同一份结构取分数，
 * 于是「页面显示的分数」和「纸上印的分数」不可能不一致。
 */
export default function ObservationV2Edit() {
  const { id } = useParams();
  const parsedId = id ? parseInt(id, 10) : NaN;
  const recordId = Number.isFinite(parsedId) ? parsedId : null;
  const navigate = useNavigate();
  const toast = useToast();

  const [localId, setLocalId] = useState<number | null>(null);
  const isNew = recordId === null && localId === null;

  const [loading, setLoading] = useState(!isNew);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [form, setForm] = useState<BasicForm>(emptyForm);
  const [items, setItems] = useState<ObservationV2Item[]>(emptyObservationV2Items);
  const [highlight, setHighlight] = useState('');
  const [optimize, setOptimize] = useState('');
  const [reportAt, setReportAt] = useState<string | null>(null);
  /**
   * 正文手工改写（null = 仍由结构化内容派生）。
   *
   * 为什么需要这一层：结构化打分只能表达「8 条得分依据 + 两块长文本」，
   * 老师要写一段通顺的整篇评语时无从下手；而 AI 生成的那份正文又只读。
   * 一旦用户手里有一份改过的正文，它就是事实源 —— 存库、复制、导出 Word
   * 都用它，直到用户回头改分数/依据（那时结构才是最新的，正文按结构重建）。
   */
  const [reportDraft, setReportDraft] = useState<string | null>(null);
  const [editingReport, setEditingReport] = useState(false);

  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [rawStream, setRawStream] = useState('');
  const generatingRef = useRef(false);
  /** 结构里有没有内容：评价"能不能导出 Word"的唯一判据 */
  const filled = useMemo(
    () => hasAnyScore(items) || highlight.trim().length > 0 || optimize.trim().length > 0,
    [items, highlight, optimize],
  );
  const total = totalScore(items);
  const tone = toneOf(total);

  useUnsavedGuard(saving || generating);

  const skipLoadRef = useRef(false);

  const targetId = recordId ?? localId;

  /** 正文默认由结构派生；用户手工改过之后以 reportDraft 为准 */
  const derivedReport = useMemo(
    () => formatObservationReportV2({ items, highlight, optimize }),
    [items, highlight, optimize],
  );
  const report = reportDraft ?? derivedReport;

  /** 改了结构化字段，手工正文就过期了：丢掉草稿，让正文重新按结构生成 */
  const dropReportDraft = useCallback(() => {
    setReportDraft((prev) => (prev === null ? prev : null));
  }, []);

  const draftPayload: ObservationDraftPayload = {
    form: { ...form, v2Items: items, highlight, optimize },
    report,
    reportAt,
  };

  const applyRemote = useCallback((remote: ObservationDraftPayload, skipFields: string[]) => {
    if (remote.form) {
      setForm((prev) => {
        const next = { ...prev };
        Object.keys(remote.form).forEach((k) => {
          if (!skipFields.includes(k) && k !== 'v2Items' && k !== 'highlight' && k !== 'optimize') {
            (next as any)[k] = remote.form[k];
          }
        });
        return next;
      });
      if (!skipFields.includes('v2Items') && remote.form.v2Items) {
        setItems(normalizeObservationV2Items(remote.form.v2Items));
      }
      if (!skipFields.includes('highlight') && typeof remote.form.highlight === 'string') {
        setHighlight(remote.form.highlight);
      }
      if (!skipFields.includes('optimize') && typeof remote.form.optimize === 'string') {
        setOptimize(remote.form.optimize);
      }
    }
    if (skipFields.indexOf('reportAt') === -1) setReportAt(remote.reportAt);
  }, []);

  const {
    connected: syncConnected,
    peerCount,
    markLocalEdit,
    clearRemote,
  } = useObservationDraftSync({
    state: draftPayload,
    observationId: targetId ?? 0,
    applyRemote,
    paused: generating || saving || !targetId,
  });

  useEffect(() => {
    api
      .get('/teachers')
      .then((r) => setTeachers(r.teachers || []))
      .catch(() => {
        /* 老师列表失败不影响主流程 */
      });
  }, []);

  // 载入既有记录
  useEffect(() => {
    if (isNew) return;
    if (skipLoadRef.current) {
      skipLoadRef.current = false;
      return;
    }
    (async () => {
      try {
        const r = await api.get('/observations/' + recordId);
        const o = r.observation as Observation;
        setForm({
          teacherSel: o.teacherId ? String(o.teacherId) : '',
          // 有关联老师时，显示名一律按 teacherId 查老师表；把旧名字留在 newTeacherName 里
          // 会让「改了授课老师」之后界面和导出继续显示旧名（保存本身是成功的）。
          newTeacherName: !o.teacherId && o.teacherName && o.teacherName !== '—' ? o.teacherName : '',
          topic: o.topic,
          lessonType: o.lessonType,
          observedAt: o.observedAt || '',
          grade: o.grade || '',
          subject: o.subject || '',
          subjectGroup: o.subjectGroup || '',
          campus: o.campus || DEFAULT_CAMPUS,
          studentName: o.studentName || '',
          classNotes: o.classNotes || '',
          overallGrade: o.overallGrade || '',
          status: o.status || 'draft',
          teacherReply: o.teacherReply || '',
        });
        // 结构化得分优先；库里还没有分数（老记录 / 手改过正文）时从正文解析补一份
        const saved = normalizeObservationV2Items(o.scoreItems || []);
        const parsed = parseObservationReportV2(o.report || '');
        const loadedItems = hasAnyScore(saved) ? saved : parsed.items;
        setItems(loadedItems);
        setHighlight(parsed.highlight);
        setOptimize(parsed.optimize);
        // 库里那份正文如果和「按结构重新拼一遍」不一样，说明是人手改过的：
        // 直接沿用库里的文字，否则下次保存会把用户改的字覆盖回 AI 原文。
        const savedReport = (o.report || '').trim();
        const rebuilt = formatObservationReportV2({
          items: loadedItems,
          highlight: parsed.highlight,
          optimize: parsed.optimize,
        }).trim();
        setReportDraft(savedReport && savedReport !== rebuilt ? savedReport : null);
        setReportAt(o.reportAt || null);
      } catch (err: any) {
        toast.error('加载失败：' + err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [recordId]);

  /** 保存记录（新建 POST，已有 PUT），并把正文一并落库；返回记录 id */
  const save = async (): Promise<number> => {
    let teacherId: number | null = null;
    if (form.teacherSel === NEW && form.newTeacherName.trim()) {
      const t = await api.post('/teachers', { name: form.newTeacherName.trim() });
      teacherId = t.teacher.id;
      setTeachers((prev) => [...prev, t.teacher]);
    } else if (form.teacherSel && form.teacherSel !== NEW) {
      teacherId = Number(form.teacherSel);
    }

    const payload = {
      teacherId,
      topic: form.topic.trim(),
      lessonType: form.lessonType,
      observedAt: form.observedAt || null,
      grade: form.grade || null,
      subject: form.subject || null,
      level: null,
      studentName: form.studentName || null,
      classNotes: form.classNotes,
      overallGrade: form.overallGrade || null,
      status: form.status,
      teacherReply: form.teacherReply,
      formVersion: 'v2',
      campus: form.campus.trim() || null,
      subjectGroup: form.subjectGroup.trim() || null,
      scoreItems: items,
    };

    const existingId = recordId ?? localId;
    if (!existingId) {
      const checked = validatePayload(observationCreateSchema, payload);
      if (!checked.ok) throw new Error(checked.message);
    }

    const savedId = existingId
      ? (await api.put('/observations/' + existingId, payload)).observation.id
      : (await api.post('/observations', payload)).observation.id;
    if (!existingId) setLocalId(savedId);

    // 正文单独落库：Word 是后端按库里那份渲染的，不同步就会导出旧内容。
    // 手工改过的正文（reportDraft）也走这里，写进去的就是屏幕上那份文字。
    const finalReport = report.trim();
    if (finalReport) {
      await api.patch('/observations/' + savedId + '/report', { report: finalReport });
    } else {
      toast.warning('正文是空的，本次没有保存正文');
    }
    return savedId;
  };

  const handleSave = async () => {
    if (!form.topic.trim()) {
      toast.error('请填写课题');
      return;
    }
    setSaving(true);
    try {
      const tid = await save();
      if (targetId) clearRemote();
      toast.success(isNew ? '听课记录已保存' : '已保存');
      if (isNew) navigate('/observations-v2/' + tid, { replace: true });
    } catch (err: any) {
      toast.error('保存失败：' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    generatingRef.current = true;
    setRawStream('');
    try {
      const tid = await save();
      if (recordId === null) {
        skipLoadRef.current = true;
        navigate('/observations-v2/' + tid, { replace: true });
      }
      await api.streamPost(
        '/observations/' + tid + '/report/stream',
        { overallGrade: form.overallGrade || undefined },
        {
          onDelta: (text: string) => setRawStream((prev) => prev + text),
          onDone: (payload: any) => {
            // 后端已把 8 个板块分数解析成结构，直接用它回填打分表
            if (payload?.scoreItems) setItems(normalizeObservationV2Items(payload.scoreItems));
            const parsed = parseObservationReportV2(payload?.report || '');
            if (!payload?.scoreItems) setItems(parsed.items);
            setHighlight(parsed.highlight);
            setOptimize(parsed.optimize);
            // 新生成的内容就是最新的：丢掉上一版手工草稿，否则页面还停在旧文字上
            setReportDraft(null);
            setEditingReport(false);
            setReportAt(localNowISO());
            const grade = payload?.suggestedGrade || payload?.overallGrade;
            if (grade) setForm((f) => ({ ...f, overallGrade: f.overallGrade || grade }));
            setRawStream('');
            toast.success('评课内容已生成，分数和评语可直接改');
          },
          onError: (msg: string) => {
            setRawStream('');
            toast.error('生成失败：' + msg);
          },
        },
      );
    } catch (err: any) {
      setRawStream('');
      toast.error('生成失败：' + err.message);
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  };

  const downloadDocx = async () => {
    const existingId = recordId ?? localId;
    if (!existingId) return;
    if (!filled) {
      toast.error('还没有打分或评语，先填内容再导出');
      return;
    }
    setDownloading(true);
    try {
      await save(); // 先落库，导出的才是屏幕上的这份
      const { blob, filename } = await api.downloadFile('/observations/' + existingId + '/docx');
      const display = teacherNameOf(form, teachers);
      saveBlob(blob, /\.docx$/i.test(filename) ? filename : buildReportFilename(display, form.observedAt, 'docx'));
      toast.success('已导出 Word');
    } catch (err: any) {
      toast.error('导出 Word 失败：' + err.message);
    } finally {
      setDownloading(false);
    }
  };

  const set = (k: keyof BasicForm, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const setScore = (i: number, raw: string) => {
    markLocalEdit('v2Items');
    dropReportDraft();
    const full = OBSERVATION_V2_BLOCKS[i].full;
    setItems((prev) => prev.map((it, j) => (j === i ? { ...it, score: clampScore(raw, full) } : it)));
  };

  const setComment = (i: number, v: string) => {
    markLocalEdit('v2Items');
    dropReportDraft();
    setItems((prev) => prev.map((it, j) => (j === i ? { ...it, comment: v } : it)));
  };

  const teacherOptions = [
    ...teachers.map((t) => ({ value: String(t.id), label: t.subject ? t.name + ' · ' + t.subject : t.name })),
    { value: NEW, label: '＋ 新建老师' },
  ];

  const doCopy = async (text: string, label: string) => {
    const ok = await copyText(text);
    if (ok) {
      toast.success('已复制' + label);
    } else {
      toast.error('复制失败，请手动选择文本');
    }
  };

  const filledCount = items.filter((it) => typeof it.score === 'number').length;

  return (
    <div className="space-y-6 animate-fade-up">
      {/* 头部 */}
      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/observations-v2"
          className="rounded-lg p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">
            {isNew ? '新建听评课（新版表）' : '听评课详情（新版表）'}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            按评分表逐板块打分 · AI 生成得分依据与评语 · 导出 A4 横向听评课表
          </p>
        </div>
        {!isNew && targetId ? (
          <div className="flex items-center gap-1.5 text-xs">
            <span
              className={`inline-block h-2 w-2 rounded-full ${syncConnected ? 'bg-green-500' : 'bg-slate-300 dark:bg-slate-600'}`}
            />
            <span className="text-slate-500 dark:text-slate-400">
              {syncConnected ? (peerCount > 0 ? `已同步 · ${peerCount} 台设备在线` : '已同步') : '同步中…'}
            </span>
          </div>
        ) : null}
      </div>

      {loading ? (
        <Card>
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">加载中…</div>
        </Card>
      ) : (
        <>
          {/* ===== 表头信息 ===== */}
          <Card>
            <CardHeader
              title="表头信息"
              description="对应新表的表头四栏：校区 / 授课教师 / 学科 / 课程课型，以及科组、学生情况、课题、听课人"
              icon={<GraduationCap className="h-4 w-4" />}
            />
            <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
              <Input
                label="校区"
                value={form.campus}
                onChange={(e) => set('campus', e.target.value)}
                placeholder={DEFAULT_CAMPUS}
              />
              <Input
                label="科组"
                value={form.subjectGroup}
                onChange={(e) => set('subjectGroup', e.target.value)}
                placeholder="如：数学科组（选填）"
              />
              <div>
                <Select
                  label="授课教师"
                  value={form.teacherSel}
                  onChange={(e) => {
                    const next = e.target.value;
                    // 切到已有老师时清掉手填名，否则旧名字会压住新选中的老师。
                    setForm((f) => ({ ...f, teacherSel: next, newTeacherName: next === NEW ? f.newTeacherName : '' }));
                  }}
                  options={teacherOptions}
                  placeholder="未关联"
                />
                {form.teacherSel === NEW ? (
                  <div className="mt-2 flex items-center gap-2">
                    <Input
                      value={form.newTeacherName}
                      onChange={(e) => set('newTeacherName', e.target.value)}
                      placeholder="输入新老师姓名"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      icon={<Plus className="h-3.5 w-3.5" />}
                      onClick={async () => {
                        if (!form.newTeacherName.trim()) return toast.error('请填写老师姓名');
                        const t = await api.post('/teachers', { name: form.newTeacherName.trim() });
                        setTeachers((prev) => [...prev, t.teacher]);
                        set('teacherSel', String(t.teacher.id));
                        toast.success('已添加老师「' + t.teacher.name + '」');
                      }}
                    >
                      添加
                    </Button>
                  </div>
                ) : null}
              </div>
              <Input
                label="听课时间"
                type="date"
                value={form.observedAt}
                onChange={(e) => set('observedAt', e.target.value)}
              />
              <Select
                label="学科"
                value={form.subject}
                onChange={(e) => set('subject', e.target.value)}
                placeholder="选填"
                options={SUBJECTS.map((s) => ({ value: s, label: s }))}
              />
              <Select
                label="课程课型"
                value={form.lessonType}
                onChange={(e) => set('lessonType', e.target.value)}
                options={LESSON_TYPES.map((t) => ({ value: t.value, label: t.label }))}
              />
              <div className="sm:col-span-2 lg:col-span-2">
                <Input
                  label="课题"
                  required
                  data-sync-field="topic"
                  value={form.topic}
                  onChange={(e) => {
                    markLocalEdit('topic');
                    set('topic', e.target.value);
                  }}
                  placeholder="如：分式方程的解法"
                />
              </div>
              <Input
                label="学生情况简述"
                value={form.studentName}
                onChange={(e) => set('studentName', e.target.value)}
                placeholder="如：初二，基础中等（选填）"
              />
            </div>
          </Card>

          {/* ===== 课堂情况记录（AI 依据）===== */}
          <Card>
            <CardHeader
              title="课堂情况记录"
              description="你旁听时记下的实录（可语音口述）；AI 据此逐板块打分并写得分依据"
              icon={<Sparkles className="h-4 w-4" />}
            />
            <div className="p-5">
              <Textarea
                rows={5}
                data-sync-field="classNotes"
                value={form.classNotes}
                onChange={(e) => {
                  markLocalEdit('classNotes');
                  set('classNotes', e.target.value);
                }}
                placeholder="如：导入用一道错题引出分式方程，精讲部分推导了两遍去分母，学生自己动手算了 4 道，其中 1 道漏检验…"
                hint={<VoiceButton onText={(t) => setForm((f) => ({ ...f, classNotes: f.classNotes + t }))} />}
              />
            </div>
          </Card>

          {/* ===== 总体评价等级 ===== */}
          <Card>
            <CardHeader
              title="总体评价等级"
              description="先定等级，AI 会按这个口径分配各板块分数；具体分数仍可在下表随意改"
              icon={<Star className="h-4 w-4" />}
            />
            <div className="p-5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {OVERALL_GRADES.map((g) => {
                  const on = form.overallGrade === g.value;
                  return (
                    <button
                      key={g.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set('overallGrade', on ? '' : g.value)}
                      className={
                        'rounded-xl px-3 py-2.5 text-left ring-1 transition-colors ' +
                        (on
                          ? 'bg-brand-50 ring-brand-300 dark:ring-brand-800/60'
                          : 'bg-white dark:bg-slate-900 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50')
                      }
                    >
                      <span
                        className={
                          'block text-sm font-semibold ' +
                          (on ? 'text-brand-700 dark:text-brand-300' : 'text-slate-700 dark:text-slate-200')
                        }
                      >
                        {g.label}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                        {GRADE_HINTS[g.value]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>

          {/* ===== 评分表 + 评语 ===== */}
          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <CardHeader
                title="评分表"
                description={`8 个板块 · 已打分 ${filledCount} / 8 · 得分依据只在这里和纸上「得分」列显示，不印进 Word`}
                icon={<ClipboardList className="h-4 w-4" />}
              />
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {OBSERVATION_V2_BLOCKS.map((block, i) => {
                  const it = items[i];
                  return (
                    <div key={block.key} className="px-5 py-3">
                      <div className="flex items-start gap-3">
                        <div className="w-28 shrink-0 pt-2">
                          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{block.label}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">满分 {block.full}</p>
                        </div>
                        <div className="w-16 shrink-0 pt-1">
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={block.full}
                            value={it.score ?? ''}
                            onChange={(e) => setScore(i, e.target.value)}
                            placeholder="—"
                            className={
                              'h-9 w-full rounded-lg border px-2 text-center text-sm font-semibold tabular-nums outline-none transition-colors ' +
                              (typeof it.score === 'number'
                                ? it.score >= block.full * 0.9
                                  ? 'border-emerald-200 bg-emerald-50/60 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-900/20 dark:text-emerald-300'
                                  : it.score >= block.full * 0.7
                                    ? 'border-sky-200 bg-sky-50/60 text-sky-700 dark:border-sky-900/60 dark:bg-sky-900/20 dark:text-sky-300'
                                    : 'border-amber-200 bg-amber-50/60 text-amber-700 dark:border-amber-900/60 dark:bg-amber-900/20 dark:text-amber-300'
                                : 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400')
                            }
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <textarea
                            rows={2}
                            value={it.comment}
                            onChange={(e) => setComment(i, e.target.value)}
                            placeholder={`得分依据（这一项的 ${block.full} 分是怎么给的）`}
                            className="w-full resize-y rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-600 outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/40">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400">总分</span>
                  <span className={`text-lg font-bold tabular-nums ${tone.text}`}>{total}</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">/ {OBSERVATION_V2_FULL_TOTAL}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${tone.ring} ${tone.text}`}>
                    {tone.label}
                  </span>
                </div>
                <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                  <div className={`h-full rounded-full ${tone.bar}`} style={{ width: total + '%' }} />
                </div>
              </div>
            </Card>

            <div className="space-y-6 lg:col-span-5">
              <Card>
                <CardHeader
                  title="亮点记录"
                  description="印进 Word 的「亮点记录」合并格；多行会被压成一段、用分号连接"
                />
                <div className="p-5">
                  <textarea
                    rows={7}
                    data-sync-field="highlight"
                    value={highlight}
                    onChange={(e) => {
                      markLocalEdit('highlight');
                      dropReportDraft();
                      setHighlight(e.target.value);
                    }}
                    placeholder="如：导入用错题切入，学生立刻进入状态；精讲时把去分母的两条易错点分开演示…"
                    className="w-full resize-y rounded-xl bg-slate-50 p-3 text-sm leading-relaxed text-slate-700 ring-1 ring-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-200 dark:bg-slate-900/50 dark:text-slate-200 dark:ring-slate-800 dark:focus:ring-brand-800/60"
                  />
                </div>
              </Card>
              <Card>
                <CardHeader
                  title="待优化点 / 建议"
                  description="印进 Word 的「待优化点 / 建议」合并格；写具体到怎么改"
                />
                <div className="p-5">
                  <textarea
                    rows={7}
                    data-sync-field="optimize"
                    value={optimize}
                    onChange={(e) => {
                      markLocalEdit('optimize');
                      dropReportDraft();
                      setOptimize(e.target.value);
                    }}
                    placeholder="如：内化环节只留了 6 分钟，建议把两道变式题下移到课后；板书可把「去分母→检验」写成两步…"
                    className="w-full resize-y rounded-xl bg-slate-50 p-3 text-sm leading-relaxed text-slate-700 ring-1 ring-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-200 dark:bg-slate-900/50 dark:text-slate-200 dark:ring-slate-800 dark:focus:ring-brand-800/60"
                  />
                </div>
              </Card>
            </div>
          </div>

          {/* ===== AI 生成 ===== */}
          <Card>
            <CardHeader
              title="AI 生成评分与评语"
              description={
                filled
                  ? '会覆盖上面已有的分数与评语；生成后可逐项改，也能直接改整篇正文'
                  : '填好课堂情况记录与总体评价等级后点生成，生成后可改可存'
              }
              icon={<Sparkles className="h-4 w-4" />}
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant={filled ? 'outline' : 'gradient'}
                    size="sm"
                    loading={generating}
                    icon={<Sparkles className="h-3.5 w-3.5" />}
                    onClick={handleGenerate}
                  >
                    {filled ? '重新生成' : 'AI 生成'}
                  </Button>
                  <Button
                    variant={editingReport ? 'secondary' : 'outline'}
                    size="sm"
                    icon={<Pencil className="h-3.5 w-3.5" />}
                    onClick={() => setEditingReport((v) => !v)}
                  >
                    {editingReport ? '完成编辑' : '编辑正文'}
                  </Button>
                  {filled ? (
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<FileText className="h-3.5 w-3.5" />}
                      onClick={() => doCopy(report, '评课正文')}
                    >
                      复制正文
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Download className="h-3.5 w-3.5" />}
                    loading={downloading}
                    disabled={!filled}
                    onClick={downloadDocx}
                  >
                    导出 Word
                  </Button>
                </div>
              }
            />
            <div className="p-5">
              {generating || rawStream ? (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-500 dark:bg-slate-900/50 dark:text-slate-400">
                  {rawStream || '正在生成…'}
                </pre>
              ) : editingReport ? (
                <div className="space-y-3">
                  <textarea
                    rows={16}
                    data-sync-field="report"
                    value={report}
                    onChange={(e) => {
                      markLocalEdit('report');
                      setReportDraft(e.target.value);
                    }}
                    placeholder="在这里直接改评课正文：板块评分、得分依据、亮点记录、待优化四处都可以改；保存后按这份文字入库，导出的 Word 也用它。"
                    className="w-full resize-y rounded-xl bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-700 ring-1 ring-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-200 dark:bg-slate-900/50 dark:text-slate-200 dark:ring-slate-800 dark:focus:ring-brand-800/60"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      改完点「保存正文」；之后若再改分数或得分依据，正文会自动按结构化内容重建。
                    </p>
                    <div className="flex items-center gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setReportDraft(null)}>
                        恢复结构化内容
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        icon={<Save className="h-3.5 w-3.5" />}
                        loading={saving}
                        onClick={handleSave}
                      >
                        保存正文
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-500 dark:bg-slate-900/50 dark:text-slate-400">
                  {report}
                </pre>
              )}
              {reportDraft !== null && !generating ? (
                <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                  正文已手工改写（共 {reportDraft.length} 字），保存后按这份文字入库。
                </p>
              ) : null}
              {reportAt ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">报告生成于 {relativeTime(reportAt)}</p>
              ) : null}
            </div>
          </Card>

          {/* ===== 反馈与状态 ===== */}
          <Card>
            <CardHeader title="反馈与状态" description="评课给老师后的反馈状态与老师回应（可选，用于闭环）" />
            <div className="space-y-4 p-5">
              <Select
                label="状态"
                value={form.status}
                onChange={(e) => set('status', e.target.value)}
                options={OBSERVATION_STATUS.map((s) => ({ value: s.value, label: s.label }))}
              />
              <Textarea
                label="老师回应 / 改进措施（选填）"
                rows={3}
                value={form.teacherReply}
                onChange={(e) => set('teacherReply', e.target.value)}
                placeholder="记录老师对评课的回应或后续改进动作"
              />
            </div>
          </Card>

          {/* ===== 操作栏 ===== */}
          <div className="flex items-center justify-end gap-3">
            <Button variant="outline" onClick={() => navigate('/observations-v2')}>
              返回列表
            </Button>
            <Button variant="gradient" icon={<Save className="h-4 w-4" />} loading={saving} onClick={handleSave}>
              {isNew ? '保存记录' : '保存修改'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

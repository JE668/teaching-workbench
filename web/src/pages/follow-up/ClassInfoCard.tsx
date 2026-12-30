import { Check, CheckCircle2, ClipboardList, History, TrendingUp, User, X, Zap } from 'lucide-react';
import { Card, CardHeader } from '../../components/ui/Card';
import { Input, Select, Textarea } from '../../components/ui/Field';
import { VoiceButton } from '../../components/ui/VoiceButton';
import { cn, relativeTime } from '../../lib/utils';
import { appendPhrase } from '../../lib/draft';
import { MASTERY_TONE, type FormState } from './followUpCore';
import { deriveNickname } from '../../lib/nickname';
import type { Student } from '../../types/index';
import {
  MASTERY_LEVELS,
  SESSION_COUNTS,
  COURSE_TYPES,
  DEFAULT_FOLLOWUP_MODULES,
  FOLLOWUP_MODULE_GROUPS,
  FOLLOWUP_MIN_BLOCKS,
  type FollowUpModule,
  type CourseType,
} from '../../types/index';
import type { GroupPreset } from '../../hooks/useGroupManagement';

interface ClassInfoCardProps {
  form: FormState;
  setForm: (updater: FormState | ((prev: FormState) => FormState)) => void;
  isGroup: boolean;
  students: Student[];
  selectedIds: number[];
  toggleStudent: (id: number) => void;
  groups: GroupPreset[];
  applyGroup: (g: { studentIds: number[] }) => void;
  deleteGroup: (id: number, name: string) => void;
  showGroupSave: boolean;
  setShowGroupSave: (v: boolean) => void;
  newGroupName: string;
  setNewGroupName: (v: string) => void;
  saveGroup: () => void;
  lastFollowup: (Partial<FormState> & { createdAt?: string; wordCount?: number }) | null;
  applyLast: () => void;
  pickStudent: (value: string) => void;
  switchCourseType: (v: CourseType) => void;
  toggleModule: (v: FollowUpModule) => void;
  markLocalEdit: (field: string) => void;
  gradeOptions: { value: string; label: string }[];
  subjectOptions: { value: string; label: string }[];
  suggestedTopics: string[];
  historyPhrases: string[];
  mergedPhrases: { text: string; tone: 'good' | 'warn' }[];
  updatePreferences: (patch: { phraseMode?: 'mixed' | 'history_only' }) => void;
  preferences: { phraseMode: 'mixed' | 'history_only' };
}

/** 课堂信息录入卡片：覆盖板块 / 课程类型 / 学生 / 主题 / 表现 / 掌握程度 */
export function ClassInfoCard(props: ClassInfoCardProps) {
  const {
    form,
    setForm,
    isGroup,
    students,
    selectedIds,
    toggleStudent,
    groups,
    applyGroup,
    deleteGroup,
    showGroupSave,
    setShowGroupSave,
    newGroupName,
    setNewGroupName,
    saveGroup,
    lastFollowup,
    applyLast,
    pickStudent,
    switchCourseType,
    toggleModule,
    markLocalEdit,
    gradeOptions,
    subjectOptions,
    suggestedTopics,
    historyPhrases,
    mergedPhrases,
    updatePreferences,
    preferences,
  } = props;

  return (
    <Card>
      <CardHeader
        title="课堂信息"
        description={isGroup ? '小组课文案不含学生姓名，可一次归档给多名学生' : '选择学生可自动填充年级与学科'}
        icon={<ClipboardList className="h-4 w-4" />}
      />
      <div className="space-y-4 p-5">
        {/* 覆盖板块：学校新规一次回访要覆盖 5 个以上板块，勾选几个内容里就写几段 */}
        <div>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">覆盖板块</p>
            <span
              className={cn(
                'text-xs font-medium',
                form.modules.length >= FOLLOWUP_MIN_BLOCKS ? 'text-emerald-600' : 'text-amber-600',
              )}
            >
              {form.modules.length < FOLLOWUP_MIN_BLOCKS
                ? `已选 ${form.modules.length} 个（建议 ${FOLLOWUP_MIN_BLOCKS} 个以上）`
                : `已选 ${form.modules.length} 个，够用`}
            </span>
          </div>
          {/* 预设模板卡片 */}
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="预设板块组合">
            <button
              type="button"
              title="学校标准流程：课程主题+课堂总结+作业批改+笔记痕迹+作业布置（5 板块，符合校规）"
              onClick={() => setForm((prev) => ({ ...prev, modules: DEFAULT_FOLLOWUP_MODULES }))}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ring-1 transition-all duration-200',
                form.modules.length === DEFAULT_FOLLOWUP_MODULES.length &&
                  DEFAULT_FOLLOWUP_MODULES.every((m) => form.modules.includes(m))
                  ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-emerald-200 shadow-soft'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50',
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              标准 5 板块
            </button>
            <button
              type="button"
              title="针对弱项：错题专练+成绩分析+阶测反馈+规划调整（4 板块，专项提升）"
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  modules: ['mistake_drill', 'grade_analysis', 'stage_test', 'plan_adjust'],
                }))
              }
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ring-1 transition-all duration-200',
                form.modules.length === 4 &&
                  (['mistake_drill', 'grade_analysis', 'stage_test', 'plan_adjust'] as const).every((m) =>
                    form.modules.includes(m),
                  )
                  ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 ring-amber-200 shadow-soft'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50',
              )}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              重点攻坚
            </button>
            <button
              type="button"
              title="应急极速：仅课程主题+作业布置（2 板块，最快出文案）"
              onClick={() => setForm((prev) => ({ ...prev, modules: ['class_content', 'homework_assign'] }))}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ring-1 transition-all duration-200',
                form.modules.length === 2 &&
                  (['class_content', 'homework_assign'] as const).every((m) => form.modules.includes(m))
                  ? 'bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 ring-sky-200 shadow-soft'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50',
              )}
            >
              <Zap className="h-3.5 w-3.5" />
              极速版
            </button>
          </div>
          {FOLLOWUP_MODULE_GROUPS.map((g) => (
            <div key={g.group} className="mb-2.5">
              <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{g.group}</span>
                <span className="text-xs text-slate-500 dark:text-slate-400">{g.hint}</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {g.modules.map((m) => {
                  const on = form.modules.includes(m.value);
                  return (
                    <button
                      key={m.value}
                      type="button"
                      title={m.hint}
                      aria-pressed={on}
                      onClick={() => toggleModule(m.value)}
                      className={cn(
                        'rounded-lg px-2 py-1.5 text-xs font-medium ring-1 transition-all duration-200',
                        on
                          ? 'bg-brand-600 text-white ring-brand-600 shadow-soft'
                          : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800',
                      )}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            每个板块在内容里单独成一段；建议勾选 {FOLLOWUP_MIN_BLOCKS} 个以上（学校口径）， 少于 {FOLLOWUP_MIN_BLOCKS}{' '}
            个也能生成。
          </p>
        </div>

        {/* 课程类型 */}
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">课程类型</p>
          <div className="grid grid-cols-2 gap-2">
            {COURSE_TYPES.map((c) => {
              const on = form.courseType === c.value;
              return (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => switchCourseType(c.value)}
                  className={cn(
                    'rounded-xl py-2.5 text-sm font-medium ring-1 transition-all duration-200',
                    on
                      ? 'bg-brand-600 text-white ring-brand-600 shadow-soft'
                      : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800',
                  )}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {COURSE_TYPES.find((c) => c.value === form.courseType)?.hint}
          </p>
        </div>

        {isGroup ? (
          /* ===== 小组课：多选学生 ===== */
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                选择学生 <span className="text-red-500">*</span>
              </p>
              <span data-testid="selected-count" className="text-xs text-slate-500 dark:text-slate-400">
                已选 <span className="font-semibold text-brand-600">{selectedIds.length}</span> 人
              </span>
            </div>

            {/* 分组预设：一键全选，再手动取消请假的 */}
            {students.length > 0 && (
              <div className="mb-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {groups.map((g) => (
                    <span
                      key={g.id}
                      className="group inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-2.5 pr-1.5 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-200 dark:ring-brand-800/50"
                    >
                      <button
                        type="button"
                        onClick={() => applyGroup(g)}
                        title={'全选「' + g.name + '」的 ' + g.memberCount + ' 人'}
                      >
                        {g.name}
                        <span className="ml-1 text-brand-500">{g.memberCount} 人</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteGroup(g.id, g.name)}
                        title="删除该分组"
                        className="rounded-full p-0.5 text-brand-400 transition-colors hover:bg-brand-200 dark:hover:bg-brand-900/60 hover:text-brand-800 dark:hover:text-brand-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}

                  {!showGroupSave && (
                    <button
                      type="button"
                      onClick={() => setShowGroupSave(true)}
                      className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      ＋ 存为分组
                    </button>
                  )}
                </div>

                {showGroupSave && (
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      autoFocus
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveGroup();
                        if (e.key === 'Escape') setShowGroupSave(false);
                      }}
                      placeholder="如：周六上午三年级班"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-700/60 px-2.5 py-1.5 text-xs outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/10"
                    />
                    <button
                      type="button"
                      onClick={saveGroup}
                      className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-brand-700"
                    >
                      保存（{selectedIds.length} 人）
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowGroupSave(false);
                        setNewGroupName('');
                      }}
                      className="rounded-lg px-2 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>
            )}

            {students.length === 0 ? (
              <p className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                还没有学生，请先到「学生管理」添加
              </p>
            ) : (
              <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-xl bg-slate-50 dark:bg-slate-900/50 p-2 ring-1 ring-slate-100 dark:ring-slate-800">
                {students.map((s) => {
                  const on = selectedIds.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggleStudent(s.id)}
                      aria-pressed={on}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors',
                        on
                          ? 'bg-brand-50 ring-1 ring-brand-200 dark:ring-brand-800/50'
                          : 'hover:bg-white dark:hover:bg-slate-900',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                          on
                            ? 'border-brand-600 bg-brand-600 text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900',
                        )}
                      >
                        {on && <Check className="h-3 w-3" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-slate-700 dark:text-slate-200">
                          {s.name}
                        </span>
                        <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {s.grade} · {s.subject}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              小组课文案不含任何学生姓名，保存时会为每位选中的学生各归档一条相同内容。
              有分组时点一下即全选，再取消请假的同学即可。
            </p>
          </div>
        ) : (
          /* ===== 1对1：单个学生 ===== */
          <>
            <Select
              label="选择已有学生"
              value={form.studentId ? String(form.studentId) : ''}
              onChange={(e) => pickStudent(e.target.value)}
              options={students.map((s) => ({
                value: String(s.id),
                label: s.name + ' · ' + s.grade + ' ' + s.subject,
              }))}
              placeholder="— 手动输入新学生 —"
            />

            {lastFollowup ? (
              <button
                type="button"
                onClick={applyLast}
                className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-brand-50 px-3 py-2 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-100 dark:ring-brand-800/50 transition-colors hover:bg-brand-100 dark:hover:bg-brand-900/50"
              >
                <History className="h-3.5 w-3.5 text-brand-500" />
                带入上次回访（
                {lastFollowup.createdAt ? relativeTime(lastFollowup.createdAt) : '上次'}
                {lastFollowup.topic ? ' · ' + lastFollowup.topic : ''}）
              </button>
            ) : null}

            <Input
              label="学生姓名"
              required
              data-sync-field="studentName"
              value={form.studentName}
              onChange={(e) => {
                markLocalEdit('studentName');
                setForm({ ...form, studentName: e.target.value, studentId: null });
              }}
              placeholder="请输入学生姓名（库中没有会自动建立档案）"
              icon={<User className="h-4 w-4" />}
            />

            <Input
              label="亲切称呼"
              data-sync-field="nickname"
              value={form.nickname}
              onChange={(e) => {
                markLocalEdit('nickname');
                setForm({ ...form, nickname: e.target.value });
              }}
              placeholder={
                form.studentName.trim()
                  ? deriveNickname(form.studentName) || '请输入称呼'
                  : '填了姓名后自动生成，如「一一」'
              }
              hint="文案里会这样称呼学生，留空则自动取名字后两字"
            />
          </>
        )}

        <div className="grid grid-cols-2 gap-4">
          <Select
            label="年级"
            value={form.grade}
            onChange={(e) => setForm({ ...form, grade: e.target.value })}
            options={gradeOptions}
          />
          <Select
            label="学科"
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
            options={subjectOptions}
          />
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">本次回访涵盖</p>
          <div className="grid grid-cols-3 gap-2">
            {SESSION_COUNTS.map((n) => {
              const on = form.sessionCount === n;
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => setForm({ ...form, sessionCount: n })}
                  className={cn(
                    'rounded-xl py-2.5 text-sm font-medium ring-1 transition-all duration-200',
                    on
                      ? 'bg-brand-600 text-white ring-brand-600 shadow-soft'
                      : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800',
                  )}
                >
                  {n} 次课
                </button>
              );
            })}
          </div>
          {form.sessionCount > 1 && (
            <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              将把最近 {form.sessionCount} 次课作为一个阶段整体反馈。
              课程内容可填这几次课的主题合集（如「分数加减法、分数乘法」）。
            </p>
          )}
        </div>

        <Input
          label={form.sessionCount > 1 ? '课程内容（这几次课）' : '课程主题'}
          required
          data-sync-field="topic"
          list="topic-suggestions"
          value={form.topic}
          onChange={(e) => {
            markLocalEdit('topic');
            setForm({ ...form, topic: e.target.value });
          }}
          placeholder={form.sessionCount > 1 ? '如：分数加减法、分数乘法' : '如：分数加减法运算'}
          hint={
            <VoiceButton
              onText={(t) => {
                markLocalEdit('topic');
                setForm((f) => ({ ...f, topic: f.topic + t }));
              }}
            />
          }
        />

        {/* 历史主题联想：一个学期就那些主题，不用重复打 */}
        <datalist id="topic-suggestions">
          {suggestedTopics.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>

        <div>
          <Textarea
            label="课堂表现"
            required
            rows={4}
            data-sync-field="performance"
            value={form.performance}
            onChange={(e) => {
              markLocalEdit('performance');
              setForm({ ...form, performance: e.target.value });
            }}
            placeholder="如：本节课专注度较高，能主动回答问题，但计算速度还需提高…"
            hint={
              <VoiceButton
                onText={(t) => {
                  markLocalEdit('performance');
                  setForm((f) => ({ ...f, performance: f.performance + t }));
                }}
              />
            }
          />

          {/* 手机上敲中文很慢，常用描述点一下即可插入 */}
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              常用短语{historyPhrases.length > 0 ? '（含你历史里的用词）' : ''}
            </span>
            <button
              type="button"
              onClick={() =>
                updatePreferences({
                  phraseMode: preferences.phraseMode === 'mixed' ? 'history_only' : 'mixed',
                })
              }
              title={
                preferences.phraseMode === 'mixed'
                  ? '当前：历史用词 + 内置通用词。点击改为只用历史'
                  : '当前：只用你的历史用词。点击恢复内置通用词'
              }
              className="text-xs text-slate-500 dark:text-slate-400 underline-offset-2 transition-colors hover:text-brand-600 hover:underline"
            >
              {preferences.phraseMode === 'mixed' ? '含内置通用词' : '仅用我的历史'}
            </button>
          </div>

          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {mergedPhrases.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                还没有历史记录 —— 写过几条回访后，会自动学会你的常用用词
              </p>
            ) : (
              mergedPhrases.map((p) => {
                const active = form.performance.includes(p.text);
                return (
                  <button
                    key={p.text}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setForm({ ...form, performance: appendPhrase(form.performance, p.text) })}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-xs ring-1 transition-colors',
                      active
                        ? p.tone === 'good'
                          ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-emerald-200'
                          : 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 ring-amber-200'
                        : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50',
                    )}
                  >
                    {p.text}
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">
            掌握程度 <span className="text-red-500">*</span>
          </p>
          <div className="grid grid-cols-4 gap-2">
            {MASTERY_LEVELS.map((m) => {
              const on = form.mastery === m.value;
              return (
                <button
                  key={m.value}
                  data-on={on}
                  onClick={() => setForm({ ...form, mastery: m.value })}
                  className={cn(
                    'rounded-xl py-2.5 text-sm font-medium ring-1 transition-all duration-200',
                    MASTERY_TONE[m.value],
                    'data-[on=false]:bg-slate-50 dark:bg-slate-900/50 data-[on=false]:text-slate-500 dark:text-slate-400 data-[on=false]:ring-slate-200 dark:ring-slate-700',
                    'data-[on=true]:text-white data-[on=true]:shadow-soft',
                    'hover:data-[on=false]:bg-slate-100 dark:bg-slate-800',
                  )}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}

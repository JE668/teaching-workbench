import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  Sparkles,
  History,
  ImagePlus,
  X,
  Wand2,
  Save,
  Check,
  CheckCircle2,
  Pencil,
  Copy,
  ClipboardList,
  User,
  UploadCloud,
  AlertCircle,
  MessageSquareText,
  Share2,
  Camera,
  Wifi,
  WifiOff,
  TrendingUp,
  Zap,
  Users,
  RotateCcw,
  Link2,
} from 'lucide-react';
import { api } from '../api/client';
import { useAppCommand } from '../hooks/useAppCommand';
import {
  Student,
  GRADES,
  SUBJECTS,
  MASTERY_LEVELS,
  SESSION_COUNTS,
  COURSE_TYPES,
  FOLLOWUP_MODULE_GROUPS,
  FOLLOWUP_MODULES,
  FOLLOWUP_MODULE_LABELS,
  DEFAULT_FOLLOWUP_MODULES,
  FOLLOWUP_MIN_BLOCKS,
  sortFollowUpModules,
  CourseType,
  FollowUpModule,
  FollowUpClassmate,
  MultimodalObservation,
  MULTIMODAL_OBSERVATION_TYPE_LABELS,
  MULTIMODAL_OBSERVATION_TYPE_COLORS,
} from '../types/index';
import { deriveNickname } from '../lib/nickname';
import {
  loadDraft,
  saveDraft,
  clearDraft,
  PERFORMANCE_PHRASES,
  appendPhrase,
} from '../lib/draft';
import { useDraftSync, DraftPayload } from '../hooks/useDraftSync';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useImageUpload } from '../hooks/useImageUpload';
import { useGroupManagement } from '../hooks/useGroupManagement';
import { usePreferences } from '../hooks/usePreferences';
import { useAuth } from '../context/AuthContext';
import { Card, CardHeader } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { Input, Select, Textarea } from '../components/ui/Field';
import { useToast } from '../components/ui/Toast';
import Modal from '../components/ui/Modal';
import { ReferencePanel } from '../components/ReferencePanel';
import { StudentProfilePanel } from '../components/StudentProfile';
import { ParentViewPushButton } from '../components/ParentViewPushButton';
import UnifiedDraftPanel from '../components/UnifiedDraftPanel';
import { countWords, copyText, cn, relativeTime } from '../lib/utils';
import { Loader2, Trash2, Archive } from 'lucide-react';
import { extractDroppedImages } from '../lib/dropFiles';
import { VoiceButton } from '../components/ui/VoiceButton';

const MASTERY_TONE: Record<string, string> = {
  excellent: 'data-[on=true]:bg-emerald-500 data-[on=true]:ring-emerald-500',
  good: 'data-[on=true]:bg-brand-600 data-[on=true]:ring-brand-600',
  average: 'data-[on=true]:bg-amber-500 data-[on=true]:ring-amber-500',
  needs_improvement: 'data-[on=true]:bg-red-500 data-[on=true]:ring-red-500',
};

/**
 * 流程打卡新规的达标线。字数口径与后端 ai.ts 的 MIN_WORDS / MAX_WORDS 一致：
 * 学校要求「打卡文字约 150 字」，照片「不少于 3 张」。
 */
export const WORD_MIN = 140;
export const WORD_MAX = 200;
export const PHOTO_MIN = 3;

/** 每多覆盖一个板块，字数上下限各放宽的量（与服务端 ai.ts 一致） */
const WORDS_PER_EXTRA_BLOCK_MIN = 15;
const WORDS_PER_EXTRA_BLOCK_MAX = 25;

/**
 * 字数区间按板块数动态放宽：学校口径「约 150 字」对应单板块 + 两段收尾，
 * 每多一个板块，上下限各放宽固定增量。
 */
export function followUpWordRange(blockCount: number): { min: number; max: number } {
  const n = Math.max(1, Math.min(FOLLOWUP_MODULES.length, Math.round(blockCount)));
  return {
    min: WORD_MIN + (n - 1) * WORDS_PER_EXTRA_BLOCK_MIN,
    max: WORD_MAX + (n - 1) * WORDS_PER_EXTRA_BLOCK_MAX,
  };
}

/** ① 打开「套用到同班」对话框，先列出同班同学 */
async function loadFollowUpClassmates(followupId: number): Promise<FollowUpClassmate[]> {
  const res = await api.request<{ classmates: FollowUpClassmate[] }>(`/followups/${followupId}/classmates`);
  return res.classmates || [];
}

/** ① 把勾选的字段套用到同班同学 */
async function applyFollowUpToClass(
  followupId: number,
  fields: { topic: boolean; performance: boolean; content: boolean; mastery: boolean }
): Promise<{ updated: number; studentIds: number[] }> {
  const res = await api.request<{ updated: number; studentIds: number[] }>(`/followups/${followupId}/apply-to-class`, {
    method: 'POST',
    body: JSON.stringify(fields),
  });
  return res;
}

/** 表单默认值。单独抽出来是为了让状态有明确类型（否则草稿的 `any` 会污染整个 form） */
const DEFAULT_FORM = {
  studentId: null as number | null,
  studentName: '',
  /** 亲切称呼；留空则由姓名自动推导 */
  nickname: '',
  courseType: 'one_on_one' as CourseType,
  /** 覆盖的板块（多选）；AI 生成内容按板块逐段展开 */
  modules: DEFAULT_FOLLOWUP_MODULES,
  grade: '小学三年级',
  subject: '数学',
  topic: '',
  performance: '',
  mastery: 'good',
  sessionCount: 1,
};

type FormState = typeof DEFAULT_FORM;

export default function FollowUp() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();

  // 从本地草稿恢复（切到微信再回来不会白填一场）。
  // 必须带当前用户 id：草稿里有学生姓名与未发出的评语，换账号后绝不能恢复成上一个人的。
  const { user } = useAuth();
  const ownerId = user?.id ?? null;
  const restored = useMemo(() => loadDraft(ownerId), [ownerId]);

  const [students, setStudents] = useState<Student[]>([]);
  const [form, setForm] = useState<FormState>(() => ({
    ...DEFAULT_FORM,
    ...((restored?.form || {}) as Partial<FormState>),
  }));
  /** 从自己历史里学到的常用主题与短语 */
  const [suggestedTopics, setSuggestedTopics] = useState<string[]>([]);
  const [historyPhrases, setHistoryPhrases] = useState<string[]>([]);
  /** 保存后不跳转，继续写下一个 */
  const [keepGoing, setKeepGoing] = useState(false);
  /** 当前 1对1 学生最近一条回访，用于「上次内容一键带入」 */
  const [lastFollowup, setLastFollowup] = useState<Partial<FormState> & { createdAt?: string; wordCount?: number } | null>(null);

  // 图片 / 分组管理抽到自定义 hook（见 hooks/useImageUpload、useGroupManagement），主组件变薄。
  // 图片上传自闭合；分组管理含预设拉取 + 多选 + 存/删。
  const {
    images,
    setImages,
    uploading,
    dragging,
    setDragging,
    fileRef,
    cameraRef,
    uploadFiles,
    onPaste,
  } = useImageUpload(ownerId);
  const {
    groups,
    selectedIds,
    setSelectedIds,
    showGroupSave,
    setShowGroupSave,
    newGroupName,
    setNewGroupName,
    applyGroup,
    saveGroup,
    deleteGroup,
    toggleStudent,
  } = useGroupManagement(ownerId);

  const [generating, setGenerating] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [regenerating, setRegenerating] = useState(false);
  const [generationError, setGenerationError] = useState<{ status?: number; detail?: any; message: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** 保存成功后延时跳转的定时器：卸载要清理，否则用户在 1.2s 内点了别的链接仍会被拽回学生页 */
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [content, setContent] = useState(() => restored?.content || '');
  const [savedFollowupId, setSavedFollowupId] = useState<number | null>(null);
  const [creatingParentView, setCreatingParentView] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => restored?.draft || '');
  const [saving, setSaving] = useState(false);
  const [providerLabel, setProviderLabel] = useState('SenseNova 多模态');
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [draftHistory, setDraftHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  // 多模态观察提取
  const [observations, setObservations] = useState<MultimodalObservation[]>([]);
  const [extractingObservations, setExtractingObservations] = useState(false);
  const [showObservationPanel, setShowObservationPanel] = useState(false);
  // ① 回访文案班级批量复用
  const [showApplyClass, setShowApplyClass] = useState(false);
  const [classmates, setClassmates] = useState<FollowUpClassmate[]>([]);
  const [loadingClassmates] = useState(false);
  const [copyTopic, setCopyTopic] = useState(true);
  const [copyPerformance, setCopyPerformance] = useState(true);
  const [copyContent, setCopyContent] = useState(true);
  const [copyMastery, setCopyMastery] = useState(true);
  const [applyingClass, setApplyingClass] = useState(false);

  useEffect(() => {
    api.get('/students').then((r) => setStudents(r.students || [])).catch(() => {});
    // 获取当前 AI 服务商，用于状态栏显示
    api.get('/settings').then((r) => {
      const provider = r.settings?.['ai.provider'] || 'sensenova';
      setProviderLabel(provider === 'gemini-proxy' ? 'Google Gemini' : 'SenseNova 多模态');
    }).catch(() => {});
  }, []);

  // 历史联想：选中的学生有历史就用它的，否则用全局（新学生也有词可用）
  useEffect(() => {
    const q = form.studentId ? '?studentId=' + form.studentId : '';
    api
      .get('/followups/suggestions' + q)
      .then((r) => {
        setSuggestedTopics((r.topics || []).map((t: any) => t.text));
        setHistoryPhrases((r.phrases || []).map((p: any) => p.text));
      })
      .catch(() => {
        /* 建议只是锦上添花，失败静默 */
      });
  }, [form.studentId]);

  // 「上次内容一键带入」：1对1 选了有历史的学生时，拉出最近一条供一键回填
  useEffect(() => {
    setLastFollowup(null);
    if (!form.studentId) return;
    let cancelled = false;
    api
      .get('/followups/last?studentId=' + form.studentId)
      .then((r) => {
        if (!cancelled && r.followup) setLastFollowup(r.followup);
      })
      .catch(() => {
        /* 带入只是便利，失败静默 */
      });
    return () => {
      cancelled = true;
    };
  }, [form.studentId]);

  /** 把上次回访的主题/表现/掌握/课次回填进当前表单（作为起点，老师再改） */
  const applyLast = () => {
    if (!lastFollowup) return;
    setForm((prev) => ({
      ...prev,
      topic: lastFollowup.topic ?? prev.topic,
      performance: lastFollowup.performance ?? prev.performance,
      mastery: lastFollowup.mastery ?? prev.mastery,
      sessionCount: lastFollowup.sessionCount ?? prev.sessionCount,
      modules: lastFollowup.modules?.length
        ? lastFollowup.modules
        : prev.modules,
    }));
    toast.info('已带入上次回访内容，请按需修改后再生成');
  };

  // ===== 跨设备实时同步 =====
  // 电脑写文案 / 手机拍图上传来图，两边无需刷新即可看到

  // applyRemote 是空依赖的 useCallback，读 generating 要走 ref
  const generatingRef = useRef(false);
  // 未保存改动离开守卫：保存中 / 正在流式生成时刷新或关标签会真丢内容
  useUnsavedGuard(saving || generating);
  useEffect(() => {
    generatingRef.current = generating;
  }, [generating]);

  const applyRemote = useCallback(
    (remote: DraftPayload, skipFields: string[]) => {
      const effSkip = new Set(skipFields);
      // AI 正在流式生成时，生成框内容以本端为准，远端草稿不得打断
      if (generatingRef.current) {
        effSkip.add('content');
        effSkip.add('draft');
      }
      if (remote.form) {
        setForm((prev) => {
          const next: FormState = { ...prev };
          for (const [key, value] of Object.entries(remote.form) as Array<[keyof FormState, unknown]>) {
            // 正在输入 / 刚改过的字段不覆盖，避免打断
            if (effSkip.has(key)) continue;
            // 草稿与本地的 FormState 同构，按运行时同 key 赋值；TS 无法证明这点，
            // 用受控的 Record 写入替代 as any
            (next as Record<keyof FormState, unknown>)[key] = value;
          }
          return next;
        });
      }
      if (Array.isArray(remote.images) && !effSkip.has('images')) setImages(remote.images);
      if (Array.isArray(remote.selectedIds) && !effSkip.has('selectedIds')) {
        setSelectedIds(remote.selectedIds);
      }
      // 空串不覆盖非空本地值：另一台设备还没同步到生成内容时动表单，
      // 不该把这台设备刚生成的内容整框清掉
      if (typeof remote.content === 'string' && remote.content !== '' && !effSkip.has('content')) {
        setContent(remote.content);
      }
      if (typeof remote.draft === 'string' && remote.draft !== '' && !effSkip.has('draft')) {
        setDraft(remote.draft);
      }
    },
    []
  );

  const onRemoteCleared = useCallback(() => {
    toast.info('另一台设备已归档，草稿已清空');
  }, [toast]);

  // 快捷短语模式（服务端偏好，两端一致）
  const { preferences, update: updatePreferences } = usePreferences();

  const draftPayload: DraftPayload = { form, images, selectedIds, content, draft };

  const { connected, peerCount, markLocalEdit, clearRemote } = useDraftSync({
    state: draftPayload,
    applyRemote,
    onRemoteCleared,
  });

  // 草稿持久化：切到微信再回来（甚至标签页被重载）都能续上
  useEffect(() => {
    const timer = setTimeout(() => {
      saveDraft({ form, images, selectedIds, content, draft }, ownerId);
    }, 300); // 防抖，避免每次按键都写
    return () => clearTimeout(timer);
  }, [form, images, selectedIds, content, draft, ownerId]);

  // 恢复过草稿就告诉用户一声，避免"我明明没填怎么有内容"的困惑
  const restoredNotified = useRef(false);
  useEffect(() => {
    if (restoredNotified.current) return;
    restoredNotified.current = true;

    const hasSomething =
      !!restored?.content || !!restored?.form?.topic || !!restored?.form?.studentName;
    if (hasSomething) {
      toast.info('已恢复上次未保存的内容');
    }
  }, [restored]);

  // 草稿历史相关函数
  const loadDraftHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await api.getDraftHistory(20);
      setDraftHistory(res.history || []);
    } catch (err: any) {
      toast.error('加载草稿历史失败：' + err.message);
    } finally {
      setLoadingHistory(false);
    }
  };

  const restoreDraft = async (item: any) => {
    try {
      const res = await api.restoreDraftHistory(item.id);
      if (res.success && res.payload) {
        // 恢复表单数据
        setForm((prev) => ({ ...prev, ...res.payload.form }));
        setImages(res.payload.images || []);
        setSelectedIds(res.payload.selectedIds || []);
        setContent(res.payload.content || '');
        setDraft(res.payload.draft || '');
        setShowHistoryPanel(false);
        toast.success('已恢复到 ' + relativeTime(item.createdAt) + ' 的版本');
      }
    } catch (err: any) {
      toast.error('恢复失败：' + err.message);
    }
  };

  const deleteDraft = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('确定删除这条历史记录吗？')) return;
    try {
      await api.deleteDraftHistory(id);
      setDraftHistory((prev) => prev.filter((h) => h.id !== id));
      toast.success('已删除');
    } catch (err: any) {
      toast.error('删除失败：' + err.message);
    }
  };

  // 生成耗时计时：让用户知道请求在跑，而不是卡死
  useEffect(() => {
    if (!generating) {
      setElapsed(0);
      return;
    }
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [generating]);

  // 卸载时清掉待执行的跳转定时器（1.2s 窗口内用户可能已经去了别的页面）
  useEffect(() => {
    return () => {
      if (redirectTimer.current) {
        clearTimeout(redirectTimer.current);
        redirectTimer.current = null;
      }
    };
  }, []);

  // URL 预选学生
  useEffect(() => {
    const id = searchParams.get('studentId');
    if (!id || students.length === 0) return;
    const s = students.find((x) => x.id === parseInt(id));
    if (s) pickStudent(String(s.id));
  }, [searchParams, students]);

  const pickStudent = (value: string) => {
    if (!value) {
      setForm((f) => ({ ...f, studentId: null }));
      return;
    }
    const s = students.find((x) => x.id === parseInt(value));
    if (s) {
      setForm((f) => ({ ...f, studentId: s.id, studentName: s.name, grade: s.grade, subject: s.subject }));
    }
  };

  /** 切换课程类型：两种模式的学生选择互不干扰，切换时清空避免脏数据 */
  const switchCourseType = (courseType: CourseType) => {
    if (courseType === form.courseType) return;
    setForm((prev) => ({ ...prev, courseType, studentId: null, studentName: '' }));
    setSelectedIds([]);
  };

  const isGroup = form.courseType === 'group';

  /** 切换某个板块的勾选 */
  const toggleModule = (value: FollowUpModule) => {
    setForm((prev) => {
      const has = prev.modules.includes(value);
      return {
        ...prev,
        modules: has
          ? prev.modules.filter((m) => m !== value)
          : [...prev.modules, value],
      };
    });
  };

  /** 内容里的段顺序按 FOLLOWUP_MODULES 声明顺序，稳定可读 */
  const orderedModules = useMemo(
    () => sortFollowUpModules(form.modules),
    [form.modules]
  );

  const generate = async () => {
    if (!form.topic.trim() || !form.performance.trim()) {
      toast.error('请先填写课程主题和课堂表现');
      return;
    }
    // 1对1 需要学生；小组课需要至少选一名学生
    if (!isGroup && !form.studentName.trim()) {
      toast.error('请填写学生姓名');
      return;
    }
    if (isGroup && selectedIds.length === 0) {
      toast.error('小组课请至少选择一名学生');
      return;
    }
    // 学校口径建议一次回访覆盖 5 个以上板块。这里只做软提示不拦下——
    // 每次课的环节本来就灵活变动，老师遇到特殊情况可以少选，不该被卡住交不出去。
    if (form.modules.length < FOLLOWUP_MIN_BLOCKS) {
      toast.info(
        '学校口径建议一次回访覆盖 ' + FOLLOWUP_MIN_BLOCKS +
          ' 个以上板块，当前 ' + form.modules.length + ' 个，内容会更薄'
      );
    }

    setGenerating(true);
    setRegenerating(false);
    setGenerationError(null); // 清除之前的错误
    setContent('');
    setDraft('');
    setEditing(false);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await api.streamPost(
        '/followups/generate/stream',
        {
          ...form,
          modules: orderedModules,
          nickname: form.nickname || deriveNickname(form.studentName),
          images,
          observations: observations.length > 0 ? observations : undefined,
        },
        {
          onDelta: (text) => setContent((prev) => prev + text),
          onRegenerating: () => {
            setRegenerating(true);
            toast.info('字数不达标，正在重新生成…');
          },
          onDone: ({ content: final, regenerated }) => {
            setContent(final);
            setDraft(final);
            toast.success(regenerated ? '已重新生成并调整字数' : 'AI 生成完成，可编辑后保存');
          },
          onError: (msg, err) => {
            // err 可能包含 status / detail（来自 client.ts 的增强错误对象）
            const status = err?.status;
            const detail = err?.detail;
            setGenerationError({
              status,
              detail,
              message: msg,
            });
            // 仍保留 toast 作为兜底
            toast.error(msg);
          },
        },
        controller.signal
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        toast.info('已取消生成');
      } else {
        const status = err?.status;
        const detail = err?.detail;
        setGenerationError({
          status,
          detail,
          message: err?.message || '生成失败',
        });
        toast.error(err?.message || '生成失败');
      }
    } finally {
      setGenerating(false);
      setRegenerating(false);
      abortRef.current = null;
    }
  };

  /** 从上传的图片中提取结构化观察信息 */
  const extractObservations = async () => {
    if (images.length === 0) {
      toast.error('请先上传课堂图片');
      return;
    }
    if (!form.topic.trim() || !form.performance.trim()) {
      toast.error('请先填写课程主题和课堂表现');
      return;
    }

    setExtractingObservations(true);
    try {
      const res = await api.post('/followups/extract-observations', {
        ...form,
        modules: orderedModules,
        nickname: form.nickname || deriveNickname(form.studentName),
        images,
      });
      setObservations(res.observations || []);
      setShowObservationPanel(true);
      toast.success('已从图片中提取观察信息，请检查后再生成回访');
    } catch (err: any) {
      toast.error('观察提取失败：' + err.message);
    } finally {
      setExtractingObservations(false);
    }
  };

  const cancelGenerate = () => {
    abortRef.current?.abort();
  };

  const save = async () => {
    const final = editing ? draft : content;
    if (!final.trim()) return;

    setSaving(true);
    try {
      const payload: any = {
        ...form,
        modules: orderedModules,
        nickname: form.nickname || deriveNickname(form.studentName),
        images,
        content: final,
      };

      // 小组课：把选中学生一并提交，服务端为每人各存一条
      if (isGroup) {
        payload.studentIds = selectedIds;
        payload.studentName = '';
        payload.studentId = null;
      }

      const res = await api.post('/followups', payload);

      // 已归档，草稿使命结束（本地 + 服务端，后者会通知另一台设备）
      clearDraft();
      clearRemote();

      if (isGroup) {
        toast.success('已为 ' + selectedIds.length + ' 位学生各归档一条回访');
      } else {
        toast.success('已保存并归档，可生成家长链接');
        // 记录已保存的回访 id，用于「套用到同班」和家长链接
        if (res?.followup?.id) setSavedFollowupId(res.followup.id);
      }

      // 自动建档 / 历史归位的告知
      if (res?.createdStudent) {
        toast.info('学生库中没有「' + form.studentName + '」，已自动为其建立档案');
      }
      if (res?.backfilled > 0) {
        toast.info('已把 ' + res.backfilled + ' 条同名历史回访归入该学生档案');
      }

      // 继续下一个或小组批量归档时清理；1 对 1 保留已归档内容和 id，便于生成家长链接。
      if (keepGoing || isGroup) {
        setContent('');
        setDraft('');
        setEditing(false);
        setImages([]);
        setSavedFollowupId(null);
      }

      if (keepGoing) {
        // 留在本页继续写：保留年级/学科/课程类型/课次，清掉学生与内容
        setForm((prev) => ({
          ...prev,
          studentId: null,
          studentName: '',
          nickname: '',
          topic: '',
          performance: '',
        }));
        setSelectedIds([]);
        toast.info('已归档，可以继续填下一个学生');
        return;
      }

      // 小组课归档后去第一个学生档案；1 对 1 留在结果页，避免家长链接入口被立即跳走。
      const targetId = isGroup ? selectedIds[0] : null;
      if (targetId) {
        redirectTimer.current = setTimeout(() => navigate('/students/' + targetId), 1200);
      }
    } catch (err: any) {
      toast.error('保存失败：' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    const ok = await copyText(editing ? draft : content);
    ok ? toast.success('已复制回访内容，可直接发送给家长') : toast.error('复制失败，请手动选择文本复制');
  };

  const createParentViewLink = async (parentOpenId?: string): Promise<boolean> => {
    if (!savedFollowupId) {
      toast.error('请先保存回访，再生成家长链接');
      return false;
    }
    setCreatingParentView(true);
    try {
      const data = await api.post(`/parent-view/followup/${savedFollowupId}`, {
        expiresDays: 30,
        ...(parentOpenId ? { parentOpenId } : {}),
      }) as {
        viewUrl?: string;
        accessToken?: string;
        pushResult?: { status: 'sent' | 'skipped' | 'failed'; reason?: string; error?: string };
      };
      const viewUrl = data.viewUrl || (data.accessToken ? `/parent-view/${data.accessToken}` : '');
      if (!viewUrl) throw new Error('服务端未返回家长链接');
      const absoluteUrl = new URL(viewUrl, window.location.origin).href;
      const copied = await copyText(absoluteUrl);
      if (copied) {
        toast.success('家长链接已复制，可发送给家长（30 天内有效）');
      } else {
        toast.error('链接已生成，但复制失败，请检查浏览器剪贴板权限后重试');
      }
      if (data.pushResult?.status === 'sent') {
        toast.success('微信模板消息已推送，家长可打开链接或小程序卡片查看');
      } else if (data.pushResult?.status === 'skipped') {
        toast.info('链接已生成；微信推送未配置，请直接分享链接');
      } else if (data.pushResult?.status === 'failed') {
        toast.error(`链接已生成，但微信推送失败：${data.pushResult.error || data.pushResult.reason || '未知原因'}`);
      }
      return true;
    } catch (error) {
      toast.error('生成家长链接失败：' + (error instanceof Error ? error.message : '请稍后重试'));
      return false;
    } finally {
      setCreatingParentView(false);
    }
  };

  /** 手机上直接拉起系统分享面板 → 微信，省掉"复制→切微信→找会话" */
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  /** 分享任意一段文本；不传就分享当前完整回访 */
  const handleShare = async (text?: string) => {
    const body = (text !== undefined ? text : editing ? draft : content).trim();
    if (!body) return;
    try {
      await navigator.share({ title: '课后回访', text: body });
    } catch (err: any) {
      // 用户取消（AbortError）不算失败，不打扰
      if (err?.name !== 'AbortError') {
        toast.error('分享失败，可改用复制');
      }
    }
  };

  /** ① 打开「套用到同班」对话框，先列出同班同学 */
  const openApplyClass = useCallback(async () => {
    if (!savedFollowupId) {
      toast.error('请先保存回访，再使用「套用到同班」功能');
      return;
    }
    try {
      const classmates = await loadFollowUpClassmates(savedFollowupId);
      setClassmates(classmates);
      setCopyTopic(!!form.topic.trim());
      setCopyPerformance(!!form.performance.trim());
      setCopyContent(!!content.trim());
      setCopyMastery(!!form.mastery.trim());
      setShowApplyClass(true);
    } catch (e: any) {
      toast.error(e.message || '查询同班同学失败');
    }
  }, [savedFollowupId, form.topic, form.performance, content, form.mastery]);

  /** ① 把勾选的字段套用到同班同学 */
  const applyToClass = useCallback(async () => {
    if (!savedFollowupId) {
      toast.error('请先保存回访，再使用「套用到同班」功能');
      return;
    }
    if (!copyTopic && !copyPerformance && !copyContent && !copyMastery) {
      toast.error('请至少勾选一项要复制的字段');
      return;
    }
    setApplyingClass(true);
    try {
      await applyFollowUpToClass(savedFollowupId, { topic: copyTopic, performance: copyPerformance, content: copyContent, mastery: copyMastery });
      const what = [copyTopic && '主题', copyPerformance && '表现', copyContent && '内容', copyMastery && '掌握'].filter(Boolean).join('、');
      toast.success('已把' + what + '套用到同班同学，可再逐个微调');
      setShowApplyClass(false);
    } catch (e: any) {
      toast.error(e.message || '套用失败');
    } finally {
      setApplyingClass(false);
    }
  }, [savedFollowupId, copyTopic, copyPerformance, copyContent, copyMastery]);

  /**
   * 快捷短语：历史学到的用词优先，内置通用词按用户偏好决定是否参与。
   * 放在渲染前算好——内联 IIFE 会让作用域和 JSX 结构都变乱。
   */
  const mergedPhrases = (() => {
    const seen = new Set<string>();
    const list: { text: string; tone: 'good' | 'warn' }[] = [];

    for (const t of historyPhrases) {
      if (seen.has(t)) continue;
      seen.add(t);
      list.push({ text: t, tone: 'good' });
    }

    if (preferences.phraseMode === 'mixed') {
      for (const p of PERFORMANCE_PHRASES) {
        if (seen.has(p.text)) continue;
        seen.add(p.text);
        list.push(p);
      }
    }

    return list.slice(0, 18);
  })();

  /** 触屏设备：拖拽和快捷键粘贴都不适用，改用拍照/相册入口 */
  const isTouch =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);

  const finalContent = editing ? draft : content;
  const words = countWords(finalContent);
  /** 字数区间随覆盖的板块数放宽 */
  const wordRange = followUpWordRange(form.modules.length);
  const wordsOk = words >= wordRange.min && words <= wordRange.max;
  const canGenerate =
    !!form.topic.trim() &&
    !!form.performance.trim() &&
    (isGroup ? selectedIds.length > 0 : !!form.studentName.trim());

  // 命令面板 / 全局快捷键的落点：此前 App.tsx 只 dispatch 事件、没人监听，这些命令点了毫无反应
  useAppCommand('save', () => { void save(); });
  useAppCommand('generate', () => { void generate(); }, canGenerate);
  useAppCommand('copy', () => { void handleCopy(); });
  useAppCommand('applyLast', applyLast);


  const gradeOptions = GRADES.map((g) => ({ value: g, label: g }));
  const subjectOptions = SUBJECTS.map((s) => ({ value: s, label: s }));

  return (
    <div className="space-y-6 animate-fade-up">
      {/* 头部 */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-800 dark:text-slate-100">课后回访</h1>
          <p className="mt-1 text-sm text-slate-400 dark:text-slate-500">填写课堂信息，AI 生成规范的课后反馈</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* 跨设备同步状态：让用户知道"手机上传的图会不会自动出现" */}
          <div
            data-testid="sync-status"
            title={
              peerCount > 0
                ? '另一台设备也在编辑，改动会实时同步'
                : '已连接，在手机上打开同一地址即可实时联动'
            }
            className={cn(
              'flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs shadow-soft ring-1',
              !connected
                ? 'bg-slate-50 dark:bg-slate-900/50 text-slate-400 dark:text-slate-500 ring-slate-100 dark:ring-slate-800'
                : peerCount > 0
                ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-emerald-200'
                : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 ring-slate-100 dark:ring-slate-800'
            )}
          >
            {connected ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            <span className="font-medium">
              {!connected
                ? '同步已断开'
                : peerCount > 0
                ? '已连接 ' + peerCount + ' 台设备'
                : '跨设备同步中'}
            </span>
          </div>

          <div className="flex items-center gap-2 rounded-xl bg-white dark:bg-slate-900 px-3.5 py-2 text-xs shadow-soft ring-1 ring-slate-100 dark:ring-slate-800">
            <Sparkles className="h-3.5 w-3.5 text-brand-500" />
            <span className="font-medium text-slate-600 dark:text-slate-300">{providerLabel}</span>
          </div>

          {/* 草稿历史按钮 */}
          <button
            type="button"
            onClick={() => {
              setShowHistoryPanel(!showHistoryPanel);
              if (!showHistoryPanel) loadDraftHistory();
            }}
            className={cn(
              'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs shadow-soft ring-1 transition-all duration-200',
              showHistoryPanel
                ? 'bg-brand-50 text-brand-700 dark:text-brand-300 ring-brand-200 dark:ring-brand-800/50 shadow-soft'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-100 dark:ring-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
            )}
            title={showHistoryPanel ? '关闭历史面板' : '查看草稿历史（最近 20 条自动保存）'}
          >
            <History className="h-3.5 w-3.5" />
            <span className="font-medium">草稿历史</span>
          </button>
          <UnifiedDraftPanel
            entityType="followup"
            entityId={savedFollowupId}
            currentContent={form}
            autoSave
            disabled={!savedFollowupId}
            onRestore={(content: FormState) => setForm(content)}
          />
        </div>
      </div>

      {/* 草稿历史侧边面板 */}
      {showHistoryPanel &&
        createPortal(
          <div
            className="fixed inset-0 z-50 lg:hidden"
            onClick={() => setShowHistoryPanel(false)}
            aria-hidden="true"
          >
            <div className="absolute inset-0 bg-black/30" />
          </div>,
          document.body
        )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* ===== 左侧：信息录入 ===== */}
        <div className="space-y-6">
          {/* 课堂信息 */}
          <Card>
            <CardHeader
              title="课堂信息"
              description={
                isGroup
                  ? '小组课文案不含学生姓名，可一次归档给多名学生'
                  : '选择学生可自动填充年级与学科'
              }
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
                      form.modules.length >= FOLLOWUP_MIN_BLOCKS
                        ? 'text-emerald-600'
                        : 'text-amber-600'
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
                        DEFAULT_FOLLOWUP_MODULES.every(m => form.modules.includes(m))
                        ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-emerald-200 shadow-soft'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                    )}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    标准 5 板块
                  </button>
                  <button
                    type="button"
                    title="针对弱项：错题专练+成绩分析+阶测反馈+规划调整（4 板块，专项提升）"
                    onClick={() => setForm((prev) => ({ ...prev, modules: ['mistake_drill', 'grade_analysis', 'stage_test', 'plan_adjust'] }))}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ring-1 transition-all duration-200',
                      form.modules.length === 4 &&
                        (['mistake_drill', 'grade_analysis', 'stage_test', 'plan_adjust'] as const).every(m => form.modules.includes(m))
                        ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 ring-amber-200 shadow-soft'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50'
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
                        (['class_content', 'homework_assign'] as const).every(m => form.modules.includes(m))
                        ? 'bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 ring-sky-200 shadow-soft'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50'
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
                      <span className="text-xs text-slate-400 dark:text-slate-500">{g.hint}</span>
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
                                : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                            )}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <p className="mt-1 text-xs leading-relaxed text-slate-400 dark:text-slate-500">
                  每个板块在内容里单独成一段；建议勾选 {FOLLOWUP_MIN_BLOCKS} 个以上（学校口径），
                  少于 {FOLLOWUP_MIN_BLOCKS} 个也能生成。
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
                            : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        )}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-400 dark:text-slate-500">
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
                    <span data-testid="selected-count" className="text-xs text-slate-400 dark:text-slate-500">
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
                            className="rounded-lg px-2 py-1.5 text-xs text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
                          >
                            取消
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {students.length === 0 ? (
                    <p className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-3 text-xs text-slate-400 dark:text-slate-500">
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
                              on ? 'bg-brand-50 ring-1 ring-brand-200 dark:ring-brand-800/50' : 'hover:bg-white dark:hover:bg-slate-900'
                            )}
                          >
                            <span
                              className={cn(
                                'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                                on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              )}
                            >
                              {on && <Check className="h-3 w-3" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-slate-700 dark:text-slate-200">{s.name}</span>
                              <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500">
                                {s.grade} · {s.subject}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <p className="mt-2 text-xs leading-relaxed text-slate-400 dark:text-slate-500">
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
                            : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        )}
                      >
                        {n} 次课
                      </button>
                    );
                  })}
                </div>
                {form.sessionCount > 1 && (
                  <p className="mt-2 text-xs leading-relaxed text-slate-400 dark:text-slate-500">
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
                placeholder={
                  form.sessionCount > 1 ? '如：分数加减法、分数乘法' : '如：分数加减法运算'
                }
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
                  <span className="text-xs text-slate-400 dark:text-slate-500">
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
                    className="text-xs text-slate-400 dark:text-slate-500 underline-offset-2 transition-colors hover:text-brand-600 hover:underline"
                  >
                    {preferences.phraseMode === 'mixed' ? '含内置通用词' : '仅用我的历史'}
                  </button>
                </div>

                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {mergedPhrases.length === 0 ? (
                    <p className="text-xs text-slate-400 dark:text-slate-500">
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
                          onClick={() =>
                            setForm({ ...form, performance: appendPhrase(form.performance, p.text) })
                          }
                          className={cn(
                            'rounded-full px-2.5 py-1 text-xs ring-1 transition-colors',
                            active
                              ? p.tone === 'good'
                                ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-emerald-200'
                                : 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 ring-amber-200'
                              : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900/50'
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
                          'hover:data-[on=false]:bg-slate-100 dark:bg-slate-800'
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

          {/* 课堂图片 */}
          <Card>
            <CardHeader
              title="课堂图片"
              description={`流程打卡要求不少于 ${PHOTO_MIN} 张；支持粘贴截图、拖拽或点击上传`}
              icon={<ImagePlus className="h-4 w-4" />}
              action={
                <div className="flex items-center gap-2">
                  {images.length > 0 && (
                    <Badge tone={images.length >= PHOTO_MIN ? 'success' : 'warning'}>
                      {images.length} / {PHOTO_MIN} 张
                    </Badge>
                  )}
                  {images.length > 0 && !extractingObservations && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={extractObservations}
                      icon={<Sparkles className="h-3.5 w-3.5" />}
                      className="gap-1"
                    >
                      提取观察
                    </Button>
                  )}
                  {images.length > 0 && extractingObservations && (
                    <Button variant="outline" size="sm" disabled>
                      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
                      提取中…
                    </Button>
                  )}
                </div>
              }
            />
            <div className="p-5">
              <div
                data-testid="dropzone"
                onPaste={onPaste}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);

                  // 必须在事件内同步提取：事件结束后 dataTransfer 会被清空
                  const { files } = extractDroppedImages(e.dataTransfer);

                  uploadFiles(files, 'drop');
                }}
                onClick={() => fileRef.current?.click()}
                className={cn(
                  'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-all duration-200',
                  dragging
                    ? 'border-brand-400 bg-brand-50/60 dark:bg-brand-900/30'
                    : 'border-slate-200 dark:border-slate-700/60 hover:border-brand-300 hover:bg-slate-50/60 dark:hover:bg-slate-900/50'
                )}
              >
                {uploading ? (
                  <>
                    <UploadCloud className="mb-2 h-7 w-7 animate-pulse text-brand-400" />
                    <p className="text-sm text-slate-500 dark:text-slate-400">上传中…</p>
                  </>
                ) : (
                  <>
                    <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-brand-50">
                      <ImagePlus className="h-5 w-5 text-brand-500" />
                    </div>
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                      {isTouch ? '拍照或从相册选择' : '点击上传或粘贴图片'}
                    </p>
                    <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">支持 JPG / PNG / WebP，单张最大 10MB</p>
                  </>
                )}

                {/* 手机端：直接调起相机拍作业，省掉"先拍照再选图" */}
                {isTouch && (
                  <div className="mt-3 flex justify-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        cameraRef.current?.click();
                      }}
                      className="flex items-center gap-1.5 rounded-lg bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-200 dark:ring-brand-800/50"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      拍照
                    </button>
                  </div>
                )}

                <input
                  ref={fileRef}
                  data-testid="file-input"
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) uploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                {/* capture=environment 让手机直接开后置摄像头 */}
                <input
                  ref={cameraRef}
                  data-testid="camera-input"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) uploadFiles(e.target.files, 'picker');
                    e.target.value = '';
                  }}
                />
              </div>

              {images.length > 0 && (
                <div className="mt-3 grid grid-cols-4 gap-2.5">
                  {images.map((img, i) => (
                    <div key={i} className="group relative aspect-square overflow-hidden rounded-xl ring-1 ring-slate-200 dark:ring-slate-700">
                      <img
                        src={'/uploads/' + img}
                        alt={'图片 ' + (i + 1)}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <button
                        data-testid="remove-image"
                        title="移除图片"
                        onClick={() => {
                          // 顺带删除服务端的暂存文件（没保存回访的图不该留盘）。
                          // 已提交的正式归档会被接口拒绝，这里静默忽略即可。
                          api
                            .request('/upload', {
                              method: 'DELETE',
                              body: JSON.stringify({ path: img }),
                            })
                            .catch(() => {});
                          setImages((prev) => prev.filter((_, idx) => idx !== i));
                        }}
                        className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/60 text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* ===== 右侧：AI 生成 ===== */}
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="AI 生成回访"
              description="内容生成后可自由编辑"
              icon={<Wand2 className="h-4 w-4" />}
            />
            <div className="p-5">
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <Badge tone="brand">{form.subject}</Badge>
                <Badge tone="neutral">{form.grade}</Badge>
                {form.studentName && <Badge tone="violet">{form.studentName}</Badge>}
                {images.length > 0 && <Badge tone="info">{images.length} 张图片</Badge>}
              </div>

              {!canGenerate && (
                <div className="mb-4 flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/30 px-4 py-3 ring-1 ring-amber-100 dark:ring-amber-900/50">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  <p className="text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                    请先填写学生姓名、课程主题和课堂表现，然后即可生成回访内容。
                  </p>
                </div>
              )}

              <Button
                variant="gradient"
                size="lg"
                className="w-full"
                loading={generating}
                disabled={!canGenerate}
                onClick={generate}
                icon={!generating ? <Sparkles className="h-4 w-4" /> : undefined}
              >
                {generating
                  ? 'AI 正在生成… ' + elapsed + 's'
                  : content
                  ? '重新生成'
                  : '生成课后回访内容'}
              </Button>

              {generating && (
                <div className="mt-2 flex items-center justify-center gap-3">
                  <button
                    onClick={cancelGenerate}
                    className="text-xs font-medium text-slate-400 dark:text-slate-500 underline-offset-2 transition-colors hover:text-slate-600 dark:hover:text-slate-300 hover:underline"
                  >
                    取消生成
                  </button>
                  {elapsed >= 20 && (
                    <span className="text-xs text-amber-600">
                      已 {elapsed} 秒，通常 60 秒内返回
                    </span>
                  )}
                </div>
              )}

              {regenerating && (
                <p className="mt-2 text-center text-xs text-brand-600">
                  首轮字数不达标，正在重新生成…
                </p>
              )}

              {generationError && !generating && (
                <div className="mt-3 p-3 rounded-xl bg-red-50 dark:bg-red-900/30 ring-1 ring-red-100">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                    <div className="flex-1">
                      <p className="text-xs font-medium text-red-700 dark:text-red-300">AI 生成失败</p>
                      <p className="mt-1 text-xs text-red-600 font-mono">{generationError.message}</p>
                      {generationError.status && (
                        <p className="mt-1 text-xs text-red-500">HTTP {generationError.status}</p>
                      )}
                      {generationError.detail && (
                        <details className="mt-2">
                          <summary className="text-xs text-red-500 cursor-pointer underline">查看完整错误详情</summary>
                          <pre className="mt-1 text-[10px] text-red-400 bg-red-100 dark:bg-red-900/40 p-2 rounded overflow-auto max-h-24 whitespace-pre-wrap">
                            {JSON.stringify(generationError.detail, null, 2)}
                          </pre>
                        </details>
                      )}
                    </div>
                  </div>
                </div>
              )}

            </div>
          </Card>

          {/* 生成结果 */}
          {content ? (
            <Card className="animate-fade-up">
              <CardHeader
                title="回访内容"
                description={
                  form.modules.length > 1
                    ? form.modules.length + ' 个板块 + 学生收获 · 课后任务'
                    : '课堂内容 · 学生收获 · 课后任务'
                }
                icon={<MessageSquareText className="h-4 w-4" />}
                action={
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset',
                        wordsOk
                          ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 ring-emerald-200'
                          : 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 ring-amber-200'
                      )}
                    >
                      {words} 字
                    </span>
                    {!generating && (
                    <>
                    <button
                      onClick={handleCopy}
                      title="复制全文"
                      className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 transition-colors hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </button>
                    {/* 手机：直接拉起系统分享 → 微信，省掉找会话的步骤与贴错人的风险 */}
                    {canShare && (
                      <button
                        onClick={() => handleShare()}
                        title="分享到微信等应用"
                        className="flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-200 dark:ring-brand-800/50 transition-colors hover:bg-brand-100 dark:hover:bg-brand-900/50"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        分享
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void createParentViewLink()}
                      disabled={!savedFollowupId || creatingParentView}
                      title={savedFollowupId ? '生成家长查阅链接并复制，有效期 30 天' : '请先保存回访，再生成家长链接'}
                      className="flex items-center gap-1 rounded-lg bg-violet-50 dark:bg-violet-900/40 px-2.5 py-1 text-xs font-medium text-violet-700 dark:text-violet-300 ring-1 ring-violet-200 transition-colors hover:bg-violet-100 dark:hover:bg-violet-900/40 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {creatingParentView ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                      家长链接
                    </button>
                    <ParentViewPushButton
                      disabled={!savedFollowupId}
                      loading={creatingParentView}
                      onPush={createParentViewLink}
                    />
                    <button
                      onClick={() => void openApplyClass()}
                      title="把这份回访的主题/表现/内容套用到同班同学，再逐个微调"
                      className="flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-200 dark:ring-brand-800/50 transition-colors hover:bg-brand-100 dark:hover:bg-brand-900/50"
                    >
                      <Users className="h-3.5 w-3.5" />
                      套用到同班
                    </button>
                    <button
                      onClick={() => {
                        if (editing) {
                          // 点「完成」要把编辑结果合回 content，否则用户改了就白改了
                          setContent(draft.trim());
                        } else {
                          // 进入编辑时以当前内容为起点，而不是空白文本框
                          setDraft(content);
                        }
                        setEditing(!editing);
                      }}
                      className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 transition-colors hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      {editing ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                      {editing ? '完成' : '编辑'}
                    </button>
                    </>
                    )}
                  </div>
                }
              />
              <div className="p-5">
                {!wordsOk && !generating && (
                  <div className="mb-3 flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-900/30 px-3.5 py-2.5 ring-1 ring-amber-100 dark:ring-amber-900/50">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {`当前 ${words} 字，需 ${wordRange.min}–${wordRange.max} 字（${form.modules.length} 个板块）可点击「重新生成」或手动编辑。`}
                    </p>
                  </div>
                )}

                {generating && (
                  <div className="mb-3 flex items-center gap-2 text-xs text-brand-600">
                    <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-brand-500" />
                    正在生成中，文字会实时出现…
                  </div>
                )}

                {editing ? (
                  <textarea
                    value={draft}
                    onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                      // 跨设备同步：标记本地刚改过，3 秒内远端推送不覆盖这个字段
                      markLocalEdit('draft');
                      setDraft(e.target.value);
                    }}
                    rows={16}
                    aria-label="课后回访内容"
                    data-sync-field="draft"
                    placeholder="在这里直接修改回访内容"
                    className="w-full resize-none rounded-xl border border-slate-200 dark:border-slate-700/60 px-4 py-3 text-sm leading-relaxed outline-none transition-all focus:border-brand-400 focus:ring-4 focus:ring-brand-500/10"
                  />
                ) : (
                  <div
                    data-testid="generated-content"
                    className="whitespace-pre-wrap rounded-xl bg-slate-50 dark:bg-slate-900/50 px-4 py-3.5 text-sm leading-[1.9] text-slate-700 dark:text-slate-200 ring-1 ring-slate-100 dark:ring-slate-800"
                  >
                    {content}
                  </div>
                )}

                <Button
                  variant={wordsOk ? 'primary' : 'outline'}
                  size="lg"
                  className="mt-4 w-full"
                  loading={saving}
                  onClick={save}
                  icon={!saving ? <Save className="h-4 w-4" /> : undefined}
                >
                  {saving ? '保存中…' : wordsOk ? '保存并归档到学生档案' : '仍要保存（建议先调整字数）'}
                </Button>

                {/* 一天补写多份时，省掉"跳转→返回"的往返 */}
                <label className="mt-2.5 flex cursor-pointer items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={keepGoing}
                    onChange={(e) => setKeepGoing(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-brand-600 focus:ring-brand-500"
                  />
                  保存后继续填下一个学生（不跳转）
                </label>
              </div>
            </Card>
          ) : (
            <Card>
              <EmptyState
                icon={generating ? <Sparkles className="h-7 w-7 animate-pulse" /> : <Wand2 className="h-7 w-7" />}
                title={generating ? 'AI 正在撰写回访内容… ' + elapsed + 's' : '等待生成'}
                description={
                  generating
                    ? '正在分析课堂信息与图片，请稍候'
                    : '填写左侧课堂信息后，点击上方按钮生成回访内容'
                }
              />
            </Card>
          )}
        </div>
      </div>

      {/* 双向引用面板：已保存的回访才有 ID 可建立引用 */}
      {savedFollowupId && (
        <div className="mt-6">
          <ReferencePanel
            entityType="followup"
            entityId={savedFollowupId}
            currentEntityLabel="本回访"
          />
        </div>
      )}

      {/* 学生画像面板：选了学生才有 ID 可显示画像 */}
      {form.studentId && (
        <div className="mt-6">
          <StudentProfilePanel
            studentId={form.studentId as number}
            studentName={form.studentName}
            entityType="followup"
            entityId={savedFollowupId ?? undefined}
          />
        </div>
      )}

      {/* 草稿历史侧边栏（桌面端） */}
      {showHistoryPanel && (
        <aside className="fixed right-0 top-0 h-full w-96 lg:static lg:h-auto lg:w-auto lg:grid-cols-1" style={{ zIndex: 40 }}>
          <div className="lg:col-span-1">
            <Card className="h-full flex flex-col">
              <CardHeader
                title="草稿历史"
                description="最近 20 条自动保存记录，点击可恢复"
                icon={<Archive className="h-4 w-4" />}
                action={
                  draftHistory.length > 0 ? (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm('确定清空所有草稿历史吗？')) return;
                        try {
                          await api.clearDraftHistory();
                          setDraftHistory([]);
                          toast.success('已清空历史');
                        } catch (err: any) {
                          toast.error('清空失败：' + err.message);
                        }
                      }}
                      className="text-xs text-red-500 hover:underline"
                    >
                      清空全部
                    </button>
                  ) : null
                }
              />
              <div className="flex-1 overflow-y-auto p-4">
                {loadingHistory ? (
                  <div className="flex items-center justify-center h-32">
                    <Loader2 className="h-6 w-6 animate-spin text-brand-500" />
                  </div>
                ) : draftHistory.length === 0 ? (
                  <div className="text-center py-8 text-slate-400 dark:text-slate-500">
                    <History className="mx-auto h-10 w-10 mb-2 opacity-50" />
                    <p className="text-sm">暂无草稿历史</p>
                    <p className="text-xs mt-1">编辑内容时会自动记录</p>
                  </div>
                ) : (
                  <ul className="space-y-3" role="list">
                    {draftHistory.map((item) => (
                      <li
                        key={item.id}
                        onClick={() => restoreDraft(item)}
                        className="group relative p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 ring-1 ring-slate-100 dark:ring-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 hover:ring-slate-200 dark:hover:ring-slate-700 transition-all cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2 pr-8">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-xs mb-1">
                              <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                                {item.payload?.form?.studentName || item.payload?.form?.topic || '未命名草稿'}
                              </span>
                              <span className="text-slate-400 dark:text-slate-500 whitespace-nowrap">
                                {relativeTime(item.createdAt)}
                              </span>
                              <span
                                className={cn(
                                  'rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset',
                                  item.source === 'ai'
                                    ? 'bg-purple-50 text-purple-700 dark:text-purple-300 ring-purple-200'
                                    : item.source === 'manual'
                                    ? 'bg-brand-50 text-brand-700 dark:text-brand-300 ring-brand-200 dark:ring-brand-800/50'
                                    : 'bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700'
                                )}
                              >
                                {item.source === 'ai' ? 'AI' : item.source === 'manual' ? '手动' : '自动'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                              {item.payload?.content
                                ? item.payload.content.slice(0, 80) + '…'
                                : item.payload?.draft
                                ? item.payload.draft.slice(0, 80) + '…'
                                : item.payload?.form?.performance
                                ? item.payload.form.performance.slice(0, 80) + '…'
                                : '无内容预览'}
                            </div>
                            {item.payload?.form?.modules?.length && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {item.payload.form.modules.slice(0, 4).map((m: FollowUpModule) => (
                                  <span
                                    key={m}
                                    className="rounded px-1.5 py-0.5 text-[10px] bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 ring-1 ring-slate-200 dark:ring-slate-700"
                                  >
                                    {FOLLOWUP_MODULE_LABELS[m] || m}
                                  </span>
                                ))}
                                {item.payload.form.modules.length > 4 && (
                                  <span className="rounded px-1.5 py-0.5 text-[10px] bg-white dark:bg-slate-900 text-slate-400 dark:text-slate-500 ring-1 ring-slate-200 dark:ring-slate-700">
                                    +{item.payload.form.modules.length - 4}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => deleteDraft(item.id, e)}
                            className="absolute right-2 top-2 opacity-0 group-hover:opacity-100 text-slate-300 dark:text-slate-500 hover:text-red-500 transition-opacity p-1"
                            aria-label="删除此历史记录"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
                          <span>点击恢复此版本</span>
                          <RotateCcw className="h-3 w-3" />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
          </div>
        </aside>
      )}

      {/* ① 套用到同班弹窗 */}
      <Modal
        open={showApplyClass}
        onClose={() => setShowApplyClass(false)}
        title="套用到同班同学"
        description="同一个班（同年级·学科·学期）的学生，回访的「课程主题」「课堂表现」「回访内容」高度相似。写好一份后批量套用，再逐个微调个性部分，省去重复写。"
        size="md"
        footer={
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-400 dark:text-slate-500">
              {classmates.length > 0 ? `将套用到 ${classmates.length} 位同班同学` : '没有同班同学'}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setShowApplyClass(false)}>取消</Button>
              <Button
                icon={<Users className="h-4 w-4" />}
                disabled={classmates.length === 0 || (!copyTopic && !copyPerformance && !copyContent && !copyMastery)}
                loading={applyingClass}
                onClick={() => void applyToClass()}
              >
                套用
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* 选要套用哪部分 */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">选择要套用的部分</p>
            <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-500"
                checked={copyTopic}
                onChange={(e) => setCopyTopic(e.target.checked)}
                disabled={!form.topic.trim()}
              />
              <span className="flex-1">
                <span className="block text-sm text-slate-700 dark:text-slate-200">课程主题</span>
                <span className="block text-xs text-slate-400 dark:text-slate-500">
                  {form.topic.trim() ? '把这份主题套用过去' : '本回访主题为空，无可套用'}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-500"
                checked={copyPerformance}
                onChange={(e) => setCopyPerformance(e.target.checked)}
                disabled={!form.performance.trim()}
              />
              <span className="flex-1">
                <span className="block text-sm text-slate-700 dark:text-slate-200">课堂表现</span>
                <span className="block text-xs text-slate-400 dark:text-slate-500">
                  {form.performance.trim() ? '把这份表现套用过去' : '本回访表现为空，无可套用'}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-500"
                checked={copyContent}
                onChange={(e) => setCopyContent(e.target.checked)}
                disabled={!content.trim()}
              />
              <span className="flex-1">
                <span className="block text-sm text-slate-700 dark:text-slate-200">回访内容</span>
                <span className="block text-xs text-slate-400 dark:text-slate-500">
                  {content.trim() ? '把这份内容套用过去' : '本回访内容为空，无可套用'}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 rounded-xl p-2.5 ring-1 ring-slate-100 dark:ring-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-500"
                checked={copyMastery}
                onChange={(e) => setCopyMastery(e.target.checked)}
                disabled={!form.mastery.trim()}
              />
              <span className="flex-1">
                <span className="block text-sm text-slate-700 dark:text-slate-200">掌握程度</span>
                <span className="block text-xs text-slate-400 dark:text-slate-500">
                  {form.mastery.trim() ? '把这份掌握程度套用过去' : '本回访掌握程度为空，无可套用'}
                </span>
              </span>
            </label>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              图片/学生姓名/年级学科等各自不同的字段不会被套用。
            </p>
          </div>

          {/* 同班同学列表 */}
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">同班同学</p>
            {loadingClassmates ? (
              <p className="text-xs text-slate-400 dark:text-slate-500">查询中…</p>
            ) : classmates.length === 0 ? (
              <p className="text-xs text-slate-400 dark:text-slate-500">
                没有同班同学。只有同年级·学科·学期的回访才会出现在这里。
              </p>
            ) : (
              <ul className="max-h-40 space-y-1 overflow-auto">
                {classmates.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900/50 px-2.5 py-1.5 text-xs">
                    <span className="text-slate-700 dark:text-slate-200">{c.studentName}</span>
                    <span className="text-slate-400 dark:text-slate-500">
                      {c.hasTopic ? '有主题' : '无主题'} · {c.hasPerformance ? '有表现' : '无表现'} ·
                      {c.hasContent ? '有内容' : '无内容'} · {c.hasMastery ? '有掌握' : '无掌握'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Modal>

      {/* 多模态观察预览/编辑面板 */}
      <Modal
        open={showObservationPanel}
        onClose={() => setShowObservationPanel(false)}
        title="图片观察提取"
        description="AI 从课堂图片中识别出的教学信息。请检查、修改或删除后，再点击「生成回访」将观察作为上下文传给 AI。"
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setShowObservationPanel(false)}>稍后处理</Button>
            <Button
              variant="primary"
              onClick={() => {
                setShowObservationPanel(false);
                void generate();
              }}
              disabled={!canGenerate}
            >
              生成回访
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* 观察列表 */}
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {observations.length === 0 ? (
              <div className="text-center py-8 text-slate-400 dark:text-slate-500">
                <p className="text-sm">未识别出观察信息</p>
                <p className="text-xs mt-1">可能是图片模糊或内容关联度不高</p>
              </div>
            ) : (
              observations.map((obs, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 ring-1 ring-slate-100 dark:ring-slate-800"
                >
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset mt-0.5',
                      MULTIMODAL_OBSERVATION_TYPE_COLORS[obs.type]
                    )}
                  >
                    {MULTIMODAL_OBSERVATION_TYPE_LABELS[obs.type]}
                  </span>

                  {/* 详情编辑 */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs text-slate-400 dark:text-slate-500">图片 {obs.evidence_image_index + 1}</span>
                      <button
                        type="button"
                        onClick={() => setObservations((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-slate-300 dark:text-slate-500 hover:text-red-500 transition-colors p-1"
                        aria-label="删除此观察"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <textarea
                      value={obs.detail}
                      onChange={(e) => setObservations((prev) => prev.map((o, i) => i === idx ? { ...o, detail: e.target.value } : o))}
                      rows={2}
                      className="w-full resize-none rounded-lg border border-slate-200 dark:border-slate-700/60 px-3 py-2 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/10"
                      placeholder="观察详情"
                    />
                  </div>
                </div>
              )))}
          </div>

          {/* 添加观察按钮 */}
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setObservations((prev) => [
              ...prev,
              { type: 'other', detail: '', evidence_image_index: images.length > 0 ? 0 : 0 }
            ])}
          >
            <span className="flex items-center justify-center gap-1.5">
              <span className="h-4 w-4 rounded-full border border-dashed border-slate-300 dark:border-slate-600" />
              添加观察
            </span>
          </Button>

          {/* 观察文本预览 */}
          {observations.length > 0 && (
            <details className="group">
              <summary className="flex items-center justify-between cursor-pointer text-xs text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
                <span>生成的观察文本预览（将作为上下文传给 AI）</span>
                <span className="transition-transform group-open:rotate-180">▼</span>
              </summary>
              <div className="mt-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap font-mono max-h-40 overflow-auto">
                {observations
                  .map((obs) => `【${MULTIMODAL_OBSERVATION_TYPE_LABELS[obs.type]}】图片${obs.evidence_image_index + 1}：${obs.detail}`)
                  .join('\n')}
              </div>
            </details>
          )}
        </div>
      </Modal>

      {/* 移动端抽屉遮罩 */}
      {showHistoryPanel &&
        createPortal(
          <div
            className="fixed inset-0 z-50 lg:hidden"
            onClick={() => setShowHistoryPanel(false)}
            aria-hidden="true"
          >
            <div className="absolute inset-0 bg-black/30" />
          </div>,
          document.body
        )}
    </div>
  );
}

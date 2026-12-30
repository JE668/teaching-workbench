import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudentDossierDrawer from './StudentDossierDrawer';
import type { StudentDossier } from '../../lib/studentDossier';

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('../../lib/studentDossier', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/studentDossier')>();
  return { ...actual, fetchStudentDossier: (...args: unknown[]) => fetchMock(...args) };
});

function fixture(): StudentDossier {
  return {
    reportId: 7,
    studentId: 'S1',
    date: '2026-12-24',
    generatedAt: '2026-12-24T08:00:00Z',
    report: { statMonth: '2026-12', centerName: '中心A', uploadedAt: '2026-12-22T09:00:00Z' },
    identity: { name: '张三', grade: '初二', manager: '李学管', sources: ['renewal_subject_detail'] },
    blocks: {
      rates: {
        status: 'ok',
        source: '续费明细',
        cutoff: '2026-12-22T09:00:00Z',
        reason: null,
        subjectRows: [
          {
            subject: '数学',
            subjectGroup: '数学组',
            teacher: '赵老师',
            remainingHours: 8,
            lastMonthStatus: '在读',
            courseProduct: '1对1',
            renewed: true,
            renewProduct: '1对1',
            renewHours: 20,
          },
          {
            subject: '英语',
            subjectGroup: '英语组',
            teacher: '钱老师',
            remainingHours: 5,
            lastMonthStatus: '在读',
            courseProduct: '1对1',
            renewed: null,
            renewProduct: null,
            renewHours: null,
          },
        ],
        student: {
          renewed: false,
          renewTime: null,
          firstEnrollDate: '2025-09-01',
          courseProduct: '1对1',
          type: '续费',
          classLast1: null,
          classLast2: null,
        },
      },
      balance: {
        status: 'ok',
        source: '科目余额 / 在册表',
        cutoff: '2026-12-23',
        reason: null,
        snapshotDate: '2026-12-23',
        registerSnapshotDate: '2026-12-23',
        register: { school: '实验中学', studentStatus: '在读', oooStatus: null, otmStatus: null, restQuantity: 18 },
        subjectRows: [
          {
            subject: '数学',
            subjectStatus: '在读',
            courseProduct: '1对1',
            remainingHours: 12,
            changeDate: '2026-12-20',
          },
          {
            subject: '英语',
            subjectStatus: '待开课',
            courseProduct: '1对1',
            remainingHours: 2,
            changeDate: '2026-12-19',
          },
        ],
        totals: {
          subjectHours: 14,
          registerHours: 18,
          studentHours: 18,
          studentSource: 'register',
          unallocatedHours: 4,
          pendingContractHours: 2,
          hasUnallocatedContract: true,
        },
      },
      plans: {
        status: 'ok',
        source: '周排课',
        cutoff: '2026-12-23T08:00:00Z',
        reason: null,
        idLinked: true,
        weeks: [
          {
            weekStart: '2026-12-21',
            weekEnd: '2026-12-27',
            plannedHours: 2,
            courseNum: 2,
            fetchedAt: '2026-12-23T08:00:00Z',
            rows: [
              {
                subject: '数学',
                teacher: '赵老师',
                productType: '1对1',
                studentStatus: '在读',
                chargeStatus: '已排',
                courseNum: 1,
                planHours: 1.5,
              },
            ],
          },
        ],
      },
      attendance: {
        status: 'ok',
        source: '逐节考勤',
        cutoff: '2026-12-23T09:00:00Z',
        reason: null,
        snapshotDate: '2026-12-23',
        statMonth: '2026-12',
        chargedHours: 2.5,
        rows: [
          {
            courseId: 'C1',
            courseDate: '2026-12-20',
            courseTime: '10:00',
            durationHours: 1.5,
            subject: '数学',
            teacherName: '赵老师',
            managerName: '李学管',
            attendStatus: '已上课',
            exceptionName: null,
            attended: true,
            charged: true,
            paidAt: '2026-12-20T10:00:00Z',
            campus: '中心A',
          },
          {
            courseId: 'C2',
            courseDate: '2026-12-21',
            courseTime: '10:00',
            durationHours: 2,
            subject: '数学',
            teacherName: '赵老师',
            managerName: '李学管',
            attendStatus: '已上课',
            exceptionName: null,
            attended: true,
            charged: false,
            paidAt: null,
            campus: '中心A',
          },
        ],
      },
      deposit: {
        status: 'ok',
        source: '预存券批次',
        cutoff: '2026-12-10',
        reason: null,
        fallbackFromReportId: 9,
        reportCouponCount: 5,
        rows: [
          {
            id: 11,
            employee: '王老师',
            amount: 500,
            createdAt: '2026-12-01T00:00:00Z',
            useStatus: '未使用',
            useRefundAt: null,
            contractNo: 'HT-1',
            payStatus: '已支付',
            grade: '初二',
            intendedGrade: '初三',
            remark: '周六确认',
          },
        ],
      },
      performance: {
        status: 'unlinked',
        source: '业绩表',
        cutoff: '2026-12-22T09:00:00Z',
        reason: '业绩表无学生 ID，同名同年级只是线索',
        idLinked: false,
        rows: [
          {
            person: '王老师',
            statMonth: '2026-12',
            contractType: '续费合同',
            productType: '一对多',
            student: '张三',
            grade: '初二',
            newAmount: 0,
            renewAmount: 500,
            totalAmount: 500,
            fetchedAt: '2026-12-22T09:00:00Z',
          },
        ],
      },
      actions: {
        status: 'ok',
        source: '今日行动 / 闭环台账',
        cutoff: null,
        reason: null,
        items: [],
        records: [
          {
            actionKey: 'hours:S1:数学',
            sourceReportId: 7,
            actionDate: '2026-12-24',
            studentId: 'S1',
            studentName: '张三',
            kind: 'hours',
            owner: '李学管',
            assignee: '王顾问',
            status: 'scheduled',
            channel: 'phone',
            note: '周六沟通',
            nextFollowDate: '2026-12-27',
            lastVerifiedDate: null,
            lastVerifiedReportId: null,
            autoClosed: false,
            closeReason: null,
            closedAt: null,
            openedAt: '2026-12-24 09:00:00',
            updatedAt: '2026-12-24 09:00:00',
          },
        ],
      },
    },
  };
}

beforeEach(() => {
  fetchMock.mockReset();
});

describe('StudentDossierDrawer 学生续费档案', () => {
  it('按学生 ID 聚合各模块，显示数据截至与错配提示，业绩只作线索不按姓名算合同', async () => {
    fetchMock.mockResolvedValueOnce(fixture());
    render(
      <StudentDossierDrawer reportId={7} studentId="S1" studentName="张三" date="2026-12-24" onClose={() => {}} />,
    );
    expect(await screen.findByText('续科与续生')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(7, 'S1', '2026-12-24');
    expect(screen.getByText('学生续费档案 · 张三')).toBeInTheDocument();
    const dossier = screen.getByTestId('student-dossier');
    expect(dossier).toHaveTextContent('身份来源：renewal_subject_detail');
    const rates = within(dossier).getByTestId('dossier-rates');
    expect(rates).toHaveTextContent('已对齐');
    expect(rates).toHaveTextContent('数据截至 2026-12-22T09:00:00Z');
    expect(rates).toHaveTextContent('数学赵老师是208在读');
    expect(rates).toHaveTextContent('英语钱老师未回填—5在读');
    expect(rates).toHaveTextContent('续生：否');
    const balance = within(dossier).getByTestId('dossier-balance');
    expect(balance).toHaveTextContent('学生总余额（在册表）18h');
    expect(balance).toHaveTextContent('科目余额合计14h');
    expect(balance).toHaveTextContent('未分配课时4h');
    expect(balance).toHaveTextContent('待开课科目余额2h');
    expect(balance).toHaveTextContent('存在未分配或待开课合同');
    expect(balance).toHaveTextContent('学籍状态 在读');
    expect(within(dossier).getByTestId('dossier-plans')).toHaveTextContent(
      '2026-12-21 ~ 2026-12-27 · 计划 2h / 2 课次',
    );
    const attendance = within(dossier).getByTestId('dossier-attendance');
    expect(attendance).toHaveTextContent('已扣费合计 2.5h');
    expect(attendance).toHaveTextContent('已扣费');
    expect(attendance).toHaveTextContent('未扣费');
    expect(within(dossier).getByTestId('dossier-deposit')).toHaveTextContent('批次 #9');
    expect(within(dossier).getByTestId('dossier-deposit')).toHaveTextContent('¥500');
    expect(within(dossier).getByTestId('dossier-performance')).toHaveTextContent(
      '仅同名 + 同年级的候选记录，不是已确认归属',
    );
    expect(within(dossier).getByTestId('dossier-performance')).toHaveTextContent('¥500');
    expect(within(dossier).getByTestId('dossier-actions')).toHaveTextContent('王顾问');
    expect(within(dossier).getByTestId('dossier-actions')).toHaveTextContent('已约定');
    expect(within(dossier).getByTestId('dossier-actions')).toHaveTextContent('周六沟通');
  });

  it('各模块无记录或未同步时显示原因，不用示例余额或空白零值冒充真实数据', async () => {
    const base = fixture();
    const missing: StudentDossier = {
      ...base,
      blocks: {
        rates: {
          ...base.blocks.rates,
          status: 'no_record',
          subjectRows: [],
          student: null,
          reason: '本批次有续费明细，但按学生 ID 没有找到该生',
        },
        balance: {
          ...base.blocks.balance,
          status: 'missing',
          snapshotDate: null,
          registerSnapshotDate: null,
          register: null,
          subjectRows: [],
          reason: '余额快照尚未同步',
          totals: {
            subjectHours: 0,
            registerHours: null,
            studentHours: null,
            studentSource: 'none',
            unallocatedHours: null,
            pendingContractHours: 0,
            hasUnallocatedContract: false,
          },
        },
        plans: { ...base.blocks.plans, status: 'missing', weeks: [], reason: '排课快照尚未同步' },
        attendance: {
          ...base.blocks.attendance,
          status: 'missing',
          snapshotDate: null,
          statMonth: null,
          rows: [],
          chargedHours: 0,
          reason: '逐节考勤尚未同步',
        },
        deposit: {
          ...base.blocks.deposit,
          status: 'unlinked',
          fallbackFromReportId: null,
          rows: [],
          reportCouponCount: 3,
          reason: '券上的学生 ID 没有匹配到该生（不按姓名猜）',
        },
        performance: { ...base.blocks.performance, status: 'no_record', rows: [], reason: '没有同名同年级候选' },
        actions: { ...base.blocks.actions, items: [], records: [] },
      },
    };
    fetchMock.mockResolvedValueOnce(missing);
    render(<StudentDossierDrawer reportId={7} studentId="S1" onClose={() => {}} />);
    expect(await screen.findByText('续科与续生')).toBeInTheDocument();
    expect(screen.getByTestId('dossier-rates')).toHaveTextContent('有数据源，但未找到该生记录');
    expect(screen.getByTestId('dossier-balance')).toHaveTextContent('该模块尚未同步');
    expect(screen.getByTestId('dossier-balance')).toHaveTextContent('余额快照尚未同步');
    expect(screen.getByTestId('dossier-balance')).not.toHaveTextContent('18h');
    expect(screen.getByTestId('dossier-plans')).toHaveTextContent('排课快照尚未同步');
    expect(screen.getByTestId('dossier-attendance')).toHaveTextContent('逐节考勤尚未同步');
    expect(screen.getByTestId('dossier-deposit')).toHaveTextContent('未能关联到学生 ID');
    expect(screen.getByTestId('dossier-deposit')).toHaveTextContent('不按姓名猜');
    expect(screen.getByTestId('dossier-performance')).toHaveTextContent('没有同名同年级候选');
    expect(screen.getByTestId('dossier-actions')).toHaveTextContent('没有该生进入今日行动');
  });

  it('请求失败保留原因并可单独重试；未选择学生时不请求', async () => {
    const user = userEvent.setup();
    const first = render(<StudentDossierDrawer reportId={7} studentId={null} onClose={() => {}} />);
    expect(fetchMock).not.toHaveBeenCalled();
    first.unmount();
    fetchMock.mockRejectedValueOnce(new Error('档案接口不可用')).mockResolvedValueOnce(fixture());
    render(<StudentDossierDrawer reportId={7} studentId="S1" onClose={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('档案接口不可用');
    await user.click(screen.getByRole('button', { name: '重新读取档案' }));
    expect(await screen.findByText('续科与续生')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

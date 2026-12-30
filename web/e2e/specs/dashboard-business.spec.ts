import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { loginAsNewUser } from './helpers';

function username(prefix: string): string {
  return (prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)).slice(0, 32);
}

async function mockRenewal(page: Page, options: { riskCount?: number } = {}): Promise<void> {
  const teacher = {
    tab: 'incentive',
    teacherName: '张明',
    teacherNo: 'T001',
    subjectGroup: '理科',
    baseCount: 20,
    prepaidCount: 8,
    prepaidRate: 40,
    renewedCount: 14,
    renewRate: 70,
    incentiveGap: 3,
    extra: {
      enroll_nongrad: 12,
      prepaid_nongrad: 5,
      enroll_g9: 4,
      prepaid_g9: 2,
      enroll_g12: 4,
      prepaid_g12: 1,
      enroll_0_80: 11,
      prepaid_0_80: 6,
      enroll_80p: 9,
      prepaid_80p: 2,
    },
    studentCount: 3,
    students: [
      { name: '李小四', status: 'renewed', slot: 1 },
      { name: '王小明', status: 'closed', slot: 2 },
      { name: '赵小华', status: 'prepaid', slot: 3 },
    ],
  };
  const stageTeacher = {
    ...teacher,
    tab: 'stage',
    baseCount: 306,
    prepaidCount: 226,
    prepaidRate: 73.9,
    renewedCount: null,
    renewRate: null,
    incentiveGap: null,
    extra: {
      ...teacher.extra,
      enroll_nongrad: 221,
      prepaid_nongrad: 160,
      enroll_g9: 64,
      prepaid_g9: 55,
      enroll_g12: 21,
      prepaid_g12: 11,
    },
  };
  const hourTeacher = {
    ...teacher,
    tab: 'hours',
    studentCount: 10,
    students: [
      { name: '李小四', status: 'renewed', slot: 1 },
      { name: '王小明', status: 'closed', slot: 2 },
      { name: '赵小华', status: 'prepaid', slot: 3 },
      { name: '24-40预存', status: 'prepaid', slot: 9 },
      { name: '40-60在读', status: 'normal', slot: 19 },
      { name: '40-60续费', status: 'renewed', slot: 20 },
      { name: '60-80预存', status: 'prepaid', slot: 24 },
      { name: '80+在读', status: 'normal', slot: 29 },
      { name: '80+预存', status: 'prepaid', slot: 30 },
      { name: '新增续费不重复计入', status: 'prepaid', slot: 35 },
    ],
  };
  const followUps: Array<Record<string, unknown>> = [];
  let managerRows: Array<Record<string, unknown>> = [
    {
      managerName: '郑淼林',
      renew: { one2one: 40, one2many: 10, small: 2, other: 0, total: 52 },
      newsign: { one2one: 18, one2many: 4, small: 0, other: 0, total: 22 },
      renewedCount: 26,
      tutoredCount: 34,
      renewRate: 76.5,
      taskAmount: 100,
      importedTaskAmount: 100,
      productTargets: { one2one: 50, one2many: 10, small: 2, other: null },
      productCashflow: { one2one: 58, one2many: 14, small: 2, other: 0, total: 74 },
      cashflowTotal: 74,
      completionRate: 74,
      actualStudents: 31,
      perStudent: 74 / 31,
      avgOrder: 8.9,
      gap80: 6,
    },
  ];
  const riskCount = options.riskCount ?? 1;
  const riskRows = Array.from({ length: riskCount }, (_, index) => ({
    studentKey: `S${String(index + 1).padStart(3, '0')}`,
    sourceRow: 7 + index,
    managerName: '郑淼林',
    studentId: `S${String(index + 1).padStart(3, '0')}`,
    studentName: riskCount === 1 ? '测试学生' : `测试学生 ${index + 1}`,
    grade: '五年级',
    courseProduct: '数学一对一',
    enrollDays: 90 + index,
    coef: 1,
    type: '在读',
    classLast2: 0,
    classLast1: 0,
  }));
  const comparison = (current: number | null, previous: number | null) => ({
    current,
    previous,
    delta: current === null || previous === null ? null : current - previous,
  });
  const teacherMetrics = (baseCount: number, prepaidCount: number, renewedCount: number | null) => ({
    baseCount,
    prepaidCount,
    prepaidRate: Number(((prepaidCount / baseCount) * 100).toFixed(1)),
    renewedCount,
    renewRate: renewedCount === null ? null : Number(((renewedCount / baseCount) * 100).toFixed(1)),
    incentiveGap: null,
    studentCount: 3,
    extra: {},
  });
  // BI 大板三个接口：一份 overview 供应漏斗带与三块面板，名单与科次明细另走两个接口
  const biOverview = {
    funnel: {
      base: 40,
      renewed: 22,
      rate: 55,
      classLast1: 33,
      classLast2: 38,
      byManager: [{ key: '郑淼林', base: 40, renewed: 22, rate: 55 }],
      byGrade: [
        { key: '六年级', base: 20, renewed: 12, rate: 60 },
        { key: '初三', base: 20, renewed: 10, rate: 50 },
      ],
    },
    deposit: {
      coupons: 22,
      amount: 110000,
      paidCount: 15,
      paidAmount: 75000,
      usedCount: 3,
      usedAmount: 15000,
      linkedStudents: 20,
      matchedStudents: 12,
      matchedRenewed: 9,
      matchedRate: 75,
      matchedIds: ['S001', 'S003'],
      nonDepositBase: 28,
      nonDepositRenewed: 13,
      nonDepositRate: 46.4,
      byEmployee: [{ employee: '郑淼林', coupons: 22, amount: 110000, paid: 15, used: 3 }],
      byIntendedGrade: [{ grade: '六年级', coupons: 12, amount: 60000 }],
    },
    subject: {
      courses: 45,
      students: 30,
      purple: 18,
      green: 5,
      none: 22,
      unknown: 0,
      purpleStudents: 12,
      greenStudents: 4,
      depositCourses: 30,
      depositRenewed: 20,
      depositRate: 66.7,
      otherCourses: 15,
      otherRenewed: 3,
      otherRate: 20,
      bySubject: [
        { subject: '数学', courses: 20, purple: 9, green: 3, none: 8 },
        { subject: '英语', courses: 25, purple: 9, green: 2, none: 14 },
      ],
      byGrade: [{ grade: '六年级', courses: 45, purple: 18, green: 5, none: 22 }],
    },
    cashflow: {
      total: 300000,
      task: 400000,
      completion: 75,
      contracts: 18,
      renewedStudents: 22,
      gross: 320000,
      refund: 20000,
      refundRate: 6.25,
      tutored: 40,
      perStudent: 7500,
      avgOrder: 16666.7,
      byProduct: [
        { product: '一对一', amount: 240000 },
        { product: '一对多', amount: 60000 },
      ],
      byManager: [
        {
          manager: '郑淼林',
          cashflow: 300000,
          task: 400000,
          completion: 75,
          contracts: 18,
          renewed: 22,
          gross: 320000,
          refund: 20000,
          refundRate: 6.25,
          tutored: 40,
          rate: 55,
          perStudent: 7500,
          productCashflow: { one2one: 240000, one2many: 60000, small: 0, other: 0 },
        },
      ],
    },
    heatmap: {
      subject: {
        rows: ['六年级', '初三'],
        cols: ['0-24 小时', '24-40 小时', '40-60 小时', '60-80 小时', '80 小时以上'],
        cells: [
          { row: '六年级', col: '0-24 小时', base: 12, renewed: 3, rate: 25 },
          { row: '六年级', col: '24-40 小时', base: 6, renewed: 3, rate: 50 },
          { row: '六年级', col: '40-60 小时', base: 1, renewed: 0, rate: 0 },
          { row: '六年级', col: '60-80 小时', base: 2, renewed: 1, rate: 50 },
          { row: '六年级', col: '80 小时以上', base: 0, renewed: 0, rate: null },
          { row: '初三', col: '0-24 小时', base: 30, renewed: 18, rate: 60 },
          { row: '初三', col: '24-40 小时', base: 10, renewed: 4, rate: 40 },
          { row: '初三', col: '40-60 小时', base: 3, renewed: 1, rate: 33.3 },
          { row: '初三', col: '60-80 小时', base: 4, renewed: 1, rate: 25 },
          { row: '初三', col: '80 小时以上', base: 2, renewed: 0, rate: 0 },
        ],
        rowTotals: [
          { row: '六年级', base: 21, renewed: 7, rate: 33.3 },
          { row: '初三', base: 49, renewed: 24, rate: 49 },
        ],
      },
      student: {
        rows: ['六年级', '初三'],
        cols: ['0-24 小时', '24-40 小时', '40-60 小时', '60-80 小时', '80 小时以上'],
        cells: [
          { row: '六年级', col: '0-24 小时', base: 12, renewed: 5, rate: 41.7 },
          { row: '六年级', col: '24-40 小时', base: 5, renewed: 4, rate: 80 },
          { row: '六年级', col: '40-60 小时', base: 3, renewed: 3, rate: 100 },
          { row: '六年级', col: '60-80 小时', base: 6, renewed: 5, rate: 83.3 },
          { row: '六年级', col: '80 小时以上', base: 2, renewed: 2, rate: 100 },
          { row: '初三', col: '0-24 小时', base: 14, renewed: 8, rate: 57.1 },
          { row: '初三', col: '24-40 小时', base: 4, renewed: 1, rate: 25 },
          { row: '初三', col: '40-60 小时', base: 2, renewed: 1, rate: 50 },
          { row: '初三', col: '60-80 小时', base: 1, renewed: 1, rate: 100 },
          { row: '初三', col: '80 小时以上', base: 1, renewed: 1, rate: 100 },
        ],
        rowTotals: [
          { row: '六年级', base: 28, renewed: 19, rate: 67.9 },
          { row: '初三', base: 22, renewed: 12, rate: 54.5 },
          { row: '初一', base: 2, renewed: 0, rate: 0 },
        ],
        foldedRows: ['初一'],
        foldedBase: 2,
      },
      note: '续科侧按单科剩余小时分档，续生侧按该生全部科次剩余小时合计分档；虚线格样本 < 5，仅供参考。',
    },
  };
  const biStudents = [
    {
      studentId: 'S001',
      studentName: '李小四',
      managerName: '郑淼林',
      grade: '六年级',
      courseProduct: '数学一对一',
      enrollDays: 120,
      classLast1: 8,
      classLast2: 16,
      renewed: true,
      sourceRow: 2,
    },
    {
      studentId: 'S002',
      studentName: '王小明',
      managerName: '郑淼林',
      grade: '六年级',
      courseProduct: '英语一对一',
      enrollDays: 90,
      classLast1: 0,
      classLast2: 4,
      renewed: false,
      sourceRow: 3,
    },
    {
      studentId: 'S003',
      studentName: '赵小华',
      managerName: '林家琪',
      grade: '初三',
      courseProduct: '数学小班',
      enrollDays: null,
      classLast1: 2,
      classLast2: 6,
      renewed: false,
      sourceRow: 4,
    },
  ];
  const biSubjectRows = [
    {
      studentId: 'S001',
      studentName: '孙小科',
      teacher: '张明',
      teacherNo: 'T001',
      manager: '郑淼林',
      grade: '六年级',
      subjectGroup: '理科',
      subject: '数学',
      remainingHours: 12,
      remainingSegment: '0-12',
      lastMonthSubjectStatus: '在读',
      courseProduct: '1对1',
      subjectRenewed: 1,
      studentRenewed: 1,
      renewProduct: '1对1',
      renewHours: 40,
      color: 'purple' as const,
      nameColor: 'purple' as const,
      matchedStudent: true,
      sourceRow: 2,
    },
    {
      studentId: 'S002',
      studentName: '周小英',
      teacher: '李华',
      teacherNo: 'T002',
      manager: '林家琪',
      grade: '初三',
      subjectGroup: '文科',
      subject: '英语',
      remainingHours: 30,
      remainingSegment: '24-40',
      lastMonthSubjectStatus: '结课',
      courseProduct: '1对多',
      subjectRenewed: 0,
      studentRenewed: 1,
      renewProduct: null,
      renewHours: 0,
      color: 'green' as const,
      nameColor: 'green' as const,
      matchedStudent: true,
      sourceRow: 3,
    },
    {
      studentId: 'S003',
      studentName: '吴小未',
      teacher: '王强',
      teacherNo: 'T003',
      manager: '何欣渝',
      grade: '初三',
      subjectGroup: '理科',
      subject: '物理',
      remainingHours: 6,
      remainingSegment: '0-12',
      lastMonthSubjectStatus: '停课',
      courseProduct: '1对1',
      subjectRenewed: 0,
      studentRenewed: 0,
      renewProduct: null,
      renewHours: 0,
      color: 'none' as const,
      nameColor: 'none' as const,
      matchedStudent: false,
      sourceRow: 4,
    },
  ];
  const biSubjectSummary = {
    rows: biSubjectRows.length,
    students: 3,
    multiSubjectStudents: 0,
    purpleRows: 1,
    purpleStudents: 1,
    greenRows: 1,
    greenStudents: 1,
    noneRows: 1,
    unknownRows: 0,
    renewedStudents: 2,
    matchedStudents: 2,
  };
  await page.route('**/api/renewal/**', async (route) => {
    const requestUrl = new URL(route.request().url());
    const path = requestUrl.pathname;
    let body: unknown;
    if (path.endsWith('/analytics/bi')) {
      body = { overview: biOverview };
    } else if (path.endsWith('/analytics/rate-students')) {
      body = { reportId: 1, rows: biStudents };
    } else if (path.endsWith('/analytics/subject-renewal')) {
      body = {
        overview: {
          reportId: 1,
          rows: biSubjectRows,
          summary: biSubjectSummary,
          bySubject: [{ subject: '数学', rows: 1, purple: 1, green: 0, none: 0 }],
        },
      };
    } else if (path.includes('/multi-period')) {
      body = {
        comparison: {
          periods: [
            {
              reportId: 1,
              statMonth: '2026-11',
              centerName: '小榄龙山学习中心',
              uploadedAt: '2026-11-18 20:00:00',
              totalStudents: 40,
              prepaidCount: 15,
              renewedCount: 22,
              prepaidRate: 37.5,
              renewedRate: 55,
              incentiveGap: 3,
              teacherCount: 1,
            },
            {
              reportId: 2,
              statMonth: '2026-10',
              centerName: '小榄龙山学习中心',
              uploadedAt: '2026-10-18 20:00:00',
              totalStudents: 36,
              prepaidCount: 12,
              renewedCount: 18,
              prepaidRate: 33.3,
              renewedRate: 50,
              incentiveGap: 4,
              teacherCount: 1,
            },
          ],
        },
      };
    } else if (path === '/api/renewal/reports') {
      body = {
        reports: [
          {
            reportId: 1,
            fileName: '2026年秋寒续费统计.xlsx',
            fileSize: 2403891,
            statMonth: '2026-11',
            centerName: '小榄龙山学习中心',
            rowCount: 547,
            errorCount: 0,
            status: 'committed',
            uploadedAt: '2026-11-18 20:00:00',
          },
          {
            reportId: 2,
            fileName: '2026年秋季续费统计.xlsx',
            fileSize: 2300000,
            statMonth: '2026-10',
            centerName: '小榄龙山学习中心',
            rowCount: 540,
            errorCount: 0,
            status: 'committed',
            uploadedAt: '2026-10-18 20:00:00',
          },
        ],
      };
    } else if (path.includes('/teacher-stats')) {
      const tab = requestUrl.searchParams.get('tab') || 'stage';
      const reportId = Number(requestUrl.searchParams.get('reportId') || 1);
      body = {
        tab,
        reportId,
        rows: [
          tab === 'stage'
            ? { ...stageTeacher, baseCount: reportId === 2 ? 300 : 306, prepaidCount: reportId === 2 ? 220 : 226 }
            : tab === 'hours'
              ? hourTeacher
              : { ...teacher, tab },
        ],
      };
    } else if (path.includes('/mentor-matrix')) {
      body = {
        matrix: {
          teachers: ['张明'],
          managers: ['郑淼林', '林家琪', '李厚旺', '林碧桃', '何欣渝', '李文梅'],
          totalStudents: 20,
          totalPrepaid: 8,
          totalRenewed: 14,
          cells: [
            {
              teacherName: '张明',
              managerName: '郑淼林',
              studentCount: 20,
              prepaidCount: 8,
              renewedCount: 14,
              prepaidRate: 40,
              renewRate: 70,
              students: [],
            },
          ],
        },
      };
    } else if (path.includes('/teacher-grade-matrix')) {
      body = {
        matrix: {
          teachers: ['张明'],
          grades: ['初三'],
          totalStudents: 4,
          totalPrepaid: 2,
          totalRenewed: 3,
          cells: [
            {
              teacherName: '张明',
              grade: '初三',
              studentCount: 4,
              prepaidCount: 2,
              renewedCount: 3,
              prepaidRate: 50,
              renewRate: 75,
              students: [],
            },
          ],
        },
      };
    } else if (path.includes('/group-grade-matrix')) {
      body = {
        matrix: {
          subjectGroups: ['理科'],
          grades: ['初三'],
          cells: [],
          totalStudents: 0,
          totalPrepaid: 0,
          totalRenewed: 0,
        },
      };
    } else if (path.includes('/rate-overview')) {
      body = {
        overview: {
          byManager: [{ managerName: '郑淼林', prepaidRate: 40, renewRate: 70 }],
          byGroup: [{ subjectGroup: '理科', prepaidRate: 40, renewRate: 70 }],
        },
      };
    } else if (path.includes('/student-status')) {
      body = {
        reportId: 1,
        rows: [
          { status: 'renewed', count: 14 },
          { status: 'prepaid', count: 8 },
          { status: 'closed', count: 1 },
        ],
      };
    } else if (path.includes('/compare')) {
      body = {
        tab: 'stage',
        currentReport: {
          reportId: 1,
          fileName: 'current.xlsx',
          fileSize: 1,
          statMonth: '2026-11',
          centerName: '小榄龙山学习中心',
          rowCount: 1,
          errorCount: 0,
          status: 'committed',
          uploadedAt: '2026-11-18 20:00:00',
        },
        previousReport: {
          reportId: 2,
          fileName: 'previous.xlsx',
          fileSize: 1,
          statMonth: '2026-10',
          centerName: '小榄龙山学习中心',
          rowCount: 1,
          errorCount: 0,
          status: 'committed',
          uploadedAt: '2026-10-18 20:00:00',
        },
        summary: {
          baseCount: comparison(306, 300),
          prepaidCount: comparison(226, 220),
          prepaidRate: comparison(73.9, 73.3),
          renewedCount: comparison(null, null),
          renewRate: comparison(null, null),
          incentiveGap: comparison(null, null),
          studentCount: comparison(3, 3),
          extra: { prepaid_nongrad: comparison(160, 155) },
        },
        teachers: [
          {
            teacherKey: 'no:T001',
            teacherName: '张明',
            teacherNo: 'T001',
            subjectGroup: '理科',
            current: teacherMetrics(306, 226, null),
            previous: teacherMetrics(300, 220, null),
            delta: {
              ...teacherMetrics(6, 6, null),
              baseCount: 6,
              prepaidCount: 6,
              prepaidRate: 0.6,
              renewedCount: null,
              renewRate: null,
              incentiveGap: null,
              studentCount: 0,
              extra: {},
            },
          },
        ],
      };
    } else if (path.includes('/risk-followups/') && route.request().method() === 'PUT') {
      const input = route.request().postDataJSON() as Record<string, unknown>;
      const studentKey = decodeURIComponent(path.split('/').pop() || '');
      const record = {
        reportId: Number(requestUrl.searchParams.get('reportId')),
        studentKey,
        ...input,
        updatedBy: 1,
        createdAt: '2026-11-23 09:00:00',
        updatedAt: '2026-11-23 09:00:00',
      };
      const existing = followUps.findIndex((item) => item.studentKey === studentKey);
      if (existing >= 0) followUps[existing] = record;
      else followUps.push(record);
      body = { record };
    } else if (path.endsWith('/risk-followups')) {
      body = { reportId: Number(requestUrl.searchParams.get('reportId')), records: followUps };
    } else if (path.includes('/manager-targets') && route.request().method() === 'PUT') {
      const payload = route.request().postDataJSON() as {
        targets: Array<{
          managerName: string;
          targetAmount: number | null;
          productTargets: Record<string, number | null> | null;
        }>;
      };
      const target = payload.targets[0];
      managerRows = managerRows.map((row) => {
        if (row.managerName !== target.managerName) return row;
        const taskAmount = target.targetAmount ?? (row.importedTaskAmount as number);
        const cashflowTotal = row.cashflowTotal as number;
        return {
          ...row,
          taskAmount,
          productTargets: target.productTargets ?? { one2one: null, one2many: null, small: null, other: null },
          completionRate: taskAmount > 0 ? (cashflowTotal / taskAmount) * 100 : null,
          gap80: taskAmount * 0.8 - cashflowTotal,
        };
      });
      body = { reportId: 1, rows: managerRows };
    } else if (path.includes('/manager-targets') || path.includes('/manager-perf')) {
      body = { reportId: 1, rows: managerRows };
    } else if (path.includes('/group-compare')) {
      body = { reportId: 1, rows: [] };
    } else if (path.includes('/funnel')) {
      body = {
        reportId: 1,
        rows: [{ managerName: '郑淼林', students: 20, classedLast2: 18, classedLast1: 15, renewed: 14 }],
      };
    } else if (path.includes('/risk-list')) {
      const pageNumber = Math.max(1, Number(requestUrl.searchParams.get('page')) || 1);
      const pageSize = Math.max(1, Number(requestUrl.searchParams.get('pageSize')) || 50);
      body = {
        reportId: 1,
        rows: riskRows.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
        total: riskRows.length,
        page: pageNumber,
        pageSize,
        totalPages: Math.ceil(riskRows.length / pageSize),
        hasMore: pageNumber * pageSize < riskRows.length,
      };
    } else {
      await route.fulfill({ status: 404, json: { error: 'unexpected browser mock: ' + path } });
      return;
    }
    await route.fulfill({ json: body });
  });
}

const reviewSummary = {
  month: '2026-11',
  workload: {
    followups: 2,
    reports: 1,
    observations: 1,
    lessonPlans: 3,
    lessonPlansConfirmed: 2,
    students: 3,
    total: 7,
  },
  quality: {
    aiCalls: 4,
    aiSuccessRate: 50,
    aiErrorCount: 1,
    aiRetryCount: 2,
    aiRetryRate: 50,
    retryAttempts: 3,
    totalTokens: 170,
    avgLatencyMs: 200,
    wordTarget: { measured: 2, inRange: 1, rate: 50 },
    funnel: [
      { key: 'calls', label: '发起调用', value: 4 },
      { key: 'success', label: '生成成功', value: 2 },
      { key: 'measured', label: '成功且有字数目标', value: 2 },
      { key: 'inRange', label: '字数达标', value: 1 },
    ],
    latencyWordCount: [{ endpoint: 'followup_stream', latencyMs: 100, wordCount: 120 }],
    byEndpoint: [
      { endpoint: 'followup_stream', calls: 2, successRate: 50, retryCount: 2, retryRate: 100, avgLatencyMs: 200 },
      { endpoint: 'followup_once', calls: 2, successRate: 50, retryCount: 0, retryRate: 0, avgLatencyMs: null },
    ],
  },
  masteryDistribution: [{ key: 'good', label: '良好', count: 2, percent: 100 }],
  dailyActivity: [{ day: '2026-11-03', n: 2 }],
  growth: [{ category: 'concept', total: 3, solid: 1, weak: 1, avgMastery: 0.6 }],
  growthSemantics: 'current_snapshot_student_weighted',
  monthlyKnowledgeDelta: [
    { category: 'concept', delta: 0.3, evidenceCount: 2, semantics: 'sum_of_report_deltas_not_historical_mastery' },
  ],
  followupQuality: {
    total: 2,
    avgWordCount: 150,
    structured: 2,
    structuredRate: 100,
    withImages: 1,
    imageRecordRate: 50,
    referenced: 1,
    historicalReferenceRate: 50,
    parentShared: 1,
    parentRead: 1,
    parentReadRate: 100,
  },
  groupComparisons: [
    {
      groupId: 1,
      groupName: '五年级小组',
      studentCount: 2,
      masteryStudentCount: 2,
      avgMastery: 0.6,
      deltaStudentCount: 2,
      avgMasteryDelta: 0.15,
      deltaEvidenceCount: 2,
      followupCovered: 1,
      followupCoverageRate: 50,
    },
  ],
  attendance: { sessions: 0, present: 0, rate: null },
  limitations: ['成长雷达是当前知识快照，不是所选月末的历史掌握度。'],
};

async function mockReview(page: Page): Promise<void> {
  await page.route('**/api/teaching-review/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/access')) {
      await route.fulfill({ json: { canViewTeam: false } });
    } else if (path.endsWith('/summary')) {
      await route.fulfill({ json: reviewSummary });
    } else if (path.endsWith('/trend')) {
      await route.fulfill({
        json: {
          months: 6,
          points: [
            { month: '2026-10', followups: 1, reports: 0, observations: 0, aiCalls: 2, aiSuccessRate: 80 },
            { month: '2026-11', followups: 2, reports: 1, observations: 1, aiCalls: 4, aiSuccessRate: 50 },
          ],
        },
      });
    } else if (path.endsWith('/students')) {
      await route.fulfill({
        json: {
          totalStudents: 3,
          coveredStudents: 1,
          coldCount: 2,
          returnedCount: 3,
          students: [
            {
              studentId: 2,
              studentName: '未回访学生',
              grade: '五年级',
              subject: '数学',
              followups: 0,
              lastFollowupAt: null,
              cold: true,
            },
            {
              studentId: 1,
              studentName: '已回访学生',
              grade: '五年级',
              subject: '数学',
              followups: 2,
              lastFollowupAt: '2026-11-03',
              cold: false,
            },
          ],
        },
      });
    } else {
      await route.fulfill({ status: 404, json: { error: 'unexpected browser mock: ' + path } });
    }
  });
}

test.describe('看板业务表达浏览器验收', () => {
  test('续费看板收敛为三块 BI 大板，预存作为漏斗首段', async ({ page }, testInfo) => {
    await loginAsNewUser(page, username('renewbi'));
    await mockRenewal(page);
    const errors: string[] = [];
    const riskRequests: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (request.url().includes('/risk-list')) riskRequests.push(request.url());
    });
    await page.goto('/renewal');

    await expect(page.getByRole('heading', { name: '续费分析', exact: true })).toBeVisible();
    await expect(page.getByRole('tab')).toHaveText([
      '今日行动',
      '续生率',
      '续科率',
      '续费合同业绩',
      '学管台账',
      '停课复课',
      '预存',
      '续费窗口',
    ]);
    await expect(page.getByText('12 / 40 名学生已预存', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('已支付券面额 7.50 万 · 15 张已支付 · 建券 22 张', { exact: true })).toBeVisible();
    await expect(page.getByText('22 / 40 人', { exact: true })).toBeVisible();
    await expect(page.getByText('18 / 45 科次', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('扣退费净业绩 30.00 万 · 达成 75.00%', { exact: true })).toBeVisible();
    await expect(
      page.getByText('目标 40.00 万 · 退费 2.00 万（退费率 6.25%，分母为未扣退费现金流入） · 18 份合同', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText(/已支付券覆盖 12 人，续费 9 人/)).toBeVisible();
    await expect(page.getByText(/未覆盖 28 人，续费 13 人/)).toBeVisible();

    await expect(page.getByRole('heading', { name: '预存 × 续生', exact: true })).toBeVisible();
    await expect(page.getByText('9 / 12 人本月续费', { exact: true })).toBeVisible();
    await expect(page.getByText('13 / 28 人本月续费', { exact: true })).toBeVisible();
    await expect(page.getByText('已支付定金券', { exact: true })).toBeVisible();
    await expect(page.getByText('券覆盖学生', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '续费结构', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '学管续生榜', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '续费名单', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '年级 × 剩余课时', exact: true })).toBeVisible();
    await expect(page.getByTitle('初三 · 0-24 小时：14 人，命中 8 人')).toBeVisible();
    await expect(page.getByText(/课时多的反而更容易续/)).toBeVisible();
    await expect(page.getByText('共 3 人 · 率只是结果，名单才是动作', { exact: true })).toBeVisible();

    const rateList = page.getByTestId('renewal-rate-list');
    await rateList.getByPlaceholder('搜学生 / 学生ID').fill('李小四');
    await expect(rateList.getByText('李小四', { exact: true })).toBeVisible();
    await expect(rateList.getByText('王小明', { exact: true })).toHaveCount(0);
    await rateList.getByPlaceholder('搜学生 / 学生ID').fill('S003');
    await expect(rateList.getByText('赵小华', { exact: true })).toBeVisible();

    await page.screenshot({
      path: testInfo.outputPath('renewal-bi-funnel.png'),
      fullPage: true,
      animations: 'disabled',
    });
    expect(riskRequests).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('续科率面板按紫 / 绿口径统计并保留科次明细', async ({ page }, testInfo) => {
    await loginAsNewUser(page, username('renewsub'));
    await mockRenewal(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/renewal');
    await page.getByRole('tab', { name: '续科率', exact: true }).click();

    await expect(page.getByRole('tab', { name: '续科率', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('紫 · 该科已续', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('12 名学生至少续了一科', { exact: true })).toBeVisible();
    await expect(page.getByText('该科未续但整生已续费 · 4 人', { exact: true })).toBeVisible();
    await expect(page.getByText('18 / 45 科次', { exact: true }).first()).toBeVisible();

    await expect(page.getByRole('heading', { name: '按科目', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '预存 × 续科', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '染色规则', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '年级 × 剩余课时', exact: true })).toBeVisible();
    await expect(page.getByTitle('初三 · 0-24 小时：30 科次，命中 18 科次')).toBeVisible();
    await expect(page.getByText(/课时囤得越多越难续/)).toBeVisible();
    await expect(page.getByRole('heading', { name: '科次明细', exact: true })).toBeVisible();
    await expect(page.getByText(/共 3 个科次 · 学生 × 科目粒度/)).toBeVisible();

    // 科组 → 老师联动：选了科组只列该科组的老师，切科组时清掉不再属于该组的老师
    const groupSelect = page.getByLabel('科组', { exact: true });
    const teacherSelect = page.getByLabel('老师', { exact: true });
    await expect(teacherSelect.locator('option')).toHaveText(['全部', '张明', '李华', '王强']);
    await groupSelect.selectOption('理科');
    await expect(teacherSelect.locator('option')).toHaveText(['全部', '张明', '王强']);
    await teacherSelect.selectOption('王强');
    await expect(teacherSelect).toHaveValue('王强');
    await groupSelect.selectOption('文科');
    await expect(teacherSelect).toHaveValue('all');
    await expect(teacherSelect.locator('option')).toHaveText(['全部', '李华']);
    await groupSelect.selectOption('all');
    await expect(teacherSelect.locator('option')).toHaveText(['全部', '张明', '李华', '王强']);

    await expect(page.getByRole('row', { name: /孙小科/ })).toContainText('该科已续');
    await expect(page.getByRole('row', { name: /周小英/ })).toContainText('本科未续·整生已续');
    await expect(page.getByRole('row', { name: /吴小未/ })).toContainText('未续');

    await page.screenshot({
      path: testInfo.outputPath('renewal-bi-subject.png'),
      fullPage: true,
      animations: 'disabled',
    });
    expect(errors).toEqual([]);
  });

  test('现金流面板展示达成率、产品结构与学管明细', async ({ page }, testInfo) => {
    await loginAsNewUser(page, username('renewcash'));
    await mockRenewal(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/renewal');
    await page.getByRole('tab', { name: '续费合同业绩', exact: true }).click();

    await expect(page.getByText('学管业绩', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('退费率', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('6.25%', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('单均合同', { exact: true })).toBeVisible();
    await expect(page.getByText('续费合同', { exact: true })).toBeVisible();
    await expect(page.getByText('生均单产', { exact: true })).toBeVisible();
    // 单产与续生率都跟学管明细同分母：续生率-学生明细里有几个学生，就是几个人
    await expect(page.getByText('分母 = 学管名册内 3 人', { exact: true })).toBeVisible();
    await expect(page.getByText('净业绩 30.00 万 / 目标 40.00 万', { exact: true })).toBeVisible();

    await expect(page.getByRole('heading', { name: '目标达成', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '产品结构', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '定金券：建券 → 已支付 → 已使用', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '学管业绩', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '学管明细', exact: true })).toBeVisible();

    // 郑淼林名下两个学生、一个续了：续生 1 / 2，业绩表自报的 22/40 只留在悬停里
    const managerRow = page.getByRole('row', { name: /郑淼林/ });
    await expect(managerRow).toContainText('1 / 2');
    await expect(managerRow).toContainText('50.00%');
    await expect(page.getByTitle('业绩表口径：续费 22 / 带生 40')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出本页明细', exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('现金流');

    await page.screenshot({
      path: testInfo.outputPath('renewal-bi-cashflow.png'),
      fullPage: true,
      animations: 'disabled',
    });
    expect(errors).toEqual([]);
  });

  test('续费看板只保留三块 BI 视图，导出在 BI 大板里跟屏幕同源', async ({ page }, testInfo) => {
    await loginAsNewUser(page, username('renewaction'));
    await mockRenewal(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/renewal');
    await expect(page.getByRole('heading', { name: '续费分析', exact: true })).toBeVisible();

    // 教师统计表已不在 BI 大板里；多期趋势整块下线（上传改为覆盖式，历史批次不再保留）
    await expect(page.getByRole('button', { name: '多期对比', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '多期趋势', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: '多期趋势对比' })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('renewal-trend.png'), fullPage: true, animations: 'disabled' });

    // BI 三个视图的导出在 BiBoard 里，页头那颗「导出当前视图」只服务旧视图
    await expect(page.getByRole('button', { name: '导出当前视图', exact: true })).toHaveCount(0);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出本页明细', exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('续生率');
    const csv = await readFile((await download.path())!, 'utf8');
    expect(csv).toContain('郑淼林');
    expect(errors).toEqual([]);
  });

  test('Excel 导入与粘贴入口退役，数据同步中心接管旧数据接入地址', async ({ page }, testInfo) => {
    await loginAsNewUser(page, username('renewretire'));
    await mockRenewal(page);
    await page.goto('/renewal');
    await expect(page.getByRole('heading', { name: '续费分析', exact: true })).toBeVisible();
    await expect(page.getByText('数据接入', { exact: true })).toHaveCount(0);
    await expect(page.locator('input[type=file]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /粘贴个人业绩|上传续费表/ })).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('renewal-no-excel.png'),
      fullPage: true,
      animations: 'disabled',
    });

    await page.goto('/renewal/upload');
    await expect(page).toHaveURL(/\/renewal\/upload$/);
    await expect(page.getByRole('heading', { name: '数据同步中心', exact: true })).toBeVisible();
    await expect(page.locator('input[type=file]')).toHaveCount(0);
  });

  test('教学复盘只显示业务名称、单位和真实成功率趋势', async ({ page }, testInfo) => {
    await loginAsNewUser(page, username('reviewui'));
    await mockReview(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/review');

    await expect(page.getByRole('region', { name: '课后回访（逐段生成）', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: '课后回访（整篇生成）', exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: '近 6 个月 AI 调用成功率趋势图' })).toBeVisible();
    await expect(page.getByText('较上月 -30 个百分点', { exact: true })).toBeVisible();
    await expect(page.getByText('200 毫秒', { exact: true })).toBeVisible();
    await expect(page.locator('main').getByText(/followup_(stream|once)/)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('teaching-review-business.png'), fullPage: true });
    expect(errors).toEqual([]);
  });

  test('AI 指标看板三个视图都只显示课后回访业务名称', async ({ page }, testInfo) => {
    await loginAsNewUser(page, username('aimetrics'));
    await page.route('**/api/ai-metrics/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown;
      if (path.endsWith('/summary')) {
        body = {
          summary: [
            {
              group: 'followup_stream',
              calls: 8,
              success_count: 8,
              error_count: 0,
              retry_count: 1,
              avg_latency_ms: 1200,
              min_latency_ms: 900,
              max_latency_ms: 1500,
              total_tokens: 8000,
              prompt_tokens: 5000,
              completion_tokens: 3000,
              avg_word_count: 420,
              last_call: '2026-11-22T10:00:00',
              successRate: 100,
              errorRate: 0,
              retryRate: 12.5,
            },
            {
              group: 'followup_once',
              calls: 4,
              success_count: 3,
              error_count: 1,
              retry_count: 0,
              avg_latency_ms: 1800,
              min_latency_ms: 1300,
              max_latency_ms: 2300,
              total_tokens: 4000,
              prompt_tokens: 2500,
              completion_tokens: 1500,
              avg_word_count: 460,
              last_call: '2026-11-22T11:00:00',
              successRate: 75,
              errorRate: 25,
              retryRate: 0,
            },
          ],
        };
      } else if (path.endsWith('/timeseries')) {
        body = { data: [] };
      } else if (path.endsWith('/endpoints')) {
        body = {
          endpoints: [
            {
              endpoint: 'followup_stream',
              calls: 8,
              successRate: 100,
              errorRate: 0,
              avgLatencyMs: 1200,
              totalTokens: 8000,
              promptTokens: 5000,
              completionTokens: 3000,
              avgWordCount: 420,
              lastCall: '2026-11-22T10:00:00',
            },
            {
              endpoint: 'followup_once',
              calls: 4,
              successRate: 75,
              errorRate: 25,
              avgLatencyMs: 1800,
              totalTokens: 4000,
              promptTokens: 2500,
              completionTokens: 1500,
              avgWordCount: 460,
              lastCall: '2026-11-22T11:00:00',
            },
          ],
        };
      } else if (path.endsWith('/errors')) {
        body = {
          errors: [
            {
              provider: 'fixture',
              model: 'model-a',
              endpoint: 'followup_stream',
              error_message: 'fixture stream error',
              retry_count: 1,
              latency_ms: 1200,
              created_at: '2026-11-22T10:00:00',
            },
            {
              provider: 'fixture',
              model: 'model-b',
              endpoint: 'followup_once',
              error_message: 'fixture once error',
              retry_count: 0,
              latency_ms: 1800,
              created_at: '2026-11-22T11:00:00',
            },
          ],
        };
      } else {
        await route.fulfill({ status: 404, json: { error: 'unexpected browser mock: ' + path } });
        return;
      }
      await route.fulfill({ json: body });
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/ai-metrics');

    await expect(page.getByText('课后回访（逐段生成）', { exact: true })).toBeVisible();
    await expect(page.getByText('课后回访（整篇生成）', { exact: true })).toBeVisible();
    await expect(page.locator('main').getByText(/followup_(stream|once)/)).toHaveCount(0);

    await page.getByRole('button', { name: '业务对比', exact: true }).click();
    await expect(page.getByText('边生成边展示回访内容', { exact: true })).toBeVisible();
    await expect(page.getByText('生成完成后一次返回完整回访', { exact: true })).toBeVisible();
    await expect(page.locator('main').getByText(/followup_(stream|once)/)).toHaveCount(0);

    await page.getByRole('button', { name: '错误记录', exact: true }).click();
    await expect(page.getByText('fixture stream error', { exact: true })).toBeVisible();
    await expect(page.getByText('课后回访（逐段生成）', { exact: true })).toBeVisible();
    await expect(page.getByText('课后回访（整篇生成）', { exact: true })).toBeVisible();
    await expect(page.locator('main').getByText(/followup_(stream|once)/)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('ai-metrics-business.png'), fullPage: true });
    expect(errors).toEqual([]);
  });
});

import { test, expect, Page } from '@playwright/test';
import { loginViaApi, seedStudent, seedFollowUp } from './helpers';

/** 填好生成回访所需的最小表单 */
async function fillForm(page: Page, opts: { name: string; topic: string; performance?: string }) {
  await page.getByLabel(/学生姓名/).fill(opts.name);
  await page.getByLabel(/课程主题/).fill(opts.topic);
  await page.getByLabel(/课堂表现/).fill(opts.performance || '专注度较高，能主动回答问题');
}

async function gotoFollowUp(page: Page) {
  await loginViaApi(page);
  await page.goto('/followups');
  await expect(page.locator('main').getByRole('heading', { name: '课后回访', exact: true })).toBeVisible();
}

test.describe('课后回访生成', () => {
  test('生成过程文字逐步出现（真流式，非一次性）', async ({ page }) => {
    await gotoFollowUp(page);
    await fillForm(page, { name: '流式测试', topic: '分数加减法' });

    await page.getByRole('button', { name: /生成课后回访内容/ }).click();

    const content = page.getByTestId('generated-content');
    await expect(content).toBeVisible({ timeout: 15_000 });

    // 连续采样文本长度，验证是逐步增长而非一次到位
    const lengths: number[] = [];
    for (let i = 0; i < 50; i++) {
      lengths.push((await content.textContent())?.length ?? 0);
      await page.waitForTimeout(100);

      // 生成结束后再多采两轮就收工
      const btn = page.getByRole('button', { name: /重新生成/ });
      if ((await btn.count()) > 0 && (await btn.isEnabled())) {
        lengths.push((await content.textContent())?.length ?? 0);
        break;
      }
    }

    const distinct = [...new Set(lengths.filter((n) => n > 0))];
    expect(
      distinct.length,
      '文本应分多段逐步出现，实际采样: ' + lengths.join(',')
    ).toBeGreaterThanOrEqual(3);

    // 最终内容应包含默认勾选的 5 个板块段 + 两段收尾
    for (const sec of [
      '【课程主题】',
      '【课堂总结】',
      '【作业批改】',
      '【笔记/解题痕迹】',
      '【作业布置】',
      '【学生收获】',
      '【课后任务】',
    ]) {
      await expect(content).toContainText(sec);
    }
  });

  test('生成结果可一键复制（含 Toast 反馈）', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoFollowUp(page);
    await fillForm(page, { name: '复制测试', topic: '分数乘法' });

    await page.getByRole('button', { name: /生成课后回访内容/ }).click();
    await expect(page.getByTestId('generated-content')).toContainText('【课后任务】', {
      timeout: 20_000,
    });

    // 注意：按钮的可访问名来自文字"复制"，title 不会参与命名，故用 title 选择器
    await page.locator('[title="复制全文"]').click();
    await expect(page.getByText('已复制回访内容，可直接发送给家长')).toBeVisible();

    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toContain('【课程主题】');
  });

  test('小组课：多选学生一次归档多条，且文案不含姓名', async ({ page }) => {
    // 姓名带运行期唯一后缀：避免历史运行残留的同名学生导致选择器歧义
    const tag = Date.now().toString().slice(-6);
    const nameA = '小组甲' + tag;
    const nameB = '小组乙' + tag;

    const a = await seedStudent(page, nameA);
    const b = await seedStudent(page, nameB);

    await gotoFollowUp(page);
    await page.getByRole('button', { name: '小组课' }).click();
    // selected-count 只在小组课模式渲染，作为进入该模式的稳定锚点
    await expect(page.getByTestId('selected-count')).toBeVisible();

    // 勾选两名学生
    await page.getByText(nameA).click();
    await page.getByText(nameB).click();
    await expect(page.getByTestId('selected-count')).toContainText('2');

    await page.getByLabel(/课程主题/).fill('分数加减法、分数乘法');
    await page.getByLabel(/课堂表现/).fill('整体参与度较高');
    await page.getByRole('button', { name: /生成课后回访内容/ }).click();
    await expect(page.getByTestId('generated-content')).toContainText('【课后任务】', {
      timeout: 20_000,
    });

    await page.getByRole('button', { name: /保存/ }).click();

    // 提示为 2 位学生各归档一条
    await expect(page.getByText(/已为 2 位学生各归档一条回访/)).toBeVisible({ timeout: 15_000 });

    // 两个学生的档案里都能看到这条小组课记录
    for (const id of [a, b]) {
      await page.goto('/students/' + id);
      await expect(page.getByText('分数加减法、分数乘法')).toBeVisible();
      await expect(page.getByText('小组课', { exact: true })).toBeVisible();
    }
  });

  test('选择 3 次课后按阶段生成，并归档时保留课次数', async ({ page }) => {
    const studentId = await seedStudent(page, '阶段反馈测试');

    await gotoFollowUp(page);
    await page.getByLabel(/选择已有学生/).selectOption(String(studentId));

    // 选择涵盖 3 次课
    await page.getByRole('button', { name: '3 次课' }).click();
    await expect(page.getByText(/将把最近 3 次课作为一个阶段整体反馈/)).toBeVisible();

    // 标签与新学生主题提示应随之变化
    await page.getByLabel(/课程内容（这几次课）/).fill('分数加减法、分数乘法、分数除法');
    await page.getByLabel(/课堂表现/).fill('三次课整体参与度高');
    await page.getByRole('button', { name: /生成课后回访内容/ }).click();

    await expect(page.getByTestId('generated-content')).toContainText('【课后任务】', {
      timeout: 20_000,
    });

    await page.getByRole('button', { name: /保存/ }).click();
    await expect(page.getByText('已保存并归档，可生成家长链接')).toBeVisible({ timeout: 15_000 });
    // 1 对 1 保存后留在结果页，保留家长链接/微信推送入口；档案归档单独验证。
    await expect(page).toHaveURL(/\/followups$/);
    await expect(page.getByRole('button', { name: '家长链接', exact: true })).toBeEnabled();
    await page.goto('/students/' + studentId);

    // 档案时间线应显示课次徽章。
    // 注意 exact：否则 "3 次课" 会同时命中 "涵盖 3 次课"
    await expect(page.getByText('3 次课', { exact: true })).toBeVisible();
    await expect(page.getByText('涵盖 3 次课')).toBeVisible();
  });

  test('多选覆盖板块后按板块生成，归档后时间线显示全部板块徽标', async ({ page }) => {
    const studentId = await seedStudent(page, '打卡类型测试');

    await gotoFollowUp(page);
    await page.getByLabel(/选择已有学生/).selectOption(String(studentId));

    // 默认已勾选 5 个板块（课程主题、课堂总结、作业批改、笔记/解题痕迹、作业布置），
    // 再补勾一个常规类与一个非常规类，计数随之变化
    await page.getByRole('button', { name: '错题专练', exact: true }).click();
    await page.getByRole('button', { name: '成绩分析', exact: true }).click();
    await expect(page.getByText(/已选 7 个，够用/)).toBeVisible();

    await page.getByLabel(/课程主题/).fill('错题专练专项');
    await page.getByLabel(/课堂表现/).fill('作业完成质量较好，但通分步骤有遗漏');
    await page.getByRole('button', { name: /生成课后回访内容/ }).click();

    await expect(page.getByTestId('generated-content')).toContainText('【课后任务】', {
      timeout: 20_000,
    });

    await page.getByRole('button', { name: /保存/ }).click();
    await expect(page.getByText('已保存并归档，可生成家长链接')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: '家长链接', exact: true })).toBeEnabled();
    await page.goto('/students/' + studentId);

    // 覆盖的每个板块都要传到落库并回显在档案时间线上
    await expect(page.getByText('错题专练', { exact: true })).toBeVisible();
    await expect(page.getByText('成绩分析', { exact: true })).toBeVisible();
    // 错题专练属常规类 → Badge tone=neutral（新设计系统是 neutral-100 灰底）；
    // 成绩分析属非常规类 → tone=violet 紫色突出
    await expect(page.getByText('错题专练', { exact: true })).toHaveClass(/bg-neutral-100/);
    await expect(page.getByText('成绩分析', { exact: true })).toHaveClass(/violet|purple/);
  });

  test('保存后归档到学生档案并保留家长链接入口', async ({ page }) => {
    const studentId = await seedStudent(page, '归档测试');

    await gotoFollowUp(page);
    await page.getByLabel(/选择已有学生/).selectOption(String(studentId));
    await page.getByLabel(/课程主题/).fill('归档测试课程');
    await page.getByLabel(/课堂表现/).fill('参与积极');

    await page.getByRole('button', { name: /生成课后回访内容/ }).click();
    await expect(page.getByTestId('generated-content')).toContainText('【课后任务】', {
      timeout: 20_000,
    });

    await page.getByRole('button', { name: /保存/ }).click();

    await expect(page.getByText('已保存并归档，可生成家长链接')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/followups$/);
    await expect(page.getByRole('button', { name: '家长链接', exact: true })).toBeEnabled();
    await page.goto('/students/' + studentId);
    // exact 必须为 true：回访主题 "归档测试课程" 会与标题 "归档测试" 产生子串匹配
    await expect(
      page.locator('main').getByRole('heading', { name: '归档测试', exact: true })
    ).toBeVisible();
    await expect(page.getByText('归档测试课程')).toBeVisible();
  });
});

test.describe('回访历史与编辑', () => {
  test('已保存的回访可再次编辑并生效', async ({ page }) => {
    // 先确保有数据
    await seedStudent(page, '编辑测试');
    await loginViaApi(page);
    await page.goto('/followups/history');
    await expect(page.locator('main').getByRole('heading', { name: '回访历史', exact: true })).toBeVisible();

    await page.locator('[title="编辑"]').first().click();
    await expect(page.getByRole('heading', { name: '编辑回访' })).toBeVisible();

    const newTopic = '编辑后的主题-' + Date.now();
    await page.getByLabel(/课程主题/).fill(newTopic);
    await page.getByRole('button', { name: '保存修改' }).click();

    await expect(page.getByRole('heading', { name: '编辑回访' })).toBeHidden();
    await expect(page.getByText(newTopic)).toBeVisible();
  });

  test('详情弹窗可查看完整内容', async ({ page }) => {
    await loginViaApi(page);
    await page.goto('/followups/history');

    await page.locator('[title="查看详情"]').first().click();
    await expect(page.getByRole('heading', { name: '回访详情' })).toBeVisible();
    await expect(page.getByText(/共 \d+ 条回访记录/)).toBeVisible();
  });
});

test.describe('分页', () => {
  test('记录超过一页时出现分页控件且可翻页', async ({ page }) => {
    await loginViaApi(page);

    // 造 25 条记录触发分页（每页 20 条）
    for (let i = 0; i < 25; i++) {
      await seedFollowUp(page, {
        studentName: '分页学生',
        topic: '分页-' + String(i).padStart(2, '0'),
      });
    }

    await page.goto('/followups/history');
    await expect(page.getByText(/第\s*1\s*\/\s*\d+\s*页/)).toBeVisible();

    await page.getByRole('button', { name: '下一页' }).click();
    await expect(page.getByText(/第\s*2\s*\/\s*\d+\s*页/)).toBeVisible();

    await page.getByRole('button', { name: '上一页' }).click();
    await expect(page.getByText(/第\s*1\s*\/\s*\d+\s*页/)).toBeVisible();
  });
});

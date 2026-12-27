import { test, expect } from '@playwright/test';
import { getToken, loginViaApi } from './helpers';

/**
 * 志愿填报模拟 e2e
 *
 * 2026-11-30 事故复盘：分数线页「加载失败」的根因链是——
 *   ① Flask 微服务（5932）本地从未被启动（README/playwright 都不管它）
 *   ② 网关代理丢弃 query（筛选静默失效）
 *   ③ 前后端字段命名错位（camelCase vs snake_case，静默空表）
 *   ④ 页面切 tab 不自动加载（空表无提示）
 * 本 spec 逐层守护：webServer 保证 5932/5931 在线，UI 断言真实行渲染，
 * API 断言 query 透传与 snake_case 契约。
 */

test.describe('志愿填报模拟', () => {
  test('分数线 tab：默认加载 2026 A 类数据并渲染真实行', async ({ page }) => {
    await loginViaApi(page);
    await page.goto('/volunteer');
    await page.getByRole('button', { name: '分数线' }).click();

    // 真实数据里 2026 A 类最低分 580 的中山纪念中学必须在（防止「加载成功但空表」假阳性）
    const table = page.locator('table').filter({ hasText: '最低分' }).first();
    await expect(table.getByRole('row').filter({ hasText: '中山纪念中学' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('加载分数线失败')).toHaveCount(0);
  });

  test('分数线 tab：切「全部」类型返回更多行（query 透传守护）', async ({ page }) => {
    const token = await getToken(page);
    const typeA = await page.request.get('/api/volunteer/scores?year=2026&type=A', {
      headers: { Authorization: 'Bearer ' + token },
    });
    expect(typeA.ok()).toBeTruthy();
    const rowsA = await typeA.json();
    expect(Array.isArray(rowsA)).toBe(true);
    expect(rowsA.length).toBeGreaterThan(0);
    // 契约：裸数组 + snake_case 字段（min_score）
    expect(typeof rowsA[0].min_score).toBe('number');

    const all = await page.request.get('/api/volunteer/scores?year=2026&type=all', {
      headers: { Authorization: 'Bearer ' + token },
    });
    expect(all.ok()).toBeTruthy();
    const rowsAll = await all.json();
    // 「全部」必须 ⊇ A 类（小写 all 也能命中，守护 type 大小写处理）
    expect(rowsAll.length).toBeGreaterThan(rowsA.length);
  });

  test('模拟匹配 API：返回 snake_case 的 rush/stable/backup 三档', async ({ page }) => {
    await loginViaApi(page);
    const token = await getToken(page);
    const res = await page.request.post('/api/volunteer/match', {
      headers: { Authorization: 'Bearer ' + token },
      data: {
        year: 2026,
        planType: 'A',
        totalScore: 580,
        grades: { bio: 'B+', geo: 'A', his: 'B', pol: 'A', phy: 'B+', che: 'B', pe: 'A' },
      },
    });
    expect(res.ok(), '匹配接口应 200').toBeTruthy();
    const body = await res.json();
    expect(Array.isArray(body.rush)).toBe(true);
    expect(Array.isArray(body.stable)).toBe(true);
    expect(Array.isArray(body.backup)).toBe(true);
    // 前端按 snake_case 渲染的字段必须在（守护 camelCase 回潮）
    expect('has_c_grade' in body).toBe(true);
    expect('grade_failed' in body).toBe(true);
  });

  test('指标分配 API：juniorSchool 筛选生效（camelCase 参数守护）', async ({ page }) => {
    await loginViaApi(page);
    const junior = encodeURIComponent('中山市三乡南峰学校');
    const token = await getToken(page);
    const res = await page.request.get('/api/volunteer/indicators?year=2026&juniorSchool=' + junior, {
      headers: { Authorization: 'Bearer ' + token },
    });
    expect(res.ok()).toBeTruthy();
    const rows = await res.json();
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    // 筛选必须真的生效：每一行的 junior_school 都等于查询值
    for (const row of rows) {
      expect(row.junior_school).toBe('中山市三乡南峰学校');
    }
  });

  test('教学数据微服务在线：config 接口返回 campus 配置', async ({ page }) => {
    await loginViaApi(page);
    const res = await page.request.get('/api/teaching-data/config');
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(body.pageSize).toBe(50);
    expect(body.campus.campusName).toBeTruthy();
  });

  test('主 /health 携带微服务存活状态', async ({ page }) => {
    await loginViaApi(page);
    const res = await page.request.get('/health');
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(body.services.volunteer).toBe('up');
    expect(body.services.teachingData).toBe('up');
  });
});

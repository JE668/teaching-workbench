
import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
try {
  await page.goto('http://localhost:5199/login', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.getByLabel(/用户名/).fill('admin');
  await page.getByLabel(/密码/).fill('123456');
  await page.locator('form button[type=submit]').click();
  await page.waitForTimeout(4000);
  await page.goto('http://localhost:5199/schedule', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  // 找 table-enhance 表格并滚到可见
  const tbl = page.locator('table').first();
  await tbl.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await page.screenshot({ path: '/tmp/ui-schedule-table-view.png' });
  // 表头截图放大
  const head = page.locator('thead').first();
  const box = await head.boundingBox();
  if (box) { await page.screenshot({ path: '/tmp/ui-schedule-header.png', clip: { x: box.x, y: box.y - 6, width: Math.min(box.width, 1200), height: Math.min(box.height + 20, 200) } }); }
  console.log('done', box ? JSON.stringify(box) : 'no box');
} catch (e) { console.log('ERR', e.message); }
await browser.close();

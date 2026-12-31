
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
  // 阶段 tabs
  const tabs = await page.locator('[role=tab], button').allTextContents();
  console.log('tabs:', tabs.filter(t => t.includes('课表') || t.includes('寒假') || t.includes('秋季')).slice(0,6));
  // 管理配置按钮
  const mgr = page.getByRole('button', { name: /管理配置/ });
  if (await mgr.count()) { await mgr.click(); await page.waitForTimeout(800);
    const cfg = await page.locator('input').all();
    console.log('config inputs:', cfg.length);
    await page.screenshot({ path: '/tmp/ui-config.png' });
  } else console.log('no manage config btn');
} catch (e) { console.log('ERR', e.message); }
await browser.close();

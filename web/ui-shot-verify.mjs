
import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
try {
  await page.goto('http://localhost:5199/login', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.getByLabel(/用户名/).fill('admin');
  await page.getByLabel(/密码/).fill('123456');
  await page.locator('form button[type=submit]').click();
  await page.waitForTimeout(4000);
  await page.goto('http://localhost:5199/students', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(4000);
  const h1 = page.getByRole('heading', { name: '学生管理' });
  const color = await h1.evaluate(el => getComputedStyle(el).color);
  const clip = await h1.evaluate(el => getComputedStyle(el).webkitBackgroundClip);
  console.log('color:', color, '| clip:', clip);
  await h1.screenshot({ path: '/tmp/ui-title-crop2.png' });
} catch (e) { console.log('ERR', e.message); }
await browser.close();

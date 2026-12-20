'use strict';

// 可选的浏览器测试。自动启停一个只使用虚构数据的新演示服务。
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const { chromium } = require('playwright');
const { test } = require('node:test');

test('员工工作台接待、历史服务和双向消息', { timeout: 30000 }, async t => {
  const server = spawn('python', ['-B', 'qiyu_staff_demo.py', '--port', '0'], {
    cwd: path.resolve(__dirname, '..'), windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
  });
  t.after(() => server.kill());
  const [line] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error('演示服务启动失败'); })
  ]);
  const local = line.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
  assert(local);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1380, height: 930 }, locale: 'zh-CN' });
  page.setDefaultTimeout(5000);
  const errors = [], hits = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', r => { if (r.status() >= 400) errors.push([r.status(), r.url()]); });
  await page.route('**/*', route => {
    const request = route.request();
    if (!request.url().startsWith(local)) {
      errors.push('检测到非演示地址');
      return route.abort();
    }
    if (request.method() === 'POST') hits.push([new URL(request.url()).pathname, request.postData()]);
    return route.continue();
  });
  await page.goto(local);
  assert.equal(await page.title(), '丰实客服 · 员工工作台演示');
  const frame = page.frameLocator('#toolbar');
  const customer = page.locator('#customer');
  const waitFor = text => customer.getByText(text, { exact: true }).first().waitFor();

  await waitFor('陈知予');
  await customer.getByRole('button', { name: '查看对话' }).click();
  await waitFor('周末也能安排送装吗？');
  await customer.getByRole('button', { name: '收起对话' }).click();
  assert.equal(await customer.locator('.qsp-bubble').count(), 0);
  await frame.locator('#tabs button').nth(1).click();
  await waitFor('林嘉宁');
  assert(!(await customer.innerText()).includes('陈知予'));
  await frame.locator('#tabs button').nth(2).click();
  await waitFor('匿名访客');
  assert((await customer.innerText()).includes('foreignId'));
  await frame.locator('#incoming').click();
  await waitFor('林嘉宁');
  await waitFor('8210004');
  await frame.locator('#create').click();
  await waitFor('8220005');
  assert.match(await customer.innerText(), /客服发起/);

  const text = '<svg onload=1>模拟确认';
  await frame.locator('#message').fill(text);
  await frame.locator('#message').press('Enter');
  await frame.locator('#stream').getByText(text).waitFor();
  for (const type of ['STAFF_MESSAGE', 'CLIENT_MESSAGE']) {
    if (type === 'CLIENT_MESSAGE') await frame.locator('#reply').click();
    await page.locator('#last').filter({ hasText: type + '  ·  #8220005  ·  已获取' }).waitFor();
  }
  assert.equal(await frame.locator('#stream svg').count(), 0);
  assert(!JSON.stringify(hits).includes('模拟确认'));
  assert(!(await page.locator('#log').textContent()).includes('模拟确认'));
  assert.equal(hits.filter(([url, body]) => url.endsWith('/context') &&
    JSON.parse(body).sessionId === '8220005').length, 3);
  await frame.locator('#close').click();
  await waitFor('8110001');
  await customer.getByRole('button', { name: '刷新' }).click();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(errors, []);
  for (const width of [1366, 810, 390, 360]) {
    await page.setViewportSize({ width, height: 790 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});

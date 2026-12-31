'use strict';

// 需预先打包并解压扩展。测试使用独立的临时浏览器，离线工作台从本机文件提供。
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

test('离线订单按会话隔离，切换卡片不改草稿、不发业务请求', {timeout:50000}, async t => {
  const dist = path.resolve(__dirname,'..','dist');
  const version = require('../extension/manifest.json').version;
  const original = process.env.FS_TEST_EXTENSION || path.join(dist,'fengshi-assistant-'+version);
  const manifest = JSON.parse(await fs.readFile(path.join(original,'manifest.json'),'utf8'));
  assert.equal(manifest.version,version);
  assert.equal(manifest.background.service_worker,'worker.js');
  // 无头浏览器没有工具栏手势授予 activeTab。仅临时测试副本可访问模拟站点，原包保持不动。
  const parent = await fs.realpath(dist);
  const extension = await fs.mkdtemp(path.join(parent,'fengshi-assistant-test-'));
  let context;
  t.after(async()=>{
    await context?.close();
    assert.equal(await fs.realpath(extension),extension);
    assert.equal(path.dirname(extension),parent);
    await fs.rm(extension,{recursive:true});
  });
  for (const name of await fs.readdir(original)) {
    assert.notEqual(name,'site-worker.js');
    if (name!=='manifest.json') await fs.copyFile(path.join(original,name),path.join(extension,name));
  }
  await fs.writeFile(path.join(extension,'manifest.json'),
    JSON.stringify({...manifest,host_permissions:['http://127.0.0.1/*']}));
  const url = 'http://127.0.0.1:18769/qiyu-staff-offline.html';
  context = await chromium.launchPersistentContext('',{
    channel:'chromium', executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    headless:true, chromiumSandbox:true, viewport:{width:1600,height:1010},
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  const blocked = [];
  await context.route(/^https?:\/\//,route=>{
    const req = route.request();
    if (req.url()===url && req.isNavigationRequest() && req.method()==='GET') {
      return route.fulfill({path:path.join(dist,'qiyu-staff-offline.html'),contentType:'text/html; charset=utf-8'});
    }
    blocked.push([req.method(),req.resourceType()]);
    return route.abort();
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:8000});
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  await page.goto(url);
  const select = name=>page.locator('#cards').getByText(name,{exact:true}).click();
  await select('Robin');
  assert.equal(await page.locator('aside[aria-label="丰实七鱼客服助手"]').count(),0);
  async function attach() {
    const frameReady = page.waitForEvent('framenavigated',f=>f.url().includes('/embedded.html#'));
    await worker.evaluate(async url=>{
      const tab = (await chrome.tabs.query({})).find(tab=>tab.url===url);
      if (!tab) throw Error('未定位离线工作台');
      await globalThis.FSLauncher.attach(tab.id,globalThis.FSCore.workspace(url,{workspaces:[]}));
    },url);
    return frameReady;
  }
  const frame = await attach();
  const orders = frame.locator('.fs-orders');
  const cards = orders.locator('details.order-card');
  const visible = orders.locator('details.order-card:visible');
  const toggle = orders.locator('button.order-toggle');
  const pinned = orders.locator('details.order-card.is-pinned');
  const editor = page.getByRole('textbox',{name:'本地客服草稿'});
  const robin = [601,602,603,604,605,606].map(n=>'D'+String(n).padStart(18,'0'));
  const mia = 'D000000000000000101';
  const tabs = frame.getByRole('navigation',{name:'辅助工具'});
  const replies = tabs.getByRole('button',{name:'推荐回复',exact:true});
  const draft = tabs.getByRole('button',{name:'草稿翻译',exact:true});
  async function risk(panel,expected) {
    assert.equal(await panel.locator('.visitor-trigger .visitor-risk').innerText(),expected);
    assert.equal(await panel.locator('.visitor-popover .visitor-risk').textContent(),expected);
    assert.equal(await panel.locator('.visitor-popover .visitor-risk').evaluate(n=>n.previousElementSibling.textContent),'风险评估');
  }
  async function waitForCustomer(panel,uid) {
    // 资料卡平时收起，等待新访客 ID 和本次会话的订单视图都已挂载。
    await panel.locator('.visitor-popover').getByText(uid,{exact:true}).waitFor({state:'attached'});
    await panel.locator('.fs-orders').waitFor({state:'attached'});
  }
  async function noIncomingCard(panel) {
    assert.equal(await panel.locator('.excerpt,.original,.translated').count(),0);
    assert.doesNotMatch(await panel.locator('body').textContent(),/最新客户来信|用户最新来信/);
  }
  async function openOrders(uid) {
    await waitForCustomer(frame,uid);
    const labels = await tabs.locator('button').allTextContents();
    assert.deepEqual(labels.map(text=>text.replace(/^订单\s*\d+$/,'订单')),['订单','推荐回复','草稿翻译']);
    assert.equal(await tabs.getByRole('button',{name:/^订单/}).getAttribute('aria-pressed'),'true');
    assert.equal(await replies.getAttribute('aria-pressed'),'false');
    assert.equal(await draft.getAttribute('aria-pressed'),'false');
    assert.equal(await orders.isVisible(),true);
    assert.equal(await frame.locator('.cs-service').isVisible(),false);
    assert.equal(await frame.locator('.draft textarea').isVisible(),false);
    await replies.click();
    await frame.locator('.cs-service').waitFor();
    assert.equal(await frame.getByRole('button',{name:/查看知识库|业务知识|聊天记录/}).count(),0);
    assert.equal(await replies.getAttribute('aria-pressed'),'true');
    assert.equal(await orders.isVisible(),false);
    await noIncomingCard(frame);
    if (uid==='demo_contact') await preview('replies-initial');
    await draft.click();
    assert.equal(await draft.getAttribute('aria-pressed'),'true');
    assert.equal(await frame.locator('.draft textarea').isVisible(),true);
    assert.equal(await orders.isVisible(),false);
    await noIncomingCard(frame);
    if (uid==='demo_contact') await preview('draft-initial');
    await replies.click();
    assert.equal(await replies.getAttribute('aria-pressed'),'true');
    assert.equal(await frame.locator('.draft textarea').isVisible(),false);
    await tabs.getByRole('button',{name:/^订单/}).click();
    await orders.waitFor();
    await noIncomingCard(frame);
  }
  async function preview(name,panel=frame) {
    const dir = process.env.FS_ORDER_PREVIEW;
    if (!dir) return;
    await fs.mkdir(dir,{recursive:true});
    const iframe = await panel.frameElement();
    await iframe.screenshot({path:path.join(dir,name+'.png'),animations:'disabled'});
  }
  async function unchanged(count) {
    assert.equal(await editor.inputValue(),'');
    assert.equal(await page.locator('.m-ct-message').count(),count);
    assert.deepEqual(blocked,[]);
  }
  async function checkFold(total,expanded) {
    assert.equal(await cards.count(),total);
    assert.equal(await visible.count(),expanded ? total : 3);
    assert.equal(await orders.getByRole('button',{name:'订单详情',exact:true}).count(),expanded ? total : 3);
    assert.equal(await orders.locator('details.order-card[hidden]').count(),expanded ? 0 : total-3);
    assert.equal(await toggle.getAttribute('aria-expanded'),String(expanded));
    const label = await toggle.innerText();
    assert.ok(label.includes(expanded ? '收起' : '展开其余 '+(total-3)+' 单'),label);
  }
  async function checkPinned() {
    await checkFold(6,false);
    assert.equal(await pinned.count(),1);
    assert.equal(await cards.first().evaluate(el=>el.classList.contains('is-pinned') && el.open),true);
    assert.equal(await orders.locator('details.order-card[open]').count(),1);
    assert.equal(await cards.first().locator('.order-id').innerText(),robin[2]);
    assert.match(await cards.first().locator('summary').innerText(),/已置顶/);
  }
  await openOrders('demo_contact');
  await checkFold(6,false);
  assert.deepEqual(await visible.locator('.order-id').allInnerTexts(),[robin[0],robin[3],robin[4]]);
  assert.deepEqual(await visible.locator('.order-badge').allInnerTexts(),['部分发货','发货中','问题订单']);
  assert.deepEqual(await cards.evaluateAll(els=>els.map(el=>el.open)),[true,false,false,false,false,false]);
  assert.equal(await pinned.count(),0);
  assert.match(await cards.first().innerText(),/部分发货/);
  assert.equal(await frame.locator('.reader').evaluate(el=>el.scrollWidth <= el.clientWidth),true);
  assert.match(await cards.first().locator('.order-goods').innerText(),/250K[\s\S]*× 2/);
  assert.equal(await cards.first().locator('summary .order-product').innerText(),'FC 26');
  assert.equal(await cards.first().locator('summary .order-area').innerText(),'欧洲区 · PS5');
  assert.equal(await cards.first().locator('.order-goods-context').count(),0);
  assert.doesNotMatch(await cards.first().locator('.order-fields').innerText(),/游戏区服|PS5/);
  assert.equal(await cards.first().locator('.order-line-amount').innerText(),'$59.90');
  assert.match(await cards.first().locator('.order-price').innerText(),/58\.90/);
  assert.match(await cards.first().locator('.order-fields').innerText(),/Visa · 已支付/);
  await preview('robin');
  const more = cards.first().locator('.order-more');
  await more.click();
  assert.equal(await cards.first().locator('li').count(),4);
  await more.click();
  assert.equal(await cards.first().locator('li').count(),3);
  const multiple = cards.nth(1);
  await multiple.locator('summary').click();
  assert.equal(await multiple.locator('.order-line').count(),2);
  assert.deepEqual(await multiple.locator('.order-line-amount').allInnerTexts(),['$15.00','$3.00']);
  assert.equal(await multiple.locator('.order-repeat').innerText(),'3 条');
  await multiple.locator('.order-more').click();
  assert.equal(await multiple.locator('.order-timeline li').count(),5);
  await multiple.locator('.order-more').click();
  await toggle.click();
  await checkFold(6,true);
  assert.deepEqual((await visible.locator('.order-id').allInnerTexts()).sort(),robin);
  for (const id of [robin[2],robin[5]]) {
    assert.equal(await cards.filter({hasText:id}).locator('.order-badge').innerText(),'已完成');
  }
  const refund = cards.filter({hasText:robin[1]});
  await refund.locator('summary').click();
  await orders.locator('details.order-card[open]').filter({hasText:robin[1]}).waitFor();
  assert.equal(await cards.first().evaluate(el=>el.open),false);
  assert.match(await refund.innerText(),/部分退款/);
  await preview('robin-refund');
  // 用实际嵌入的扩展页验证弹窗不改变当前展开的订单，关闭后仍能操作原列表。
  const sheet = frame.getByRole('dialog',{name:'订单详情'});
  await orders.locator('.order-entry').filter({hasText:robin[2]}).getByRole('button',{name:'订单详情'}).click();
  assert.equal(await sheet.locator('.order-id').innerText(),robin[2]);
  assert.equal(await sheet.locator('.order-timeline li').count(),8);
  await preview('robin-order-details');
  await page.keyboard.press('Escape');
  await sheet.waitFor({state:'detached'});
  assert.equal(await refund.evaluate(el=>el.open),true);
  await orders.locator('.order-entry').filter({hasText:robin[1]}).getByRole('button',{name:'订单详情'}).click();
  assert.match(await sheet.locator('.order-refund').innerText(),/USD 9\.00/);
  await sheet.getByRole('button',{name:'关闭订单详情'}).click();
  await orders.getByRole('button',{name:'刷新订单'}).click();
  await orders.locator('.order-refresh-status').filter({hasText:'已刷新'}).waitFor();
  await checkFold(6,true);
  assert.equal(await refund.evaluate(el=>el.open),true);
  await toggle.click();
  await checkFold(6,false);
  assert.equal(await refund.evaluate(el=>el.hidden && !el.open),true);
  await unchanged(1);
  async function incoming(text,panel=frame) {
    // 连续两条来信可能置顶同一单，必须等旧快照卸载后再检查订单和缓存计数。
    const orderView = panel.locator('.fs-orders');
    const previous = await orderView.elementHandle();
    await page.locator('#simulate').click();
    await page.locator('#incoming-text').fill(text);
    await page.locator('#inject').click();
    assert.equal(await page.locator('.m-ct-message .msg-text-content').last().innerText(),text);
    await panel.waitForFunction(node=>!node.isConnected,previous);
    await previous.dispose();
    await orderView.waitFor();
    await noIncomingCard(panel);
  }
  await incoming('Please check '+robin[2]);
  await checkPinned();
  assert.deepEqual(await pinned.locator('.order-timeline li span').allInnerTexts(),['已完成','发货完成','发货中']);
  assert.doesNotMatch(await pinned.innerText(),/未支付/);
  await preview('robin-pinned');
  await toggle.click();
  await checkFold(6,true);
  await toggle.click();
  await checkFold(6,false);
  await incoming('When was this completed?');
  await checkPinned();
  await frame.getByRole('button',{name:'推荐回复',exact:true}).click();
  await frame.getByRole('button',{name:/查看置顶订单/}).click();
  await checkPinned();
  await incoming('Please check '+mia);
  assert.equal(await pinned.count(),0);
  assert.equal(await orders.locator('details[open]').count(),0);
  assert.match(await orders.innerText(),/未匹配/);
  assert.ok(!(await orders.textContent()).includes(mia));
  await unchanged(4);

  await select('Mia Chen');
  await openOrders('demo_en');
  assert.equal(await cards.count(),1);
  assert.ok((await cards.first().locator('summary').first().innerText()).includes(mia));
  assert.match(await cards.first().innerText(),/发货中/);
  for (const id of robin) assert.ok(!(await orders.textContent()).includes(id));
  await preview('mia');
  await unchanged(6);

  await select('小禾');
  await openOrders('demo_c02');
  assert.equal(await cards.count(),0);
  assert.match(await orders.innerText(),/暂无模拟订单/);
  await risk(frame,'未评级');
  assert.doesNotMatch(await frame.locator('.visitor-popover').textContent(),/会员 UID|Mia Chen|Robin/);
  for (const id of [...robin,mia]) assert.ok(!(await orders.textContent()).includes(id));
  await preview('empty');
  await replies.click();
  // 普通版未携带 MMOEXP 凭据，不能发起推荐请求。
  const reference = frame.locator('.cs-service');
  assert.equal(await reference.getByRole('button',{name:'获取推荐回复'}).isDisabled(),true);
  await preview('recommendation');
  await draft.click();
  await frame.locator('.draft textarea').fill('Offline draft');
  await unchanged(1);

  await select('Alex');
  await openOrders('demo_coupon');
  assert.equal(await frame.locator('.draft textarea').inputValue(),'');
  assert.match(await orders.innerText(),/已加载 5 \/ 10/);
  const alexDetails=frame.locator('.visitor-popover');
  await frame.locator('.visitor-trigger').hover();
  await alexDetails.waitFor();
  await risk(frame,'未评级');
  assert.match(await alexDetails.innerText(),/已加载 5 \/ 10 单/);
  assert.match(await alexDetails.innerText(),/仅统计已加载/);
  assert.doesNotMatch(await alexDetails.innerText(),/\[hidden\]|电话尾号/);
  await preview('visitor-alex');
  await frame.locator('.mmo-label').hover();
  await alexDetails.waitFor({state:'hidden'});
  await checkFold(5,false);
  await preview('alex');
  await toggle.click();
  await checkFold(5,true);
  assert.deepEqual(await visible.locator('.order-badge').allInnerTexts(),Array(5).fill('已完成'));
  assert.equal(new Set(await visible.locator('.order-id').allInnerTexts()).size,5);
  assert.match(await cards.first().innerText(),/未加载单笔详情/);
  assert.equal(await orders.locator('.order-timeline').count(),0);
  assert.ok(!(await orders.innerText()).includes('[hidden]'));
  await unchanged(1);
  const last = await cards.last().locator('.order-id').innerText();
  await incoming('Order '+last);
  await checkFold(5,false);
  assert.equal(await pinned.locator('.order-id').innerText(),last);
  await incoming('My other order D000000000000000999');
  assert.match(await orders.innerText(),/已加载的订单中未匹配/);
  assert.equal(await pinned.count(),0);
  await unchanged(3);

  await select('乐乐');
  await orders.locator('h2').filter({hasText:'乐乐 的订单'}).waitFor({state:'attached'});
  await frame.getByRole('button',{name:'订单 2',exact:true}).click();
  await orders.getByRole('heading',{name:'乐乐 的订单'}).waitFor();
  assert.deepEqual(await visible.locator('.order-badge').allInnerTexts(),['验证通过','验证通过']);
  assert.deepEqual(await visible.locator('summary .order-product').allInnerTexts(),['流放之路 2','流放之路 2']);
  assert.deepEqual(await visible.locator('summary .order-area').allInnerTexts(),['亚洲服 · 标准区','欧洲服 · 赛季区']);
  assert.ok(await visible.last().locator('summary .order-area').isVisible());
  const shipping=visible.locator('summary .order-shipping strong');
  assert.deepEqual(await shipping.allInnerTexts(),['剩余发货量 1','尚未发货']);
  await orders.locator('.order-detail-button').first().click();
  await sheet.waitFor();
  assert.equal(await sheet.locator('.order-shipping strong').innerText(),'剩余发货量 1');
  assert.equal(await sheet.locator('.order-detail-summary .order-area').innerText(),'亚洲服 · 标准区');
  assert.equal(await sheet.locator('.order-goods-context').count(),0);
  assert.equal(await sheet.locator('.order-line').count(),2);
  await sheet.getByRole('button',{name:'关闭订单详情'}).click();
  await sheet.waitFor({state:'detached'});
  assert.deepEqual(blocked,[]);

  for (const [name,match] of [['小森',/退款申请待处理/],['Linh',/核对收货/],['亦辰',/无货/]]) {
    await select(name);
    await orders.locator('h2').filter({hasText:name+' 的订单'}).waitFor({state:'attached'});
    await frame.getByRole('button',{name:'订单 1',exact:true}).click();
    await orders.getByRole('heading',{name:name+' 的订单'}).waitFor();
    await risk(frame,name==='小森' ? '高风险' : '未评级');
    if (name==='小森') {
      await frame.locator('.visitor-trigger').hover();
      await frame.locator('.visitor-popover').waitFor();
      await preview('visitor-high');
      await frame.locator('.mmo-label').hover();
      await frame.locator('.visitor-popover').waitFor({state:'hidden'});
    }
    assert.equal(await cards.count(),1);
    assert.match(await cards.first().innerText(),match);
    assert.equal(await editor.inputValue(),'');
    assert.deepEqual(blocked,[]);
  }

  // 上述验收走正常的扩展加载流程。另起新文档，在顶层隔离环境计数，不替换样本结果。
  async function reads(install=false) {
    return worker.evaluate(async ({url,install})=>{
      const tab = (await chrome.tabs.query({})).find(tab=>tab.url===url);
      const target = {tabId:tab.id,frameIds:[0]};
      const world = 'ISOLATED';
      if (install) await chrome.scripting.executeScript({target,world,files:['order-samples.js']});
      const [result] = await chrome.scripting.executeScript({
        target,world,args:[install],func:install=>{
          if (install) {
            if (globalThis.__orderReads) throw Error('刷新页面后仍存在旧计数');
            const source = globalThis.FSOrderSamples;
            const calls = globalThis.__orderReads = [];
            globalThis.FSOrderSamples = {...source,forCustomer(key) {
              calls.push(key);
              return source.forCustomer(key);
            }};
          }
          return globalThis.__orderReads?.slice();
        }
      });
      return result.result;
    },{url,install});
  }
  async function freshRobin() {
    await page.reload();
    await select('Robin');
    assert.deepEqual(await reads(true),[]);
    const panel = await attach();
    await waitForCustomer(panel,'demo_contact');
    assert.deepEqual(await reads(),['robin']);
    return panel;
  }
  const cached = await freshRobin();
  const trigger = cached.locator('.visitor-trigger');
  const popover = cached.locator('.visitor-popover');
  await trigger.waitFor();
  assert.match(await trigger.innerText(),/Robin|@/i);
  assert.equal(await popover.isVisible(),false);
  await trigger.hover();
  await popover.waitFor();
  assert.match(await popover.innerText(),/Robin/);
  await risk(cached,'中风险');
  assert.match(await popover.innerText(),/订单[^\d]{0,12}6(?!\d)|\b6\s*(?:笔|单)/);
  await popover.hover();
  assert.equal(await popover.evaluate(el=>el.matches(':hover')),true);
  await preview('visitor',cached);
  assert.equal(await popover.isVisible(),true);
  await page.mouse.move(4,4);
  await popover.waitFor({state:'hidden'});
  await trigger.hover();
  await popover.waitFor();
  await cached.locator('.mmo-label').hover();
  await popover.waitFor({state:'hidden'});
  await trigger.press('Enter');
  await popover.waitFor();
  await page.keyboard.press('Escape');
  await popover.waitFor({state:'hidden'});
  assert.deepEqual(await reads(),['robin']);

  const orderTab = cached.getByRole('navigation',{name:'辅助工具'}).getByRole('button',{name:/^订单/});
  await cached.getByRole('button',{name:'推荐回复',exact:true}).click();
  assert.equal(await orderTab.getAttribute('aria-pressed'),'false');
  await trigger.hover();
  await popover.getByRole('button',{name:'查看订单'}).click();
  await popover.waitFor({state:'hidden'});
  assert.equal(await orderTab.getAttribute('aria-pressed'),'true');
  await cached.getByRole('button',{name:'推荐回复',exact:true}).click();
  await orderTab.click();
  const otherTab = await context.newPage();
  await otherTab.bringToFront();
  await page.bringToFront();
  await otherTab.close();
  await cached.locator('.order-id').filter({hasText:robin[0]}).waitFor();
  assert.deepEqual(await reads(),['robin']);
  for (const text of ['Please check '+robin[2],'Any news?']) {
    await incoming(text,cached);
    await cached.locator('.order-card.is-pinned .order-id').filter({hasText:robin[2]}).waitFor();
    assert.deepEqual(await reads(),['robin']);
  }
  await select('Mia Chen');
  await waitForCustomer(cached,'demo_en');
  assert.deepEqual(await reads(),['robin','mia']);
  await trigger.filter({hasText:'demo_en@example.invalid'}).waitFor();
  assert.doesNotMatch(await trigger.innerText(),/Robin/i);
  assert.equal(await popover.isVisible(),false);
  await trigger.hover();
  await popover.waitFor();
  assert.match(await popover.innerText(),/Mia Chen/);
  await risk(cached,'低风险');
  assert.doesNotMatch(await popover.textContent(),/Robin|demo_contact/i);
  await preview('visitor-mia',cached);
  assert.deepEqual(await reads(),['robin','mia']);
  await select('Robin');
  await waitForCustomer(cached,'demo_contact');
  assert.equal(await popover.isVisible(),false);
  await orderTab.click();
  await cached.locator('.order-id').filter({hasText:robin[0]}).waitFor();
  assert.deepEqual(await reads(),['robin','mia']);
  await unchanged(3);

  const detached = page.waitForEvent('framedetached',f=>f===cached);
  await cached.getByRole('button',{name:'停止辅助',exact:true}).click();
  await detached;
  const restarted = await attach();
  await waitForCustomer(restarted,'demo_contact');
  await restarted.getByRole('navigation',{name:'辅助工具'}).getByRole('button',{name:/^订单/}).click();
  await restarted.locator('.order-id').filter({hasText:robin[0]}).waitFor();
  assert.deepEqual(await reads(),['robin','mia']);
  await page.locator('#profile input[data-fs-contact="email"]').fill('different@example.invalid');
  await restarted.locator('.visitor-trigger').filter({hasText:'different@example.invalid'}).hover();
  const conflict=restarted.locator('.visitor-popover');
  await conflict.waitFor();
  assert.match(await conflict.innerText(),/请先核对客户身份/);
  await risk(restarted,'未评级');
  assert.doesNotMatch(await conflict.innerText(),/会员 UID|订单概况|robin@example.test/);
  assert.deepEqual(await reads(),['robin','mia']);
  await unchanged(3);
  await freshRobin();
  await unchanged(1);
});

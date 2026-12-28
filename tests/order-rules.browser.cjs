'use strict';

// 使用临时普通版扩展与断网浏览器。工作台、订单和来信都是本机样本。
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

test('订单号规则的预览、保存和恢复，隐藏自动填资料后仍置顶已核验订单', {timeout:60000}, async t=>{
  const root=path.resolve(__dirname,'..'), temp=path.join(root,'.qiyu');
  const [files,body]=JSON.parse(execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
    ['-B','-c','import json,qiyu_extension_local,qiyu_offline; print(json.dumps([qiyu_extension_local.FILES,qiyu_offline.render()]))'],
    {cwd:root,encoding:'utf8'}));
  const manifest=require('../extension/manifest.json');
  assert.equal(manifest.background.service_worker,'worker.js');
  assert(!files.includes('site-worker.js'));
  await fs.mkdir(temp,{recursive:true});
  const extension=await fs.mkdtemp(path.join(temp,'order-rules-'));
  let context;
  t.after(async()=>{
    await context?.close();
    assert.equal(path.dirname(await fs.realpath(extension)),await fs.realpath(temp));
    await fs.rm(extension,{recursive:true});
  });
  // 自动化不请求 activeTab，仅给临时副本模拟工作台的回环地址权限，排除全部真实站点。
  await fs.writeFile(path.join(extension,'manifest.json'),
    JSON.stringify({...manifest,host_permissions:['http://127.0.0.1/*']}));
  for (const file of files) {
    assert.equal(file,path.basename(file));
    await fs.copyFile(path.join(root,'extension',file),path.join(extension,file));
  }
  // 同步替换虚构订单的列表、单笔明细和日志编号，产品代码与表单逻辑均保持原样。
  const d='D000000000000000601', r='R123456789012345678', custom='FS-20261224-001';
  const other='T1234567890123456789';
  const renumber={D000000000000000603:custom,D000000000000000604:r,D000000000000000605:other};
  await fs.appendFile(path.join(extension,'order-samples.js'),'\n'+
    '(function(map){const original=FSOrderSamples.forCustomer;'+
    'FSOrderSamples.forCustomer=key=>JSON.parse(JSON.stringify(original(key),'+
    '(k,v)=>typeof v==="string" && Object.hasOwn(map,v) ? map[v] : v));})('+JSON.stringify(renumber)+');');
  context=await chromium.launchPersistentContext('',{
    channel:'chromium',executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    headless:true,chromiumSandbox:true,offline:true,serviceWorkers:'block',viewport:{width:1600,height:1010},
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  const errors=[], url='http://127.0.0.1:18769/qiyu-staff-offline.html';
  await context.route(/^https?:\/\//,route=>{
    const req=route.request();
    if (req.url()===url && req.isNavigationRequest() && req.method()==='GET')
      return route.fulfill({contentType:'text/html; charset=utf-8',body});
    errors.push(req.method()+' '+req.resourceType());
    return route.abort();
  });
  const worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:8000});
  context.setDefaultTimeout(6000);
  context.on('weberror',event=>errors.push(event.error().message));
  const page=await context.newPage();
  const button=(node,name)=>node.getByRole('button',{name,exact:true});
  const profile=page.locator('[data-fs-contact="order"]');
  const storage=()=>worker.evaluate(()=>chrome.storage.local.get(null));
  async function attach(target) {
    await target.bringToFront();
    await target.goto(url);
    await target.locator('#cards').getByText('Robin',{exact:true}).click();
    const ready=target.waitForEvent('framenavigated',f=>f.url().includes('/embedded.html#'));
    await worker.evaluate(async url=>{
      const tab=(await chrome.tabs.query({active:true})).find(tab=>tab.url===url);
      await FSLauncher.attach(tab.id,FSCore.workspace(url));
    },url);
    const frame=await ready;
    const trigger=button(frame,'订单号规则'), dialog=frame.locator('dialog.order-settings');
    const rows=dialog.locator('.order-rule'), sample=dialog.locator('.order-sample');
    const pattern=i=>rows.nth(i).locator('input[type=text]');
    const enabled=i=>rows.nth(i).getByRole('checkbox');
    const preview=()=>dialog.locator('.order-preview').textContent();
    async function open() {
      await trigger.click();
      await pattern(0).waitFor();
      assert.equal(await sample.inputValue(),'');
      assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    }
    async function save() {
      await button(dialog,'保存').click();
      await dialog.waitFor({state:'detached'});
    }
    await frame.locator('.fs-orders').waitFor({state:'attached'});
    return {frame,dialog,rows,sample,pattern,enabled,preview,open,save};
  }

  const {frame,dialog,rows,sample,pattern,enabled,preview,open,save}=await attach(page);
  await open();
  assert.equal(await rows.count(),3);
  assert.deepEqual(await Promise.all([0,1,2].map(i=>enabled(i).isChecked())),[true,false,false]);
  await sample.fill([d,r,custom,custom.toLowerCase(),'PreviewOnly'].join(' '));
  assert((await preview()).includes(d));
  assert(!(await preview()).includes(r));
  await enabled(1).check();
  await button(dialog,'添加规则').click();
  await pattern(3).fill('[');
  const before=await storage();
  await button(dialog,'保存').click();
  assert.match(await dialog.locator('.order-error').textContent(),/第 4 条/);
  assert.deepEqual(await storage(),before);
  const rule='^FS-\\d{8}-\\d{3}$';
  await pattern(3).fill(rule);
  assert.deepEqual((await preview()).split('\n').slice(1),[d,r,custom]);
  await enabled(0).uncheck();
  assert.deepEqual((await preview()).split('\n').slice(1),[r,custom]);
  await save();
  const saved=await storage();
  assert.notDeepEqual(saved,before);
  assert.doesNotMatch(JSON.stringify(saved),/PreviewOnly|FS-20261224-001|R123456789012345678/);

  const pinned=frame.locator('.fs-orders .order-card.is-pinned .order-id');
  async function incoming(text) {
    const previous=await frame.locator('.fs-orders').elementHandle();
    await page.locator('#simulate').click();
    await page.locator('#incoming-text').fill(text);
    await page.locator('#inject').click();
    await frame.waitForFunction(node=>!node.isConnected,previous);
    await previous.dispose();
    await frame.locator('.fs-orders').waitFor({state:'attached'});
  }
  const auto=frame.locator('.profile-tools,.profile-toggle,.profile-warning');
  assert.equal(await auto.count(),0);
  assert.equal(await profile.inputValue(),'');
  await incoming(custom);
  assert.equal(await profile.inputValue(),'');
  assert.equal(await pinned.textContent(),custom);
  await profile.fill(custom);
  await incoming(r);
  assert.equal(await pinned.textContent(),r);
  assert.equal(await profile.inputValue(),custom);
  await incoming(custom+' and '+r);
  assert.equal(await pinned.count(),0);
  assert.match(await frame.locator('.fs-orders').textContent(),/多笔/);
  await incoming(d);
  assert.equal(await pinned.count(),0);
  await open();
  await enabled(0).check();
  await save();
  await pinned.filter({hasText:d}).waitFor({state:'attached'});
  assert.equal(await profile.inputValue(),custom);
  assert.equal(await page.locator('#draft').inputValue(),'');

  // A 的旧消息在当时没有匹配。B 启用 T 规则后，A 应更新置顶，但不能回填坐席清空的资料。
  await profile.fill('');
  await incoming(other);
  assert.equal(await profile.inputValue(),'');
  await button(frame,'草稿翻译').click();
  const draft=frame.locator('.draft textarea'), content='Draft in tab A';
  await draft.fill(content);
  await page.evaluate(()=>{
    window.orderWrites=0;
    document.addEventListener('input',e=>{
      if (e.target.matches('[data-fs-contact="order"]')) window.orderWrites++;
    });
  });
  const tabB=await context.newPage(), b=await attach(tabB);
  await b.open();
  assert.equal(await b.enabled(2).isChecked(),false);
  await b.enabled(2).check();
  await b.save();
  await page.bringToFront();
  await pinned.filter({hasText:other}).waitFor({state:'attached'});
  await draft.waitFor();
  assert.equal(await draft.inputValue(),content);
  assert.equal(await auto.count(),0);
  assert.equal(await profile.inputValue(),'');
  assert.equal(await page.evaluate(()=>window.orderWrites),0);
  await tabB.close();

  const next=await attach(page);
  await next.open();
  assert.equal(await next.rows.count(),4);
  assert.equal(await next.pattern(3).inputValue(),rule);
  assert.equal(await next.enabled(1).isChecked(),true);
  assert.equal(await next.enabled(2).isChecked(),true);
  await button(next.dialog,'删除规则 4').click();
  assert.equal(await next.rows.count(),3);
  await button(next.dialog,'取消').click();
  await next.dialog.waitFor({state:'detached'});
  await next.open();
  assert.equal(await next.rows.count(),4);
  await button(next.dialog,'恢复默认').click();
  await next.save();
  await next.open();
  assert.equal(await next.rows.count(),3);
  assert.deepEqual(await Promise.all([0,1,2].map(i=>next.enabled(i).isChecked())),[true,false,false]);
  await next.sample.fill([custom,r,d].join(' '));
  assert.deepEqual((await next.preview()).split('\n').slice(1),[d]);
  await page.keyboard.press('Escape');
  await next.dialog.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
});

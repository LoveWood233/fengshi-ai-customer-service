'use strict';

// 从普通版发行清单制作临时扩展。现场版使用测试租户和虚构凭据。浏览器断网，所有工作台均为内存页面。
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

for (const field of [false,true]) test((field?'模拟现场版':'普通版')+'工作台自动加载、路由切换、手动停止和租户隔离', {timeout:60000}, async t=>{
  const root=path.resolve(__dirname,'..'), temp=path.join(root,'.qiyu');
  const files=JSON.parse(execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
    ['-B','-c','import json,qiyu_extension_local as build; print(json.dumps(build.FILES))'],
    {cwd:root,encoding:'utf8'}));
  assert.ok(!files.includes('site-worker.js'));
  await fs.mkdir(temp,{recursive:true});
  const extension=await fs.mkdtemp(path.join(temp,'auto-workspace-'));
  let context;
  t.after(async ()=>{
    await context?.close();
    assert.equal(path.dirname(await fs.realpath(extension)),await fs.realpath(temp));
    await fs.rm(extension,{recursive:true});
  });
  assert.equal(require('../extension/manifest.json').background.service_worker,'worker.js');
  for(const file of ['manifest.json',...files]) {
    assert.equal(file,path.basename(file));
    await fs.copyFile(path.join(root,'extension',file),path.join(extension,file));
  }

  if (field) {
    const manifest=require('../extension/manifest.json');
    const background={service_worker:'site-worker.js'};
    await fs.writeFile(path.join(extension,'manifest.json'),JSON.stringify({...manifest,background}));
    await fs.copyFile(path.join(root,'extension/datacenter.js'),path.join(extension,'datacenter.js'));
    await fs.writeFile(path.join(extension,'site-worker.js'),`
      globalThis.outbound=0;
      globalThis.fetch=async()=>{outbound++;throw Error('禁止联网');};
      importScripts('worker.js','datacenter.js');
      FSDataCenter.register({serviceOrigin:'https://support.example.invalid',tenant:'sample.servehub.aiconn.com',access:'dummy'});
    `,{flag:'wx'});
  }
  context=await chromium.launchPersistentContext('',{
    channel:'chromium',executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    headless:true,chromiumSandbox:true,offline:true,serviceWorkers:'block',
    viewport:{width:1600,height:930},args:['--disable-background-networking','--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  const blocked=[];
  const app='<div class="m-kefu-chat" style="height:85vh"><div class="m-chat-empty">请选择会话</div></div>';
  let body=app;
  await context.route(/^https?:\/\//,route=>{
    const request=route.request();
    if (request.isNavigationRequest() && request.method()==='GET') {
      return route.fulfill({contentType:'text/html; charset=utf-8',
        body:'<!doctype html><link rel="icon" href="data:,"><body class="m-basic-kefu">'+body});
    }
    blocked.push([request.method(),request.resourceType()]);
    return route.abort();
  });
  const worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:8000});
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  const host=page.locator('aside[aria-label="丰实七鱼客服助手"]');
  const panel=f=>f.url().startsWith('chrome-extension://') && f.url().includes('/embedded.html#');
  async function opened() {
    await host.waitFor();
    const frame=page.frames().find(panel) || await page.waitForEvent('framenavigated',panel);
    const stop=frame.getByRole('button',{name:'停止辅助'});
    await stop.waitFor();
    const authorized=field && new URL(page.url()).origin===origin;
    assert.equal(await frame.locator('.mmo-label').innerText(),authorized ? 'MMOEXP' : '未授权');
    assert.equal(await host.count(),1);
    assert.equal(page.frames().filter(panel).length,1);
    return stop;
  }
  async function absent() {
    await host.waitFor({state:'detached'});
    await page.waitForTimeout(450);
    assert.equal(await host.count(),0,page.url());
    assert.equal(page.frames().filter(panel).length,0);
  }
  const origin='https://sample.servehub.aiconn.com';
  for(const url of [origin+'/chat/settings',origin+':8443/chat/',origin+'/chat/#login',
    'https://servehub.aiconn.com.evil.invalid/chat','https://otherservehub.aiconn.com/chat/',
    'http://sample.servehub.aiconn.com/chat/',origin+'/admin']) {
    await page.goto(url);
    await absent();
  }

  const navigate=route=>page.evaluate(path=>history.pushState({},'',path),route);
  await navigate('/chat/?origin=demo');
  await opened();
  await navigate('/admin');
  await absent();

  for(const url of ['https://servehub.aiconn.com/chat','https://desk.team.servehub.aiconn.com/chat/']) {
    await page.goto(url);
    await opened();
  }
  // 顶层还在加载时，内嵌子页面的聊天区不能触发挂载。
  body='<iframe srcdoc="<div class=m-kefu-chat>child</div>"></iframe>';
  await page.goto(origin+'/chat/');
  await absent();
  await page.evaluate(app=>document.body.insertAdjacentHTML('beforeend',app),app);
  await opened();

  // 折叠按钮位于封闭 Shadow DOM 左侧，真实点击折叠和展开。
  const rect=await host.boundingBox();
  await page.mouse.click(rect.x-10,rect.y+88);
  await host.waitFor({state:'hidden'});
  await navigate('/chat/?session=demo');
  await page.waitForTimeout(350);
  assert.equal(await host.isVisible(),false);
  assert.equal(await host.count(),1);
  await page.mouse.click(rect.x+rect.width-10,rect.y+88);
  const stop=await opened();
  await stop.click();
  await navigate('/chat/?session=next');
  await page.evaluate(()=>document.body.append(document.createElement('div')));
  await absent();

  // 模拟工具栏使用相同启动入口，重复操作不会挂两份助手。
  const manual=()=>worker.evaluate(async url=>{
    const tab=(await chrome.tabs.query({})).find(t=>t.url===url);
    await FSLauncher.attach(tab.id,FSCore.workspace(url,{workspaces:[]}));
  },page.url());
  await manual();
  await opened();
  await manual();
  await (await opened()).click();
  await absent();
  body=app;
  await page.reload();
  await opened();
  if (field) assert.equal(await worker.evaluate(()=>globalThis.outbound),0);
  assert.deepEqual(blocked,[]);
});

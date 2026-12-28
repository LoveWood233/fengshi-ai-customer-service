'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {setTimeout:delay} = require('node:timers/promises');
const {chromium} = require('playwright');
const path = require('node:path');
const fs = require('node:fs/promises');
const {execFileSync} = require('node:child_process');

// 仅使用发行白名单中的源码。临时后台只记录虚构邮箱，不允许请求真实服务。
async function offlineExtension(t,desk) {
  const cwd = path.resolve(__dirname,'..'), temp = path.join(cwd,'.qiyu');
  const names = JSON.parse(execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
    ['-B','-c','import json,qiyu_extension_local as pack; print(json.dumps(pack.FILES))'],
    {cwd,encoding:'utf8'}));
  assert(!names.includes('site-worker.js'));
  await fs.mkdir(temp,{recursive:true});
  const prefix = path.join(temp,'visitor-email-');
  const dir = await fs.mkdtemp(prefix);
  let context;
  t.after(async ()=>{
    await context?.close();
    assert.equal(path.dirname(await fs.realpath(dir)),await fs.realpath(temp));
    assert(dir.startsWith(prefix));
    await fs.rm(dir,{recursive:true});
  });
  for (const name of [...names,'datacenter.js']) {
    assert.equal(name,path.basename(name));
    await fs.copyFile(path.join(cwd,'extension',name),path.join(dir,name));
  }
  const manifest = require('../extension/manifest.json');
  assert.equal(manifest.background.service_worker,'worker.js');
  const background = {service_worker:'site-worker.js'};
  await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({...manifest,background}),{flag:'wx'});
  await fs.writeFile(path.join(dir,'site-worker.js'),`
    globalThis.calls=[];
    globalThis.fetch=async (url,options)=>{
      const body=JSON.parse(options.body);
      if (url.endsWith('/event') && body.action==='confirm_email') return Response.json({ok:true});
      if (!url.endsWith('/orders')) {
        calls.push('unexpected');
        throw Error('禁止其他请求');
      }
      calls.push(body.email);
      return Response.json({source:'datacenter',view:{orders:[],total:0,note:'模拟查单完成'}});
    };
    importScripts('worker.js','datacenter.js');
    FSDataCenter.register({serviceOrigin:'https://support.example.invalid',tenant:'sample.servehub.aiconn.com',access:'dummy'});
  `,{flag:'wx'});

  context = await chromium.launchPersistentContext('',{
    headless:true,chromiumSandbox:true,channel:'chromium',offline:true,serviceWorkers:'block',
    executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    viewport:{width:1700,height:940},
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except='+dir,'--load-extension='+dir]
  });
  const url='https://sample.servehub.aiconn.com/chat/', blocked=[];
  await context.route(/^https?:\/\//,route=>{
    const request=route.request();
    if (request.url()===url && request.isNavigationRequest() && request.method()==='GET')
      return route.fulfill({contentType:'text/html;charset=utf-8',
        body:'<!doctype html><link rel="icon" href="data:,"><body class="m-basic-kefu">'+desk});
    blocked.push(request.resourceType());
    return route.abort();
  });
  const worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:8000});
  // 新建临时配置时先确认扩展已注册处理器，再进入第一张模拟工作台。
  const ready=()=>worker.evaluate(()=>typeof globalThis.FSDataCenter?.allowed==='function');
  for (let i=0; i<100 && !await ready(); i++) await delay(20);
  assert.ok(await ready());
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  const panel=f=>f.url().startsWith('chrome-extension://') && f.url().includes('/embedded.html#');
  await page.goto(url);
  await page.locator('aside[aria-label="丰实七鱼客服助手"]').waitFor();
  const frame=page.frames().find(panel) || await page.waitForEvent('framenavigated',panel);
  return {page,frame,blocked,calls:()=>worker.evaluate(()=>globalThis.calls)};
}

// 零查单断言须覆盖 1 秒自动核验窗口和页面更新防抖，不能只看首次绘制结果。
async function unchanged(calls,expected) {
  await delay(1600);
  assert.deepEqual(await calls(),expected);
}

function field(key,label,value) {
  return `<div class="ant-form-item"><div class="ant-row">
    <div class="ant-form-item-label ant-col"><label for="${key}">${label}</label></div>
    <div class="ant-form-item-control ant-col"><div class="ant-form-item-control-input">
      <div class="ant-form-item-control-input-content"><span>${value}</span></div>
    </div></div>
  </div></div>`;
}

// 资料里的 Email source、聊天正文和隐藏字段都不能充当下单邮箱。
function conversation(id,question,address,{zh=false,noName=false,noCardName=false,duplicate=false}={}) {
  const name='Guest'+id.slice(-6);
  return `
    <div class="m-chat-session">
      <div class="m-session-card z-crt" data-id="${id}"><span class="truncate">${noCardName?'':name}</span></div>
      ${duplicate?'<div class="m-session-card" data-id="919000000000000009"><span class="truncate">'+name+'</span></div>':''}
    </div>
    <div class="m-chat-pannel"><div class="m-chat-pannel-list">
      <div class="m-ct-message" data-message-id="message-${id}">
        <div class="msg-wrap left"><div class="msg-text msg-left">
          <div class="msg-bubble"><p><span class="msg-text-content">${question}</span></p></div>
        </div></div>
      </div>
    </div></div>
    <div class="m-chat-helper"><div class="m-customer-profile"><div class="m-userInfo-personalInfo">
      <form class="ant-form">
        ${field('name',zh?'姓名':'Name',`<input id="name" class="ant-input" value="${noName?'':name}">`)}
        ${field('mail',zh?'邮箱':'Mail',address)}
        ${field('source','Email source','source@example.test')}
        <div hidden>${field('hidden','邮箱','hidden@example.test')}</div>
      </form>
    </div></div></div>`;
}

test('资料缺少姓名或同名多卡时须手动核对，切换访客不沿用上一次确认', {timeout:45000}, async t=>{
  const first='buyer@example.test', second='next@example.test';
  const firstDesk=conversation('910000000000000001','Check my order. backup@example.test',first,{noName:true});
  const desk='<div class="m-kefu-chat">'+firstDesk+'</div>';
  const {page,frame,blocked,calls}=await offlineExtension(t,desk);
  const title=frame.locator('.visitor-trigger');
  const details=frame.locator('#visitor-profile');
  const confirm=frame.getByRole('button',{name:'确认邮箱并查单'});
  async function pending(email) {
    await title.filter({hasText:email}).waitFor();
    assert.match(await title.innerText(),/待核对/);
    await title.click();
    await details.waitFor();
    assert.ok((await details.innerText()).includes(email));
    await details.getByRole('button',{name:'去订单页核对邮箱'}).click();
    await confirm.waitFor();
    assert.equal(await frame.locator('.order-email').innerText(),email);
  }
  await pending(first);
  await unchanged(calls,[]);
  await confirm.click();
  await frame.locator('.fs-orders .order-empty').filter({hasText:'模拟查单完成'}).waitFor();
  assert.deepEqual(await calls(),[first]);
  assert.equal(await confirm.count(),0);
  assert.ok((await title.innerText()).includes(first));
  assert.doesNotMatch(await title.innerText(),/待核对/);

  const switchTo=html=>page.locator('.m-kefu-chat').evaluate((node,html)=>{node.innerHTML=html;},html);
  // 模拟工作台先更新卡片和聊天记录，右侧仍保留上一位访客的资料。
  const empty=conversation('910000000000000003','Hello','—');
  await page.locator('.m-kefu-chat').evaluate((node,html)=>{
    const next=document.createElement('div');
    next.innerHTML=html;
    for (const section of ['.m-chat-session','.m-chat-pannel'])
      node.querySelector(section).replaceWith(next.querySelector(section));
  },empty);
  await title.filter({hasText:'000003'}).waitFor();
  assert.doesNotMatch(await frame.locator('body').textContent(),/@example\.test/);
  await switchTo(conversation('910000000000000004','Hello again','—'));
  await title.filter({hasText:'000004'}).waitFor();
  assert.doesNotMatch(await frame.locator('body').textContent(),/@example\.test/);
  assert.equal(await frame.locator('.order-email').count(),0);
  await switchTo(conversation('910000000000000002','Where is my delivery?',second,{zh:true,duplicate:true}));
  await pending(second);
  assert.ok(!(await frame.locator('body').textContent()).includes(first));
  await unchanged(calls,[first]);
  assert.deepEqual(blocked,[]);
});

test('中英文只读邮箱稳定后自动查单，资料异步错位、旧邮箱重新挂载和返回原会话均不重查', {timeout:45000}, async t=>{
  const a='910000000000000011', b='910000000000000012';
  const first='first@example.test', second='second@example.test';
  const original=conversation(a,'Where is my order?',first);
  const chinese=email=>conversation(b,'我的订单到哪了？',email,{zh:true});
  const {page,frame,blocked,calls}=await offlineExtension(t,'<div class="m-kefu-chat">'+original+'</div>');
  const root=page.locator('.m-kefu-chat'), title=frame.locator('.visitor-trigger');
  const swap=html=>root.evaluate((node,markup)=>{node.innerHTML=markup;},html);
  async function automatic(email,before) {
    await title.filter({hasText:'核对中'}).waitFor();
    assert.deepEqual(await calls(),before);
    assert.equal(await frame.getByText('确认邮箱并查单',{exact:true}).count(),0);
    await frame.locator('.fs-orders .order-empty').filter({hasText:'模拟查单完成'}).waitFor({state:'attached'});
    assert.deepEqual(await calls(),[...before,email]);
    assert.ok((await title.innerText()).includes(email));
    assert.doesNotMatch(await title.innerText(),/待核对|核对中/);
  }
  async function noOldProfile() {
    await unchanged(calls,[first]);
    assert.doesNotMatch(await frame.locator('body').textContent(),/first@example\.test/);
  }
  await automatic(first,[]);
  await root.evaluate((node,html)=>{
    const next=document.createElement('div');
    next.innerHTML=html;
    for (const section of ['.m-chat-session','.m-chat-pannel'])
      node.querySelector(section).replaceWith(next.querySelector(section));
  },chinese(second));
  await title.filter({hasText:'000012'}).waitFor();
  await noOldProfile();
  // 右侧先刷新姓名，同一个表单仍显示上一位的地址。
  await page.locator('#name').evaluate(el=>{
    el.value='Guest000012';
    el.parentElement.replaceChildren(el);
  });
  await noOldProfile();
  // 七鱼重新创建表单后，原有节点引用丢失，仍不能接纳旧邮箱。
  await swap(chinese(first));
  await noOldProfile();
  await page.locator('.ant-form-item').filter({has:page.locator('label[for="mail"]')})
    .locator('.ant-form-item-control-input-content > span').evaluate((node,email)=>{node.textContent=email;},second);
  await automatic(second,[first]);
  await swap(original);
  await title.filter({hasText:first}).waitFor();
  await unchanged(calls,[first,second]);
  assert.doesNotMatch(await title.innerText(),/待核对|核对中/);
  // 同一访客再次进线时会话编号不同，仅凭同名和相同地址不沿用原会话的确认。
  await swap(conversation('920000000000000011','A separate conversation.',first));
  await title.filter({hasText:'待核对'}).waitFor();
  await unchanged(calls,[first,second]);
  assert.deepEqual(blocked,[]);
});

test('卡片无名称、手工编辑邮箱与核验中快速切换都不会自动提交该地址', {timeout:45000}, async t=>{
  const blank='blank@example.test', edited='edited@example.test', old='cancel@example.test';
  const desk=conversation('910000000000000021','Hello',blank,{noCardName:true});
  const {page,frame,blocked,calls}=await offlineExtension(t,'<div class="m-kefu-chat">'+desk+'</div>');
  const title=frame.locator('.visitor-trigger');
  const swap=html=>page.locator('.m-kefu-chat').evaluate((node,markup)=>{node.innerHTML=markup;},html);
  await title.filter({hasText:blank}).waitFor();
  assert.match(await title.innerText(),/待核对/);
  await unchanged(calls,[]);
  await swap(conversation('910000000000000022','Question',old));
  await title.filter({hasText:'核对中'}).waitFor();
  await swap(conversation('910000000000000023','Question','<input id="mail" type="email" value="">'));
  await page.locator('#mail').fill(edited);
  await page.locator('#mail').blur();
  await title.filter({hasText:edited}).waitFor();
  await unchanged(calls,[]);
  assert.match(await title.innerText(),/待核对/);
  assert.equal(await frame.getByText('确认邮箱并查单',{exact:true}).count(),1);
  assert.deepEqual(blocked,[]);
});

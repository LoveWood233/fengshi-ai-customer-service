'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {chromium} = require('playwright');
const path = require('node:path');
const fs = require('node:fs/promises');
const {execFileSync} = require('node:child_process');
const {setTimeout:delay} = require('node:timers/promises');

// 仅使用发行白名单中的源码。临时后台只记录模拟请求的路径与 JSON 请求体，不允许请求真实服务。
async function offlineExtension(t,desk) {
  const cwd = path.resolve(__dirname,'..'), temp = path.join(cwd,'.qiyu');
  const names = JSON.parse(execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
    ['-B','-c','import json,qiyu_extension_local as pack; print(json.dumps(pack.FILES))'],
    {cwd,encoding:'utf8'}));
  assert(!names.includes('site-worker.js'));
  await fs.mkdir(temp,{recursive:true});
  const prefix = path.join(temp,'recommend-context-');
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
      const path=new URL(url).pathname, body=JSON.parse(options.body);
      calls.push({path,method:options.method,body});
      switch(path) {
        case '/cs/assistant/v1/status': return Response.json({features:['recommend','conversation']});
        case '/cs/assistant/v1/recommend':
          if (globalThis.failNext) {
            globalThis.failNext=false;
            return Response.json({error:'busy'},{status:429});
          }
          return Response.json({reply:'This suggestion is only a draft. '+calls.filter(call=>call.path===path).length});
        case '/cs/assistant/v1/translate': return Response.json({text:'模拟翻译'});
        case '/cs/assistant/v1/event': return Response.json({ok:true});
        default: throw Error('禁止其他请求');
      }
    };
    importScripts('worker.js','datacenter.js');
    FSDataCenter.register({serviceOrigin:'https://support.example.invalid',tenant:'sample.servehub.aiconn.com',access:'dummy'});
    globalThis.registered=true;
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
  for (let n=0; n<60 && !await worker.evaluate(()=>globalThis.registered); ++n) await delay(50);
  assert.equal(await worker.evaluate(()=>globalThis.registered),true);
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  const panel=f=>f.url().startsWith('chrome-extension://') && f.url().includes('/embedded.html#');
  await page.goto(url);
  await page.locator('aside[aria-label="丰实七鱼客服助手"]').waitFor();
  const frame=page.frames().find(panel) || await page.waitForEvent('framenavigated',panel);
  return {page,frame,blocked,calls:()=>worker.evaluate(()=>globalThis.calls),
    failNext:()=>worker.evaluate(()=>{globalThis.failNext=true;})};
}

async function openReplies(frame) {
  await frame.getByRole('button',{name:'推荐回复',exact:true}).click();
}

function bubble(key, role, text, flag='') {
  const side=role==='staff' ? 'right' : 'left';
  return `<div class="m-ct-message" data-message-id="${key}">
    <div class="msg-wrap ${side}"><div class="msg-text msg-${side} ${flag}">
      <div class="msg-bubble"><p><span class="msg-text-content">${text}</span></p></div>
    </div></div>
  </div>`;
}

function chat(id, rows) {
  return `<div class="m-chat-session">
      <div class="m-session-card z-crt" data-id="${id}"><span class="truncate">Guest${id}</span></div>
    </div>
    <div class="m-chat-pannel"><div class="m-chat-pannel-list">
      ${rows.map((row,i)=>bubble(id+'-'+i,...row)).join('')}
    </div></div>`;
}

test('推荐只在点击时发送当前访客脱敏上下文，合并连续来信并区分真实回复和推荐草稿', {timeout:50000}, async t=>{
  const a='910000000000000031', b='910000000000000032';
  const rows=[
    ['visitor','Where is my package? Contact buyer@example.test or +1 202 555 0143.'],
    ['staff','This note is private.', 'z-private'],
    ['visitor','This message was withdrawn.', 'z-withdraw'],
    ['staff','I will check with the team.'],
    ['staff','This message failed to send.','msg-failed'],
    ['visitor','I placed it yesterday.'],
    ['visitor','Can you check again?']
  ];
  const draft='Unsent editor contents.';
  const desk='<div class="m-kefu-chat">'+chat(a,rows)+'</div>'+
    '<textarea id="draft">'+draft+'</textarea><button id="send">发送</button>';
  const {page,frame,blocked,calls}=await offlineExtension(t,desk);
  await page.evaluate(()=>{
    window.sends=0;
    document.getElementById('send').onclick=()=>{window.sends++;};
    document.addEventListener('keydown',e=>{ if (e.key==='Enter') window.sends++; });
  });
  const bot=frame.locator('.cs-original');
  const ask=frame.getByRole('button',{name:'获取推荐回复'});
  const queries=async()=>(await calls()).filter(c=>c.path.endsWith('/recommend'));
  async function ready(id,n) {
    await frame.locator('.visitor-trigger').filter({hasText:'Guest'+id}).waitFor();
    await openReplies(frame);
    await frame.locator('.cs-context').waitFor();
    await ask.waitFor();
    assert.equal(await frame.locator('.profile-tools,.profile-toggle,.profile-warning').count(),0);
    assert.equal(await frame.locator('.session-tools').isVisible(),false);
    assert.equal((await queries()).length,n);
  }
  async function generate(n) {
    await ask.click();
    await bot.waitFor();
    const sent=await queries();
    assert.equal(sent.length,n);
    assert.equal(sent.at(-1).method,'POST');
    const {body}=sent.at(-1);
    assert.equal(body.context,'unlinked');
    assert.deepEqual(Object.keys(body.conversation).sort(),['history','orderHint','summary']);
    return body;
  }
  const replace=html=>page.locator('.m-kefu-chat').evaluate((node,html)=>{node.innerHTML=html;},html);
  await ready(a,0);
  assert.match(await frame.locator('.cs-context').innerText(),/合并 2 条来信/);
  assert.deepEqual(await calls(),[]);
  const first=await generate(1);
  assert.ok(await frame.locator('.cs-result .insert-reply').first().isVisible());
  assert.equal(first.text,'I placed it yesterday.\nCan you check again?');
  const {history,orderHint,summary}=first.conversation;
  assert.equal(history.length,2);
  assert.equal(history[0].role,'visitor');
  assert.match(history[0].text,/Where is my package/);
  assert.deepEqual(history[1],{role:'staff',text:rows[3][1]});
  assert.deepEqual(summary,[]);
  assert.equal(orderHint,0);

  // 模拟工作台收到一条已发出的客服回复，内容与先前推荐的草稿不同。
  const actual='Thanks for waiting. We are checking the warehouse.';
  await page.locator('.m-chat-pannel-list').evaluate((el,html)=>el.insertAdjacentHTML('beforeend',html),
    bubble(a+'-staff','staff',actual)+bubble(a+'-follow','visitor','I meant order D000000000000000604.'));
  await ready(a,1);
  const follow=await generate(2);
  assert.equal(follow.session,first.session);
  assert.deepEqual(follow.conversation.history.at(-1),{role:'staff',text:actual});
  assert.equal(follow.conversation.orderHint,-1);
  assert.match(follow.text,/I meant order/);
  assert.doesNotMatch(follow.text,/D000000000000000604/);

  const old=[['visitor','When will the refund be completed?'],['staff','I will follow up tomorrow.']];
  const recent=Array.from({length:18},(_,i)=>[i%2 ? 'staff':'visitor','Short message '+i+'.']);
  const tail=[['visitor','Still waiting.'],['visitor','Any update?']];
  await replace(chat(b,[...old,...recent,...tail]));
  await ready(b,2);
  const next=await generate(3);
  assert.notEqual(next.session,first.session);
  assert.equal(next.text,'Still waiting.\nAny update?');
  assert.deepEqual(next.conversation.history,recent.map(([role,text])=>({role,text})));
  assert.ok(next.conversation.summary.length>0 && next.conversation.summary.length<=4);
  assert.ok(next.conversation.summary.every(({role,text})=>old.some(([r,s])=>r===role && s===text)));
  assert.doesNotMatch(JSON.stringify(next),/package|warehouse|I meant order/);
  assert.doesNotMatch(JSON.stringify(await queries()),
    /private|withdrawn|Unsent editor contents|only a draft|buyer@example|555 0143|D000000000000000604/i);
  assert.equal(await page.locator('#draft').inputValue(),draft);
  assert.equal(await page.evaluate(()=>window.sends),0);
  assert.deepEqual(blocked,[]);
});

test('已回复、空白和仅有客服消息的会话均可手动生成，重新生成使用新请求且不自动发送', {timeout:50000}, async t=>{
  const answered='910000000000000041', empty='910000000000000042';
  const rows=[
    ['visitor','Can you check the delivery time?'],
    ['staff','I will follow up with our team.'],
    ['staff','Thank you for waiting.']
  ];
  const draft='Unsent follow-up text.';
  const desk='<div class="m-kefu-chat">'+chat(answered,rows)+'</div>'+
    '<textarea id="draft">'+draft+'</textarea><button id="send">发送</button>';
  const {page,frame,calls,blocked}=await offlineExtension(t,desk);
  await page.evaluate(()=>{
    window.sends=0;
    document.getElementById('send').onclick=()=>{window.sends++;};
    document.addEventListener('keydown',event=>{if(event.key==='Enter') window.sends++;});
  });
  const queries=async()=>(await calls()).filter(call=>call.path.endsWith('/recommend'));
  const ask=frame.getByRole('button',{name:'获取推荐回复'});
  const retry=frame.getByRole('button',{name:'重新生成'});
  const exhausted=frame.getByRole('button',{name:'本轮已生成 3 次'});
  const quota=frame.locator('.cs-quota');
  async function generate(id,number,button=ask,final=false) {
    await frame.locator('.visitor-trigger').filter({hasText:'Guest'+id}).waitFor();
    await openReplies(frame);
    await button.waitFor();
    assert.equal((await queries()).length,number-1);
    await button.click();
    await frame.locator('.cs-original').filter({hasText:'only a draft. '+number}).waitFor();
    await (final ? exhausted : retry).waitFor();
    const sent=await queries();
    assert.equal(sent.length,number);
    const body=sent.at(-1).body;
    assert.match(body.message,/^[a-f0-9]{64}$/);
    assert.ok(body.text.trim());
    assert.deepEqual(body.conversation.summary,[]);
    assert.equal(body.conversation.orderHint,0);
    return body;
  }
  const first=await generate(answered,1);
  assert.match(await quota.innerText(),/本轮剩余\s*2\s*\/\s*3\s*次/);
  assert.deepEqual(first.conversation.history,rows.map(([role,text])=>({role,text})));
  for (const [,text] of rows) assert.ok(!first.text.includes(text));
  const second=await generate(answered,2,retry);
  assert.match(await quota.innerText(),/本轮剩余\s*1\s*\/\s*3\s*次/);
  assert.equal(second.session,first.session);
  assert.notEqual(second.message,first.message);
  assert.equal(second.text,first.text);
  assert.deepEqual(second.conversation,first.conversation);
  const third=await generate(answered,3,retry,true);
  assert.equal(new Set([first.message,second.message,third.message]).size,3);
  assert.ok(await exhausted.isDisabled());
  await exhausted.evaluate(button=>button.click());
  assert.equal((await queries()).length,3);

  await page.locator('.m-kefu-chat').evaluate((node,html)=>{node.innerHTML=html;},chat(empty,[]));
  const greeting=await generate(empty,4);
  assert.notEqual(greeting.session,first.session);
  assert.notEqual(greeting.text,first.text);
  assert.deepEqual(greeting.conversation.history,[]);
  const actual='Welcome, how can I help?';
  await page.locator('.m-chat-pannel-list').evaluate((node,html)=>node.insertAdjacentHTML('beforeend',html),
    bubble(empty+'-welcome','staff',actual));
  const followup=await generate(empty,5);
  assert.equal(followup.session,greeting.session);
  assert.notEqual(followup.message,greeting.message);
  assert.deepEqual(followup.conversation.history,[{role:'staff',text:actual}]);
  assert.ok(!followup.text.includes(actual));

  // 切回原会话仍然用尽本轮次数。双方的新消息各自开启一轮。
  await page.locator('.m-kefu-chat').evaluate((node,html)=>{node.innerHTML=html;},chat(answered,rows));
  await frame.locator('.visitor-trigger').filter({hasText:'Guest'+answered}).waitFor();
  await openReplies(frame);
  await exhausted.waitFor();
  assert.ok(await exhausted.isDisabled());
  await frame.locator('.cs-original').filter({hasText:'only a draft. 3'}).waitFor();
  assert.equal(await frame.locator('.cs-original').count(),1);
  assert.equal((await queries()).length,5);
  const append=html=>page.locator('.m-chat-pannel-list').evaluate((node,html)=>node.insertAdjacentHTML('beforeend',html),html);
  await append(bubble(answered+'-staff','staff','I will update you tomorrow.'));
  const staffTurn=await generate(answered,6);
  assert.equal(staffTurn.session,first.session);
  assert.deepEqual(staffTurn.conversation.history.at(-1),{role:'staff',text:'I will update you tomorrow.'});
  await quota.waitFor();
  const afterOne=await quota.innerText();
  await append(bubble(answered+'-visitor','visitor','Thanks for your help.'));
  const visitorTurn=await generate(answered,7);
  assert.equal(visitorTurn.text,'Thanks for your help.');
  assert.equal(await quota.innerText(),afterOne);
  assert.doesNotMatch(JSON.stringify(await queries()),/Unsent follow-up text|only a draft/);
  assert.equal(await page.locator('#draft').inputValue(),draft);
  assert.equal(await page.evaluate(()=>window.sends),0);
  assert.deepEqual(blocked,[]);
});

test('七鱼离线访客的右侧超时提醒不覆盖客服富文本，也不重置生成次数', {timeout:45000}, async t=>{
  const id='910000000000000044';
  const rows=[['staff','Welcome to support.'],['staff','Do you need assistance?'],['visitor','Hello there.']];
  const last='Thank you for your patience.';
  const notice=key=>`<div class="m-ct-message" data-message-id="${key}">
    <div class="msg-cnotify msg-right"><div class="msg-bubble">
      <p>Agent reminder only</p><div class="msg-left-right"></div></div></div></div>`;
  const tail=`<div class="m-ct-message" data-message-id="staff-last">
      <div class="msg-richtext msg-right z-showPortrait"><div class="msg-bubble">
        <div class="m-cnt"><p>${last}</p></div><div class="msg-left-right"></div>
        <div class="msg-action" hidden>Copy</div>
      </div></div>
    </div>`+notice('notice-1');
  const desk='<div class="m-kefu-chat">'+chat(id,rows)+'</div>';
  const {frame,page,blocked,calls}=await offlineExtension(t,desk);
  const append=html=>page.locator('.m-chat-pannel-list').evaluate((node,html)=>node.insertAdjacentHTML('beforeend',html),html);
  const queries=async()=>(await calls()).filter(c=>c.path.endsWith('/recommend'));
  await openReplies(frame);
  await frame.locator('.cs-context').filter({hasText:'1 条来信'}).waitFor();
  await append(tail);
  await frame.locator('.cs-context').filter({hasText:'主动跟进'}).waitFor();
  assert.equal((await queries()).length,0);
  await frame.getByRole('button',{name:'获取推荐回复'}).click();
  await frame.locator('.cs-original').waitFor();
  const first=(await queries())[0].body;
  assert.deepEqual(first.conversation.history,[...rows,['staff',last]].map(([role,text])=>({role,text})));
  assert.doesNotMatch(JSON.stringify(first),/Agent reminder only/);
  await append(notice('notice-2'));
  await delay(180);
  assert.match(await frame.locator('.cs-quota').innerText(),/2 \/ 3/);
  assert.ok(await frame.locator('.cs-original').isVisible());
  assert.equal((await queries()).length,1);
  // 附件仍须阻断，不能退回到更早的客服回复。
  await append('<div class="m-ct-message" data-message-id="media"><div class="msg-image msg-left">Attachment</div></div>');
  await frame.locator('.cs-context').waitFor({state:'detached'});
  await frame.getByRole('button',{name:'获取推荐回复'}).click();
  await frame.locator('.cs-status').filter({hasText:'最新消息'}).waitFor();
  assert.equal((await queries()).length,1);
  assert.deepEqual(blocked,[]);
});

test('推荐请求失败不扣减本轮次数', {timeout:40000}, async t=>{
  const desk='<div class="m-kefu-chat">'+chat('910000000000000043',[['visitor','Please help.']])+'</div>';
  const {frame,blocked,calls,failNext}=await offlineExtension(t,desk);
  const ask=frame.getByRole('button',{name:'获取推荐回复'});
  const quota=frame.locator('.cs-quota');
  await openReplies(frame);
  await ask.waitFor();
  await quota.waitFor();
  const before=await quota.innerText();
  await failNext();
  await ask.click();
  await frame.getByText(/服务正在处理其他请求/).waitFor();
  assert.equal(await quota.innerText(),before);
  assert.ok(await ask.isEnabled());
  // 同一次事件循环中快速点击，第二、三下不应产生请求。
  assert.equal(await ask.evaluate(button=>{
    button.click();
    button.click();
    button.click();
    return button.disabled;
  }),true);
  const original=frame.locator('.cs-original').filter({hasText:'only a draft. 2'});
  await original.waitFor();
  const retry=frame.getByRole('button',{name:'重新生成'});
  await retry.waitFor();
  const remaining=await quota.innerText();
  assert.notEqual(remaining,before);
  await failNext();
  await retry.click();
  await frame.getByText(/服务正在处理其他请求/).waitFor();
  assert.ok(await original.isVisible());
  assert.equal(await quota.innerText(),remaining);
  assert.ok(await retry.isEnabled());
  const attempts=(await calls()).filter(c=>c.path.endsWith('/recommend'));
  assert.equal(attempts.length,3);
  assert.equal(attempts[0].body.message,attempts[1].body.message);
  assert.notEqual(attempts[1].body.message,attempts[2].body.message);
  assert.deepEqual(blocked,[]);
});

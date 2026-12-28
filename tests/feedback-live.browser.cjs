'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

test('反馈只在主动请求时读取已授权、可核验的当前双向文字', {timeout:45000}, async t=>{
  const browser = await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());
  const context=await browser.newContext({offline:true,serviceWorkers:'block'});
  const page=await context.newPage(), errors=[];
  const url='https://demo.servehub.aiconn.com/chat/';
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',route=>{
    if (route.request().url()===url && route.request().isNavigationRequest())
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main class="m-kefu-chat"></main>'});
    errors.push('意外网络请求');
    return route.abort();
  });
  await page.goto(url);
  for (const file of ['core.js','live.js'])
    await page.addScriptTag({path:path.resolve(__dirname,'../extension',file)});
  await page.evaluate(()=>{
    const root=document.querySelector('main');
    root.innerHTML='<aside class="m-chat-session"><div class="m-session-card z-crt" data-id="101" data-visitor-id="v1">姓名</div></aside>'+
      '<div class="m-chat-pannel"><div class="m-chat-pannel-list"></div><textarea>未发送的输入框内容</textarea></div>';
    const card=root.querySelector('.m-session-card'), list=root.querySelector('.m-chat-pannel-list');
    const fake=window.fake={root,card,list,lookups:0};
    window.FSOrderData={
      subscribe:()=>()=>{},
      forLiveSession:()=>{fake.lookups++;return {source:'datacenter',orders:[]};}
    };
    fake.append=(side,text,key='',flag='',rich=false)=>{
      const host=document.createElement('div');
      host.className='m-ct-message '+flag;
      if (key) host.dataset.messageId=key;
      const content=rich ? '<div class="m-cnt">'+text+'</div>' :
        '<p><span class="msg-text-content">'+text+'</span></p><span class="msg-action">操作菜单</span>';
      host.innerHTML='<div class="msg-'+side+(rich ? ' msg-richtext' : ' msg-text')+'"><div class="msg-bubble">'+
        content+'</div></div><div class="msg-footer">消息时间</div>';
      list.append(host);
      return host;
    };
    fake.start=(opts={})=>{
      fake.desk?.close();
      fake.notices=[];
      fake.desk=FSLive.connect({url:location.href,readOnly:true,authorized:true,...opts},msg=>fake.notices.push(msg));
      fake.version=fake.notices.at(-1).version;
    };
    fake.read=(version=fake.version)=>fake.desk.dispatch({type:'feedbackHistory',version});
    fake.append('left','相同文字','m1');
    fake.append('right','旧副本','m2');
    const reply=fake.append('right','<p>客服<strong>答复</strong></p>','m2','',true);
    const text=reply.querySelector('.m-cnt');
    fake.reads=0;
    Object.defineProperty(text,'innerText',{get(){fake.reads++; return this.textContent;}});
    fake.append('left','相同文字','m3');
    fake.append('right','没有编号');
    fake.append('right','私密','p1','z-private');
    fake.append('left','撤回前的内容','p2');
    fake.append('left','撤回','p2','z-withdraw');
    fake.append('right','<span class="msg-quote">引用</span>');
    fake.append('right','<span style="opacity:0">隐藏内容</span>','','',true);
    fake.append('right','<span class="z-private">私密内容</span>','','',true);
    fake.append('right','<button>附件</button>');
    fake.append('right','<textarea>编辑内容</textarea>');
    fake.append('right','冲突').firstElementChild.classList.add('msg-left');
    fake.append('right','不可见').hidden=true;
    fake.append('left','较新的访客文字','v');
    fake.append('right','已经回复','s');
    fake.start();
  });
  const read=()=>page.evaluate(()=>fake.read());
  const denied=value=>assert.deepEqual(Object.keys(value),['error']);
  assert.deepEqual(await page.evaluate(()=>[fake.reads,fake.notices.at(-1).data.answered]),[0,true]);
  const expected={ok:true,clipped:false,messages:[
    {role:'visitor',text:'相同文字'},{role:'staff',text:'客服答复'},
    {role:'visitor',text:'相同文字'},{role:'staff',text:'没有编号'},
    {role:'visitor',text:'较新的访客文字'},{role:'staff',text:'已经回复'}
  ]};
  assert.deepEqual(await read(),expected);
  assert.deepEqual(await read(),expected);
  assert.deepEqual(await page.evaluate(()=>[fake.reads,fake.notices.length,fake.lookups]),[2,1,1]);

  // 这些变化还没过观察器的防抖时间，不能只靠版本号判断。
  const rejected=await page.evaluate(()=>{
    const {list,card,read,root}=fake;
    const results=[read(fake.version+1)];
    const second=card.cloneNode(true);
    card.after(second);
    results.push(read());
    second.remove();
    list.dataset.sessionId='102';
    results.push(read());
    delete list.dataset.sessionId;
    list.lastElementChild.dataset.visitorId='v2';
    results.push(read());
    delete list.lastElementChild.dataset.visitorId;
    card.dataset.visitorId='v2';
    results.push(read());
    card.dataset.visitorId='v1';
    const overlay=document.createElement('div');
    overlay.className='m-chat-mask';
    root.append(overlay);
    results.push(read());
    overlay.remove();
    card.dataset.id='102';
    results.push(read());
    fake.start({authorized:false});
    results.push(read());
    fake.start({offline:true});
    results.push(read());
    fake.desk.close();
    results.push(read());
    return results;
  });
  rejected.forEach(denied);

  // 切换时先插入新来信，再卸载旧会话。旧会话仍可见时禁止附带。
  await page.evaluate(()=>{
    fake.card.dataset.id='101';
    fake.start();
    fake.card.dataset.id='103';
    fake.append('left','新的访客','new');
  });
  await page.waitForFunction(()=>fake.notices.at(-1).version>fake.version);
  denied(await page.evaluate(()=>fake.read(fake.notices.at(-1).version)));
  await page.evaluate(()=>{
    fake.version=fake.notices.at(-1).version;
    fake.list.replaceChildren(fake.list.lastElementChild);
  });
  await page.waitForFunction(()=>fake.notices.at(-1).version>fake.version);
  assert.deepEqual(await page.evaluate(()=>fake.read(fake.notices.at(-1).version)),
    {ok:true,clipped:false,messages:[{role:'visitor',text:'新的访客'}]});

  const bounded=await page.evaluate(()=>{
    fake.list.replaceChildren();
    for (let i=0;i<300;i++) fake.append('left','消息'+i,'id'+i);
    fake.append('right','a'.repeat(1999)+'🙂结尾','long');
    fake.start();
    return fake.read();
  });
  assert.equal(bounded.clipped,true);
  assert.equal(bounded.messages.length,300);
  assert.equal(bounded.messages[0].text,'消息1');
  assert.equal(bounded.messages.at(-1).text,'a'.repeat(1999));
  assert.deepEqual(errors,[]);
});

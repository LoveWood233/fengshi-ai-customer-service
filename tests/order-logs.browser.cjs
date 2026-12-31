'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

const tenant='demo.servehub.aiconn.com';
const orderNo='D123456789012345678', second='D123456789012345679';
const body='确认发货\n<img src="https://example.invalid/a" onerror="window.injected=true">'+ 'A'.repeat(260);
const logs=[
  {id:'31',at:'2026-12-25 18:30:35',label:'发货完成',status:34,adminId:'9876',content:body},
  {id:'30',at:'2026-12-25 18:30:34',label:'其他操作',status:0,adminId:'0',content:'自动核对成功'}
];

async function panel(t,browser,config={}) {
  const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:320,height:620}});
  const errors=[], url='https://assistant.invalid/';
  const page=await context.newPage();
  page.setDefaultTimeout(3500);
  page.on('pageerror',error=>errors.push(error.message));
  t.after(async()=>{
    try {
      assert.deepEqual(errors,[]);
      assert.deepEqual(await page.evaluate(()=>fake.unexpected),[]);
    } finally { await context.close(); }
  });
  await context.route('**/*',route=>{
    if (route.request().isNavigationRequest() && route.request().url()===url)
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="fs-panel"></div>'});
    errors.push('意外网络请求');
    return route.abort();
  });
  await page.goto(url);
  const asset=file=>path.resolve(__dirname,'../extension',file);
  await page.addStyleTag({path:asset('panel.css')});
  for (const file of ['core.js','cs.js','orders.js','readonly.js'])
    await page.addScriptTag({path:asset(file)});
  await page.evaluate(({tenant,orderNo,second,config})=>{
    const state=window.fake={requests:[],cancels:[],unexpected:[],version:0};
    window.chrome ||= {};
    Object.defineProperty(chrome,'runtime',{configurable:true,value:{
      getManifest:()=>({background:{service_worker:'site-worker.js'}}),
      async sendMessage(msg) {
        if (msg.type==='mmoexpCancel') {
          state.cancels.push(msg.requestId);
          return {ok:true};
        }
        if (msg.type!=='mmoexp' || msg.action!=='order-logs') {
          state.unexpected.push(msg.action || msg.type);
          return {error:'意外操作'};
        }
        state.requests.push(structuredClone(msg));
        return new Promise(resolve=>{state.reply=resolve;});
      }
    }});
    FSReadonly.mount(document.querySelector('#fs-panel'),{authorized:true,tabId:7,...config},receive=>{
      state.fold=()=>receive({type:'dockFolded'});
      const base={product:'演示商品',status:34,label:'发货完成',tone:'done'};
      state.next=(flags={})=>{
        state.session=crypto.randomUUID();
        state.view={source:'datacenter',verified:true,total:2,orders:[
          {...base,orderNo,events:[{label:base.label,at:'2026-12-25 18:30:35'}],otherLogs:1},
          {...base,orderNo:second,listOnly:true}
        ],...flags};
        receive({type:'snapshot',version:++state.version,data:{status:'ready',text:'DEMO-MESSAGE',orderView:state.view}});
      };
      return {close(){},async dispatch(cmd) {
        if (cmd.type==='check') return {ok:cmd.version===state.version};
        if (cmd.type==='orderLogContext' && cmd.version===state.version &&
            state.view.orders.some(order=>order.orderNo===cmd.orderNo))
          return {ok:!state.denied,session:state.session,tenant,orderNo:cmd.orderNo};
        state.unexpected.push(cmd.type);
        return {ok:false};
      }};
    },()=>{});
    state.next();
  },{tenant,orderNo,second,config});
  const open=()=>page.locator('nav [data-index="4"]').click();
  const cards=page.locator('.order-card'), toggle=page.locator('.order-card[open] .order-logs-toggle');
  async function request(count) {
    await toggle.click();
    await page.waitForFunction(n=>fake.requests.length===n,count);
    return page.evaluate(()=>fake.requests.at(-1));
  }
  const reply=result=>page.evaluate(value=>fake.reply(value),result);
  await open();
  return {page,open,cards,toggle,request,reply};
}

test('已核验订单的完整操作日志只在员工点击后读取',{timeout:45000},async t=>{
  const browser=await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());

  await t.test('从工作台核对订单到详情弹窗，重用首次查单的会话，拒绝访客切换中的请求',async t=>{
    const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:360,height:660}});
    t.after(()=>context.close());
    const page=await context.newPage(), url='https://'+tenant+'/chat/', errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4000);
    await context.route('**/*',route=>route.request().url()===url && route.request().isNavigationRequest()
      ? route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8">
          <div class="m-kefu-chat">
            <aside class="m-chat-session"><div class="m-session-card z-crt" data-id="101"
              data-visitor-id="v1" data-visitor-email="visitor@example.org">演示访客</div></aside>
            <div class="m-chat-pannel"><div class="m-chat-pannel-list">
              <div class="m-ct-message" data-message-id="one"><div class="msg-text msg-left">
                <div class="msg-bubble"><p><span class="msg-text-content">Where is my order?</span></p></div>
              </div></div>
            </div></div>
          </div><div id="fs-panel"></div>`}) : route.abort());
    await page.goto(url);
    const asset=file=>path.resolve(__dirname,'../extension',file);
    await page.addStyleTag({path:asset('panel.css')});
    for (const file of ['core','order-rules','order-data','live','datacenter','cs','orders','readonly'])
      await page.addScriptTag({path:asset(file+'.js')});
    await page.evaluate(({orderNo,logs,tenant})=>{
      const env=window.integration={calls:[]};
      const tab={url:location.href,id:7,active:true};
      const runtime={id:'test',getURL:file=>'chrome-extension://test/'+file,
        getManifest:()=>({background:{service_worker:'site-worker.js'}}),
        onMessage:{addListener:fn=>{env.onMessage=fn;}},onConnect:{addListener:fn=>{env.onConnect=fn;}},
        sendMessage:msg=>new Promise(done=>env.onMessage(msg,{id:'test',url:runtime.getURL('embedded.html'),
          origin:'chrome-extension://test',tab,documentId:'panel'},done)),
        connect({name}) {
          let send,receive;
          env.onConnect({name,sender:{id:'test',url:location.href,origin:location.origin,frameId:0,tab,documentId:'desk'},
            onMessage:{addListener:fn=>{send=fn;},removeListener(){}},onDisconnect:{addListener(){}},
            postMessage:msg=>receive(msg)});
          return {onMessage:{addListener:fn=>{receive=fn;}},onDisconnect:{addListener(){}},
            postMessage:msg=>send(msg),disconnect(){}};
        }};
      window.chrome ||= {};
      Object.assign(chrome,{runtime,tabs:{get:async()=>tab}});
      window.fetch=async (url,options)=>{
        const body=JSON.parse(options.body);
        env.calls.push({route:new URL(url).pathname,body});
        if (url.endsWith('/orders')) return Response.json({source:'datacenter',view:{
          member:{email:body.email},total:1,orders:[{orderNo,product:'示例',label:'已支付',tone:'active',status:11}]
        }});
        if (url.endsWith('/order-logs')) return Response.json({orderNo,logs});
        throw Error('意外请求');
      };
      FSDataCenter.register({tenant,serviceOrigin:'https://assistant.invalid',access:'dummy'});
      const config={url:location.href,authorized:true,readOnly:true};
      FSReadonly.mount(document.querySelector('#fs-panel'),config,notify=>{
        const desk=FSLive.connect(config,msg=>{env.version=msg.version;notify(msg);});
        env.check=number=>desk.dispatch({type:'orderLogContext',version:env.version,orderNo:number});
        return desk;
      },()=>{});
    },{orderNo,logs,tenant});
    await page.locator('nav [data-index="4"]').click();
    await page.locator('.order-detail-button').click();
    const modal=page.getByRole('dialog',{name:'订单详情'});
    await modal.locator('.order-log-content').first().waitFor();
    assert.deepEqual(await modal.locator('.order-log-content').allTextContents(),logs.map(e=>e.content));
    await modal.getByRole('button',{name:'关闭订单详情'}).click();
    assert.equal(await page.locator('.order-log-content').count(),0);
    const [verified,unknown,changed]=await page.evaluate(({orderNo,second})=>{
      const valid=integration.check(orderNo), other=integration.check(second);
      document.querySelector('.m-session-card').dataset.visitorId='v2';
      return [valid,other,integration.check(orderNo)];
    },{orderNo,second});
    assert.equal(verified.ok,true);
    assert.ok(unknown.error && changed.error);
    const calls=await page.evaluate(()=>integration.calls);
    assert.equal(calls.length,2);
    assert.equal(calls[0].route,'/cs/assistant/v1/orders');
    assert.deepEqual(calls[1],{route:'/cs/assistant/v1/order-logs',body:{orderNo,session:calls[0].body.session}});
    assert.deepEqual(errors,[]);
  });

  await t.test('只发送会话与单号，长正文按纯文本换行，切换工具后移除日志',async t=>{
    const {page,toggle,request,reply}=await panel(t,browser);
    assert.equal(await toggle.innerText(),'查看完整日志');
    assert.deepEqual(await page.evaluate(()=>fake.requests),[]);
    const {requestId,...sent}=await request(1);
    assert.match(requestId,/^[a-f0-9-]{36}$/);
    assert.deepEqual(sent,{type:'mmoexp',action:'order-logs',tenant,offline:false,tabId:7,orderNo,
      session:await page.evaluate(()=>fake.session)});
    await reply({orderNo,logs});
    const rows=page.locator('.order-logs > li');
    await rows.nth(1).waitFor();
    assert.equal(await rows.count(),2);
    assert.deepEqual(await rows.locator('.order-log-content').allTextContents(),[body,'自动核对成功']);
    const first=await rows.first().innerText();
    assert.match(first,/发货完成/);
    assert.match(first,/18:30:35/);
    assert.match(first,/操作人 ID\s*9876/);
    assert.match(await rows.nth(1).innerText(),/其他操作/);
    assert.equal(await rows.locator('img,script,a').count(),0);
    assert.equal(await page.evaluate(()=>!!window.injected),false);
    assert.equal(await page.evaluate(()=>JSON.stringify(fake.view).includes('确认发货')),false);
    assert.deepEqual(await page.locator('main,.order-card[open],.order-logs,.order-logs *').evaluateAll(nodes=>
      nodes.filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className)),[]);
    await page.locator('nav [data-index="0"]').click();
    assert.doesNotMatch(await page.locator('body').textContent(),/确认发货|自动核对成功/);
  });

  await t.test('摘要订单可独立查日志，失败后支持重试和空结果',async t=>{
    const {page,cards,toggle,request,reply}=await panel(t,browser);
    await cards.nth(1).locator('summary').click();
    assert.equal((await request(1)).orderNo,second);
    await reply({error:'日志暂时不可用，请重试。'});
    await toggle.filter({hasText:'重新加载日志'}).waitFor();
    assert.equal((await request(2)).orderNo,second);
    await reply({orderNo:second,logs:[]});
    await page.getByText('暂无操作日志').waitFor();
    assert.equal(await page.locator('.order-log-content').count(),0);
  });

  await t.test('切换订单、切换会话后不展示迟到的响应',async t=>{
    const {page,cards,open,request,reply}=await panel(t,browser);
    const first=await request(1);
    await cards.nth(1).locator('summary').click();
    await page.waitForFunction(()=>fake.cancels.length===1);
    await reply({orderNo,logs});
    await cards.first().locator('summary').click();
    assert.equal(await page.locator('.order-log-content').count(),0);
    const next=await request(2);
    await page.evaluate(()=>fake.next());
    await reply({orderNo,logs});
    await open();
    assert.equal(await page.locator('.order-log-content').count(),0);
    assert.equal(await page.evaluate(()=>fake.requests.length),2);
    assert.deepEqual(await page.evaluate(()=>fake.cancels),[first.requestId,next.requestId]);
  });

  await t.test('请求前后均核对当前会话，拒绝错单，收起悬浮面板清除正文',async t=>{
    const {page,toggle,request,reply}=await panel(t,browser);
    const retry=toggle.filter({hasText:'重新加载日志'});
    await page.evaluate(()=>{fake.denied=true;});
    await toggle.click();
    await retry.waitFor();
    assert.deepEqual(await page.evaluate(()=>fake.requests),[]);
    await page.evaluate(()=>{fake.denied=false;});
    await request(1);
    await page.evaluate(()=>{fake.session=crypto.randomUUID();});
    await reply({orderNo,logs});
    await retry.waitFor();
    assert.equal(await page.locator('.order-log-content').count(),0);
    await request(2);
    await reply({orderNo:second,logs});
    await retry.waitFor();
    assert.equal(await page.locator('.order-log-content').count(),0);
    await request(3);
    await reply({orderNo,logs});
    await page.locator('.order-log-content').first().waitFor();
    await page.evaluate(()=>fake.fold());
    assert.equal(await page.locator('.order-log-content').count(),0);
  });

  await t.test('未授权、未核验或客户信息冲突时无查看入口',async t=>{
    const {page,open}=await panel(t,browser);
    for (const flags of [{verified:false},{conflict:true}]) {
      await page.evaluate(value=>fake.next(value),flags);
      await open();
      assert.equal(await page.locator('.order-logs-toggle').count(),0);
    }
    const denied=await panel(t,browser,{authorized:false});
    assert.equal(await denied.page.locator('.order-logs-toggle').count(),0);
  });
});

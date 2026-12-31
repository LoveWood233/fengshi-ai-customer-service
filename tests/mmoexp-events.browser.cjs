'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

test('推荐实际展示和成功操作才计数，原文与译文共用推荐编号', {timeout:45000}, async t=>{
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());
  const context = await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:360,height:900}});
  const page = await context.newPage(), failures = [];
  page.setDefaultTimeout(4000);
  page.on('pageerror',error=>failures.push(error.message));
  const url = 'https://assistant.invalid/';
  await context.route('**/*',route=>{
    if (route.request().url()===url && route.request().isNavigationRequest())
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="fs-panel"></div>'});
    failures.push('意外网络请求');
    return route.abort();
  });
  await page.goto(url);
  const asset = file=>path.resolve(__dirname,'../extension',file);
  await page.addStyleTag({path:asset('panel.css')});
  for (const file of ['core.js','order-rules.js','conversation.js','datacenter.js','cs.js','readonly.js'])
    await page.addScriptTag({path:asset(file)});

  const id='abc12345'.repeat(4), original='我会帮您核实进度。', english='I will check the progress for you.';
  const edited='I will follow up once I have an update.';
  await page.evaluate(({id,original,english,edited})=>{
    // 仅模拟浏览器、坐席工作台及服务边界，保留面板与扩展后台之间的真实消息处理。
    const tenant='demo.servehub.aiconn.com', tab={id:1,active:true,url:'https://'+tenant+'/chat/'};
    const state=window.fake={events:[],calls:[],errors:[],fills:[],copies:[],version:0};
    const sender={id:'demo',documentId:'frame-test',url:'chrome-extension://demo/embedded.html',tab};
    let listener;
    window.chrome ||= {};
    Object.defineProperties(window.chrome,{
      runtime:{configurable:true,value:{
        id:sender.id, getURL:file=>'chrome-extension://demo/'+file,
        getManifest:()=>({background:{service_worker:'site-worker.js'}}),
        onConnect:{addListener(){}}, onMessage:{addListener:fn=>{listener=fn;}},
        sendMessage:msg=>new Promise(resolve=>listener(msg,sender,resolve))
      }},
      tabs:{configurable:true,value:{get:async()=>tab}},
      storage:{configurable:true,value:{local:{get:async()=>({}),set:async()=>{}}}}
    });
    Object.defineProperty(navigator,'clipboard',{value:{async writeText(text) {
      if (!state.canCopy) throw Error('模拟剪贴板拒绝写入');
      state.copies.push(text);
    }}});
    window.fetch=async (url,init)=>{
      const action=new URL(url).pathname.split('/').pop(), body=JSON.parse(init.body);
      state.calls.push(action);
      if (action==='status') return Response.json({features:['recommend','conversation']});
      if (action==='recommend') {
        state.station=body.station;
        await new Promise(resolve=>{state.releaseReply=resolve;});
        return Response.json({reply:original,count:0,recommendation_id:id});
      }
      if (action==='translate') return Response.json({text:body.text===original ? english : edited});
      if (action==='event') state.events.push(body);
      else state.errors.push(action);
      return Response.json({ok:true});
    };
    FSDataCenter.register({serviceOrigin:'https://support.example.invalid',tenant,access:'dummy-site-access'});
    FSReadonly.mount(document.querySelector('#fs-panel'),{authorized:true,tabId:tab.id},receive=>{
      state.next=()=>{
        state.ref={ok:true,session:crypto.randomUUID(),tenant,context:'unlinked',
          text:'Could you check my order?',messageId:crypto.randomUUID()};
        state.ref.prepared={text:state.ref.text,conversation:{history:[],summary:[],orderHint:0}};
        receive({type:'snapshot',version:++state.version,
          data:{status:'ready',canFill:true,text:state.ref.text,visitor:{language:'en'}}});
      };
      return {async dispatch(cmd) {
        if (cmd.type==='mmoContext') return {...state.ref};
        if (cmd.type==='check') return {ok:cmd.version===state.version};
        if (cmd.type==='fillReply') {
          state.fills.push(cmd.text);
          return new Promise(resolve=>{state.finishFill=ok=>resolve({ok});});
        }
        state.errors.push(cmd.type);
        return {ok:false};
      },close(){}};
    },()=>{});
    state.next();
  },{id,original,english,edited});
  const button=(node,name)=>node.getByRole('button',{name,exact:true});
  const panel=page.locator('#fs-panel'), card=panel.locator('.cs-result');
  const source=card.locator(':scope > .line'), translated=card.locator('.cs-translation');
  const draft=panel.getByRole('textbox',{name:'回复草稿'});
  const actions=()=>page.evaluate(()=>fake.events.map(e=>e.action));
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const ask=async()=>{
    await button(panel,'推荐回复').click();
    await button(panel,'获取推荐回复').click();
    await page.waitForFunction(()=>typeof fake.releaseReply==='function');
  };
  const release=()=>page.evaluate(()=>{fake.releaseReply();delete fake.releaseReply;});

  // 返回时坐席正在编辑另一份草稿。隐藏结果和受阻的覆盖操作均不能算作采纳。
  await ask();
  await button(panel,'草稿翻译').click();
  await draft.fill('保留原草稿');
  await release();
  await card.locator('.cs-translated').waitFor({state:'attached'});
  await frame();
  assert.deepEqual(await actions(),[]);
  await button(panel,'推荐回复').click();
  await page.waitForFunction(()=>fake.events.length===1);
  await button(translated,'用作草稿').click();
  assert.equal(await draft.inputValue(),'保留原草稿');
  await draft.fill('');
  await button(panel,'推荐回复').click();
  await frame();
  assert.deepEqual(await actions(),['shown']);

  await button(source,'复制回复').click();
  await panel.locator('.feedback').getByText('已选中回复',{exact:false}).waitFor();
  await button(source,'填入输入框').click();
  await page.evaluate(()=>fake.finishFill(false));
  await page.waitForFunction(()=>!document.querySelector('.cs-result .insert-reply').disabled);
  assert.deepEqual(await actions(),['shown']);

  await page.evaluate(()=>{fake.canCopy=true;});
  await button(translated,'复制回复').click();
  await button(source,'用作草稿').click();
  assert.equal(await draft.inputValue(),original);
  await button(panel,'推荐回复').click();
  const insert=button(translated,'填入输入框');
  await insert.click();
  assert.equal(await insert.isDisabled(),true);
  await insert.evaluate(b=>b.click());
  await page.evaluate(()=>fake.finishFill(true));
  await page.waitForFunction(()=>fake.events.length===4);
  assert.deepEqual(await actions(),['shown','copy','draft','insert']);
  assert.deepEqual(await page.evaluate(()=>fake.copies),[english]);
  assert.deepEqual(await page.evaluate(()=>fake.fills),[original,english]);

  // 手动改写会解除原建议的归属，译文操作只作普通草稿统计。
  await button(panel,'草稿翻译').click();
  await draft.fill('有新进展后我会跟进。');
  await button(panel,'使用 MMOEXP 翻译').click();
  const output = panel.locator('.draft .output');
  await output.getByText(edited,{exact:true}).waitFor();
  await button(output,'复制回复').click();
  await button(output,'填入输入框').click();
  await page.evaluate(()=>fake.finishFill(true));
  await page.waitForFunction(()=>fake.events.length===7);
  const expected=['shown','copy','draft','insert','draft_translate','draft_copy','draft_insert'];
  assert.deepEqual(await actions(),expected);
  assert.deepEqual(await page.evaluate(()=>fake.fills),[original,english,edited]);

  // 旧会话的填入回执和另一条消息的迟到推荐都不得归到新会话。
  await button(panel,'推荐回复').click();
  await insert.click();
  await page.evaluate(()=>{fake.next();fake.finishFill(true);});
  await ask();
  await page.evaluate(()=>{fake.ref.messageId=crypto.randomUUID();});
  await release();
  await panel.locator('.cs-status').getByText('已丢弃旧建议',{exact:false}).waitFor();
  await frame();
  assert.deepEqual(await actions(),expected);
  const {station,events,errors,calls}=await page.evaluate(()=>({
    station:fake.station,events:fake.events,errors:fake.errors,calls:fake.calls
  }));
  assert.deepEqual(calls.filter(a=>a!=='event'),['status','recommend','translate','translate','recommend']);
  assert.deepEqual([...failures,...errors],[]);
  assert.match(station,/^[0-9a-f-]{36}$/);
  assert.equal(new Set(events.map(e=>e.event_id)).size,events.length);
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(),['action','event_id','recommendation_id','station']);
    assert.equal(event.station,station);
    assert.equal(event.recommendation_id,event.action.startsWith('draft_') ? '' : id);
    assert.match(event.event_id,/^[0-9a-f-]{36}$/);
  }
});

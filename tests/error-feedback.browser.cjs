'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const privateText = /DEMO-INCOMING|DEMO-HISTORY|DEMO-GATEWAY|tester@example\.invalid|D123456789012345678/;
const button = (node,name)=>node.getByRole('button',{name,exact:true});

async function fixture(t,browser,config={}) {
  const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:320,height:568}});
  const page=await context.newPage(), failures=[];
  const url='https://assistant.invalid/';
  page.setDefaultTimeout(3500);
  page.on('pageerror',error=>failures.push(error.message));
  t.after(async()=>{
    try {
      assert.deepEqual(failures,[]);
      assert.deepEqual(await page.evaluate(()=>fake.unexpected),[]);
    } finally {
      await context.close();
    }
  });
  await context.route('**/*',route=>{
    if (route.request().url()===url && route.request().isNavigationRequest())
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="fs-panel"></div>'});
    failures.push('意外网络请求');
    return route.abort();
  });
  await page.goto(url);
  const asset=name=>path.resolve(__dirname,'../extension',name);
  await page.addStyleTag({path:asset('panel.css')});
  for (const file of ['core.js','cs.js','orders.js','feedback.js','readonly.js'])
    await page.addScriptTag({path:asset(file)});
  await page.evaluate(config=>{
    const state=window.fake={version:0,requests:[],reports:[],cancels:[],unexpected:[],opens:0,contexts:0};
    const failure='服务正在处理其他请求，请稍后再试。';
    // 记录短暂打开又关闭的弹窗，确保旧快照或重复推送一次也不会打扰坐席。
    new MutationObserver(changes=>{
      for (const change of changes) {
        if (change.oldValue===null && change.target.matches('dialog.issue-dialog')) state.opens++;
      }
    }).observe(document.body,{subtree:true,attributeFilter:['open'],attributeOldValue:true});
    window.chrome ||= {};
    Object.defineProperty(window.chrome,'runtime',{configurable:true,value:{
      getManifest:()=>({background:{service_worker:'site-worker.js'}}),
      async sendMessage(msg) {
        if (msg.type==='mmoexpCancel') {
          state.cancels.push(msg.requestId);
          return {ok:true};
        }
        if (msg.type==='mmoexp' && msg.action==='recommend') {
          state.requests.push(structuredClone(msg));
          if (state.hold) await new Promise(resolve=>{state.release=resolve;});
          return {error:failure,issue:{action:'recommend',code:'busy',status:429,request_id:msg.requestId}};
        }
        if (msg.type==='mmoexp' && msg.action==='feedback') {
          state.reports.push(structuredClone(msg));
          return new Promise(resolve=>{state.finish=resolve;});
        }
        state.unexpected.push(msg.action || msg.type);
        return {ok:false};
      }
    }});
    FSReadonly.mount(document.querySelector('#fs-panel'),{authorized:true,tabId:7,...config},receive=>{
      state.orderError=()=>({
        source:'datacenter',orders:[],total:0,note:failure,
        issue:{action:'orders',code:'busy',status:429,request_id:crypto.randomUUID()}
      });
      state.update=(view,version=state.version)=>receive({type:'orderUpdate',version,view:structuredClone(view)});
      state.next=(view,sameSession=false)=>{
        const text='DEMO-INCOMING tester@example.invalid D123456789012345678';
        if (!sameSession) state.ref={
          ok:true,tenant:'demo.servehub.aiconn.com',session:crypto.randomUUID(),messageId:'demo-1',
          text,used:0,context:'unlinked',prepared:{text:'已遮蔽的演示来信',conversation:{
            history:[{role:'visitor',text:'DEMO-HISTORY'}],summary:[],orderHint:-1
          }}
        };
        receive({type:'snapshot',version:++state.version,data:{
          status:'ready',canFill:true,sameSession,text,
          orderView:structuredClone(view || {source:'datacenter',orders:[],total:0,pending:true})
        }});
      };
      return {close(){},async dispatch(cmd) {
        if (cmd.type==='check') return {ok:cmd.version===state.version};
        if (cmd.type==='mmoContext') {
          state.contexts++;
          return cmd.version===state.version ? structuredClone(state.ref) : {ok:false};
        }
        // 特别禁止 feedbackHistory。错误上报无需访问会话记录。
        state.unexpected.push(cmd.type);
        return {ok:false};
      }};
    },()=>{});
    state.next();
  },config);
  const dialog=page.locator('dialog.issue-dialog'), report=button(dialog,'反馈问题');
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const reports=()=>page.evaluate(()=>fake.reports);
  const opens=async()=>{
    await settle();
    return page.evaluate(()=>fake.opens);
  };
  const done=async()=>{
    await dialog.waitFor({state:'hidden'});
    await page.locator('.feedback').filter({hasText:/已提交/}).waitFor();
  };
  const ask=button(page,'获取推荐回复');
  return {page,dialog,report,ask,reports,opens,done};
}

function checkReport(msg,title,status=429,code=/\bbusy\b/) {
  assert.deepEqual(Object.keys(msg).sort(),['action','feedback_id','offline','requestId','tabId','text','type']);
  assert.equal(msg.type,'mmoexp');
  assert.equal(msg.action,'feedback');
  assert.equal(msg.offline,false);
  assert.equal(msg.tabId,7);
  assert.match(msg.feedback_id,uuid);
  assert.match(msg.requestId,uuid);
  assert.ok(Array.from(msg.text).length<=200);
  assert.ok(msg.text.includes(title));
  assert.ok(msg.text.includes('HTTP '+status));
  assert.match(msg.text,code);
  assert.doesNotMatch(msg.text,privateText);
}

test('请求失败时由坐席决定是否反馈，隔离不同会话与重复错误',{timeout:60000},async t=>{
  const browser=await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());

  await t.test('推荐错误显示原因和 HTTP 状态，手动反馈防重，失败重试复用同一编号',async t=>{
    const {page,dialog,report,ask,reports,opens,done}=await fixture(t,browser);
    await button(page,'推荐回复').click();
    await ask.click();
    await dialog.waitFor();
    const description=await dialog.innerText();
    assert.match(description,/获取推荐回复失败/);
    assert.match(description,/服务繁忙，请稍后重试。/);
    assert.match(description,/HTTP 429/);
    assert.match(description,/\bbusy\b/);
    assert.doesNotMatch(description,privateText);
    assert.equal(await dialog.locator('textarea,input[type=checkbox]').count(),0);
    assert.equal(await opens(),1);
    assert.deepEqual(await reports(),[]);
    const before=await page.evaluate(()=>fake.contexts);
    const submit=await report.elementHandle();
    await report.click();
    assert.equal(await submit.isDisabled(),true);
    await submit.evaluate(b=>{b.click();b.click();});
    const initial=await reports();
    assert.equal(initial.length,1);
    checkReport(initial[0],'获取推荐回复失败');
    assert.equal(initial[0].feedback_id,await page.evaluate(()=>fake.requests[0].requestId));
    await page.evaluate(()=>fake.finish({error:'DEMO-GATEWAY',issue:{
      action:'feedback',code:'busy',status:503,request_id:crypto.randomUUID()
    }}));
    await dialog.getByText(/反馈未提交/).waitFor();
    assert.doesNotMatch(await dialog.innerText(),privateText);
    assert.equal(await opens(),1);
    assert.equal((await reports()).length,1);
    await report.click();
    const attempts=await reports();
    assert.equal(attempts.length,2);
    checkReport(attempts[1],'获取推荐回复失败');
    assert.equal(attempts[1].feedback_id,attempts[0].feedback_id);
    assert.equal(attempts[1].text,attempts[0].text);
    await page.evaluate(()=>fake.finish({ok:true}));
    await done();
    assert.equal(await opens(),1);
    assert.equal(await page.evaluate(()=>fake.contexts),before);
  });

  await t.test('重复查单快照和增量更新只弹一次，关闭不提交，新请求可独立反馈',async t=>{
    const {page,dialog,report,reports,opens,done}=await fixture(t,browser);
    await page.evaluate(()=>{
      fake.old=fake.orderError();
      fake.next(fake.old,true);
      fake.update(fake.old);
    });
    await dialog.waitFor();
    assert.match(await dialog.innerText(),/查询订单失败/);
    assert.match(await dialog.innerText(),/查单服务繁忙/);
    await button(dialog,'关闭').click();
    await dialog.waitFor({state:'detached'});
    await page.evaluate(()=>{
      fake.next(fake.old,true);
      fake.update(fake.old);
    });
    assert.equal(await opens(),1);
    assert.deepEqual(await reports(),[]);
    const id=await page.evaluate(()=>{
      const next=fake.orderError();
      next.issue.message='<img src=x> DEMO-GATEWAY';
      fake.update(next);
      return next.issue.request_id;
    });
    await dialog.waitFor();
    assert.equal(await opens(),2);
    assert.doesNotMatch(await dialog.innerText(),privateText);
    assert.equal(await dialog.locator('img').count(),0);
    await report.click();
    const submitted=await reports();
    assert.equal(submitted.length,1);
    checkReport(submitted[0],'查询订单失败');
    assert.equal(submitted[0].feedback_id,id);
    await page.evaluate(()=>fake.finish({ok:true}));
    await done();
    assert.equal(await page.evaluate(()=>fake.contexts),0);
  });

  await t.test('查单 409 的诊断可本地复制和重看，手动反馈只带安全原因',async t=>{
    const {page,dialog,report,reports,opens,done}=await fixture(t,browser);
    const id=await page.evaluate(()=>{
      fake.copies=[];
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        async writeText(text) { fake.copies.push(text); }
      }});
      fake.conflict={
        source:'datacenter',orders:[],total:0,failed:true,lookupEmail:'tester@example.invalid',
        issue:{action:'orders',code:'mismatch',status:409,reason:'id_duplicate',request_id:crypto.randomUUID(),
          message:'<img src=x> DEMO-GATEWAY tester@example.invalid D123456789012345678'}
      };
      fake.update(fake.conflict);
      return fake.conflict.issue.request_id;
    });
    await dialog.waitFor();
    const ref=id.slice(0,4)+'·'+id.slice(4,8);
    function checkDiagnostic(text) {
      assert.match(text,/HTTP 409/);
      assert.match(text,/\bid_duplicate\b/);
      assert.ok(text.includes(ref));
      assert.ok(!text.includes(id.slice(-12)));
      assert.doesNotMatch(text,privateText);
    }
    checkDiagnostic(await dialog.innerText());
    assert.match(await dialog.innerText(),/重复的内部 ID/);
    assert.equal(await dialog.locator('img').count(),0);
    assert.equal(await dialog.evaluate(sheet=>{
      const bounds=sheet.getBoundingClientRect();
      return innerWidth===320 && bounds.left>=0 && bounds.right<=innerWidth &&
        [sheet,...sheet.querySelectorAll('.usage-body,.usage-actions,button')].every(node=>
          node.scrollWidth<=node.clientWidth+1);
    }),true,'320px 下诊断弹窗和操作区应无横向溢出');
    await button(dialog,'复制诊断').click();
    await page.waitForFunction(()=>fake.copies.length===1);
    checkDiagnostic(await page.evaluate(()=>fake.copies[0]));
    await button(dialog,'关闭').click();
    await dialog.waitFor({state:'detached'});
    await page.evaluate(()=>{
      fake.next(fake.conflict,true);
      fake.update(fake.conflict);
    });
    assert.equal(await opens(),1);
    await button(page,'订单').click();
    await button(page,'查看诊断').click();
    await dialog.waitFor();
    assert.equal(await opens(),2);
    checkDiagnostic(await dialog.innerText());
    assert.deepEqual(await reports(),[]);
    assert.deepEqual(await page.evaluate(()=>[fake.requests.length,fake.contexts,fake.cancels.length]),[0,0,0]);
    await report.click();
    const submitted=await reports();
    assert.equal(submitted.length,1);
    checkReport(submitted[0],'查询订单失败',409,/\bmismatch\b/);
    assert.equal(submitted[0].feedback_id,id);
    assert.match(submitted[0].text,/\bid_duplicate\b/);
    await page.evaluate(()=>fake.finish({ok:true}));
    await done();
    assert.equal(await page.evaluate(()=>fake.contexts),0);
  });

  await t.test('旧查单服务的 409 缺少具体原因时只提示核对和刷新工作台',async t=>{
    const {page,dialog,reports}=await fixture(t,browser);
    await page.evaluate(()=>fake.update({
      source:'datacenter',orders:[],total:0,failed:true,
      issue:{action:'orders',code:'mismatch',status:409,request_id:crypto.randomUUID(),
        message:'DEMO-GATEWAY 重复的内部 ID id_duplicate'}
    }));
    await dialog.waitFor();
    const description=await dialog.innerText();
    assert.match(description,/HTTP 409/);
    assert.match(description,/未提供具体原因/);
    assert.match(description,/刷新.{0,8}工作台/);
    assert.doesNotMatch(description,/重复的内部 ID|id_duplicate|DEMO-GATEWAY/);
    await button(dialog,'关闭').click();
    assert.deepEqual(await reports(),[]);
  });

  for (const stop of [false,true]) {
    await t.test((stop?'停止辅助':'切换会话')+'后丢弃迟到的推荐失败和查单更新',async t=>{
      const {page,ask,reports,opens}=await fixture(t,browser);
      await page.evaluate(()=>{fake.hold=true;});
      await button(page,'推荐回复').click();
      await ask.click();
      await page.waitForFunction(()=>!!fake.release);
      const previous=await page.evaluate(()=>fake.version);
      if (stop) await button(page,'停止辅助').click();
      else await page.evaluate(()=>fake.next());
      await page.evaluate(version=>{
        fake.update(fake.orderError(),version);
        fake.release();
      },previous);
      assert.equal(await opens(),0);
      assert.deepEqual(await page.evaluate(()=>fake.cancels),await page.evaluate(()=>fake.requests.map(m=>m.requestId)));
      assert.deepEqual(await reports(),[]);
    });
  }

  await t.test('未授权或离线时不会通过错误快照开启反馈入口',async t=>{
    for (const config of [{authorized:false},{offline:true}]) {
      const {page,opens,reports}=await fixture(t,browser,config);
      await page.evaluate(()=>fake.next(fake.orderError()));
      assert.equal(await opens(),0);
      assert.deepEqual(await reports(),[]);
    }
  });
});

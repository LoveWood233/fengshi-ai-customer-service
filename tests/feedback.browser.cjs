'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sensitive = /tester@example\.invalid|D123456789012345678|samplePasswordXYZ/;
const button = (node,name)=>node.getByRole('button',{name,exact:true});

async function fixture(t,browser,config={}) {
  const context = await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:320,height:568}});
  const page = await context.newPage(), errors=[];
  const url='https://assistant.invalid/';
  page.setDefaultTimeout(3500);
  page.on('pageerror',err=>errors.push(err.message));
  await context.route('**/*',route=>{
    if (route.request().url()===url && route.request().isNavigationRequest())
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="fs-panel"></div>'});
    errors.push('意外网络请求');
    return route.abort();
  });
  await page.goto(url);
  const asset = name=>path.resolve(__dirname,'../extension',name);
  await page.addStyleTag({path:asset('panel.css')});
  for (const file of ['core.js','feedback.js','datacenter.js','cs.js','readonly.js'])
    await page.addScriptTag({path:asset(file)});
  await page.evaluate(config=>{
    const tenant='demo.servehub.aiconn.com', tab={id:1,active:true,url:'https://'+tenant+'/chat/'};
    const sender={id:'demo',documentId:'frame-feedback',url:'chrome-extension://demo/embedded.html',
      origin:'chrome-extension://demo',tab};
    const state=window.fake={posts:[],errors:[],version:0,reads:[],messages:[
      {role:'visitor',text:'客户询问进度，邮箱 tester@example.invalid ，订单 D123456789012345678'},
      {role:'staff',text:'客服已经核对。'},
      {role:'visitor',text:'password: samplePasswordXYZ'}
    ]};
    let listener;
    window.chrome ||= {};
    Object.defineProperties(window.chrome,{
      runtime:{configurable:true,value:{
        id:sender.id,getURL:file=>'chrome-extension://demo/'+file,
        getManifest:()=>({background:{service_worker:'site-worker.js'}}),
        onConnect:{addListener(){}},onMessage:{addListener:fn=>{listener=fn;}},
        sendMessage:msg=>new Promise(resolve=>listener(msg,sender,resolve))
      }},
      tabs:{configurable:true,value:{get:async()=>tab}},
      storage:{configurable:true,value:{local:{get:async()=>({}),set:async()=>{}}}}
    });
    // 真实渲染、后台请求和字段过滤逻辑均在内存页面中运行。禁止其他服务调用。
    window.fetch=async (input,init)=>{
      const url=new URL(input);
      if (url.pathname!=='/cs/assistant/v1/feedback' || url.search || url.protocol!=='https:' ||
          init.method!=='POST' || init.redirect!=='error') {
        state.errors.push('出现未授权的请求');
        throw Error('blocked');
      }
      state.posts.push(JSON.parse(init.body));
      if (state.hold) await new Promise(resolve=>{state.release=resolve;});
      if (state.fail) return Response.json({error:'busy'},{status:503});
      return Response.json({ok:true});
    };
    FSDataCenter.register({serviceOrigin:'https://support.example.invalid',tenant,access:'synthetic-access'});
    FSReadonly.mount(document.querySelector('#fs-panel'),{authorized:true,tabId:tab.id,...config},receive=>{
      state.next=()=>receive({type:'snapshot',version:++state.version,
        data:{status:'ready',canFill:true,text:'仅用于虚构工作台的当前来信'}});
      return {async dispatch(cmd) {
        if (cmd.type==='check') return {ok:cmd.version===state.version};
        if (cmd.type==='feedbackHistory') {
          state.reads.push(cmd);
          if (cmd.version!==state.version || state.readError) return {error:'无法核对当前会话。'};
          const response={ok:true,messages:structuredClone(state.messages),clipped:false};
          if (state.holdHistory) await new Promise(resolve=>{state.returnHistory=resolve;});
          return response;
        }
        state.errors.push(cmd.type);
        return {ok:false};
      },close(){}};
    },()=>{});
    state.next();
  },config);
  const open=button(page.locator('.reader-footer'),'使用反馈');
  const dialog=page.locator('dialog.usage-dialog'), field=dialog.locator('textarea');
  const checkbox=dialog.locator('input[type="checkbox"]'), submit=button(dialog,'提交反馈');
  const posts=()=>page.evaluate(()=>fake.posts), reads=()=>page.evaluate(()=>fake.reads);
  const preview=async()=>{
    await checkbox.check();
    await dialog.getByText('客服已经核对',{exact:false}).first().waitFor();
    assert.doesNotMatch(await dialog.innerText(),sensitive);
  };
  const done=async()=>{
    await dialog.waitFor({state:'hidden'});
    await page.locator('.feedback').getByText('反馈已提交，感谢你的建议。',{exact:true}).waitFor();
  };
  t.after(async()=>{
    try { assert.deepEqual([...errors,...await page.evaluate(()=>fake.errors)],[]); }
    finally { await context.close(); }
  });
  return {page,open,dialog,field,checkbox,submit,posts,reads,preview,done};
}

test('使用反馈仅在手动确认后上传，覆盖窄屏、脱敏、会话切换与失败重试',{timeout:60000},async t=>{
  const browser=await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());
  await t.test('底栏在窄屏可见，空白不可提交，200 个 Unicode 码点可提交，不读取记录，重复点击只发一次',async t=>{
    const {page,open,dialog,field,checkbox,submit,posts,reads,done}=await fixture(t,browser);
    for (const width of [280,320]) {
      await page.setViewportSize({width,height:568});
      for (const item of [open,button(page,'停止辅助')]) {
        const box=await item.boundingBox();
        assert(box && box.width>0 && box.height>0 && box.x>=0 && box.x+box.width<=width+1);
        assert(box.y>440 && box.y+box.height<=569);
      }
    }
    await open.click();
    assert.equal(await checkbox.isChecked(),false);
    await field.fill('   ');
    await submit.evaluate(b=>b.click());
    assert.deepEqual(await posts(),[]);
    const full='测'.repeat(99)+'😀'.repeat(101);
    await field.fill(full+'额');
    const value=await field.inputValue();
    if ([...value].length>200) {
      await submit.evaluate(b=>b.click());
      assert.deepEqual(await posts(),[]);
    } else assert.equal(value,full);
    await field.fill(full);
    assert.equal(await field.inputValue(),full);
    await page.evaluate(()=>{fake.hold=true;});
    await submit.evaluate(b=>{b.click();b.click();});
    await page.waitForFunction(()=>!!fake.release);
    assert.equal(await dialog.locator('.usage-actions .solid').isDisabled(),true);
    await page.evaluate(()=>fake.release());
    await done();
    const sent=await posts();
    assert.equal(sent.length,1);
    assert.match(sent[0].feedback_id,uuid);
    assert.deepEqual(sent[0],{feedback_id:sent[0].feedback_id,text:full});
    assert.deepEqual(await reads(),[]);
    assert.equal(await dialog.isVisible(),false);
  });

  await t.test('勾选才预览，提交前重新核对，上传内容仅含过滤后的角色和文字',async t=>{
    const {page,open,field,submit,posts,reads,preview,done}=await fixture(t,browser);
    await open.click();
    await field.fill('请优化订单说明');
    assert.deepEqual(await reads(),[]);
    await preview();
    assert.deepEqual(await posts(),[]);
    if (process.env.FS_FEEDBACK_CAPTURE==='1') {
      const target=path.resolve(__dirname,'../.qiyu/feedback-test-076.png');
      await require('node:fs/promises').writeFile(target,await page.screenshot(),{flag:'wx'});
    }
    await submit.click();
    await done();
    const commands=await reads();
    assert(commands.length>=2);
    for (const cmd of commands) assert.deepEqual(cmd,{type:'feedbackHistory',version:1});
    const sent=await posts();
    assert.equal(sent.length,1);
    const body=sent[0];
    assert.deepEqual(Object.keys(body).sort(),['feedback_id','messages','text']);
    assert.match(body.feedback_id,uuid);
    assert.equal(body.text,'请优化订单说明');
    assert.doesNotMatch(JSON.stringify(body),sensitive);
    assert(body.messages.some(m=>m.role==='visitor' && m.text.includes('客户询问进度')));
    assert(body.messages.some(m=>m.role==='staff' && m.text.includes('客服已经核对')));
    for (const m of body.messages) assert.deepEqual(Object.keys(m).sort(),['role','text']);
  });

  await t.test('取消勾选不携带预览，读取失败或取消对话框不上传',async t=>{
    const {page,open,dialog,field,checkbox,submit,posts,preview,done}=await fixture(t,browser);
    await open.click();
    await preview();
    await checkbox.uncheck();
    assert.doesNotMatch(await dialog.innerText(),/客服已经核对/);
    await page.evaluate(()=>{fake.readError=true;});
    await checkbox.click();
    await page.waitForFunction(()=>fake.reads.length===2);
    await dialog.getByText('没有可核实的会话文字',{exact:false}).waitFor();
    assert.equal(await checkbox.isChecked(),false);
    await button(dialog,'取消').click();
    assert.deepEqual(await posts(),[]);
    await open.click();
    assert.equal(await checkbox.isChecked(),false);
    await page.evaluate(()=>{fake.readError=false;});
    await preview();
    await checkbox.uncheck();
    await field.fill('独立意见');
    await submit.click();
    await done();
    const sent=await posts();
    assert.equal(sent.length,1);
    assert(!('messages' in sent[0]));
  });

  await t.test('预览后会话内容发生变化，不能提交旧记录或静默换成新记录',async t=>{
    const {page,open,dialog,field,submit,posts,preview}=await fixture(t,browser);
    await open.click();
    await field.fill('请求核对变化');
    await preview();
    await page.evaluate(()=>{fake.messages[1].text='后来新增的内容';});
    await submit.click();
    await page.waitForFunction(()=>fake.reads.length>=2);
    assert.deepEqual(await posts(),[]);
    assert(await dialog.isVisible());
  });

  await t.test('二次核验尚未返回时切换客户，迟到的历史记录不会被附加',async t=>{
    const {page,open,dialog,field,checkbox,submit,posts,preview}=await fixture(t,browser);
    await open.click();
    await field.fill('换会话测试');
    await preview();
    await page.evaluate(()=>{fake.holdHistory=true;});
    await submit.click();
    await page.waitForFunction(()=>!!fake.returnHistory);
    await page.evaluate(()=>{fake.next();fake.returnHistory();});
    assert.equal(await checkbox.isChecked(),false);
    assert.doesNotMatch(await dialog.innerText(),/客服已经核对/);
    assert.deepEqual(await posts(),[]);
  });

  await t.test('服务拒绝后留在弹窗，保留文字并可手动重试',async t=>{
    const {page,open,field,submit,posts,done}=await fixture(t,browser);
    await open.click();
    await field.fill('希望可以切换快捷键');
    await page.evaluate(()=>{fake.fail=true;});
    await submit.click();
    await page.waitForFunction(()=>fake.posts.length===1);
    const problem=page.locator('.issue-dialog');
    await problem.getByRole('button',{name:'反馈问题'}).waitFor();
    assert.match(await problem.innerText(),/反馈服务繁忙/);
    await problem.getByRole('button',{name:'关闭'}).click();
    assert.equal(await field.inputValue(),'希望可以切换快捷键');
    await page.evaluate(()=>{fake.fail=false;});
    await submit.click();
    await done();
    const sent=await posts();
    assert.equal(sent.length,2);
    assert.deepEqual(sent[0],sent[1]);
  });

  await t.test('离线演练与未授权工作台均不能读会话或提交反馈',async t=>{
    for (const config of [{offline:true},{authorized:false}]) {
      const {open,field,checkbox,submit,reads,posts}=await fixture(t,browser,config);
      await open.click();
      await field.fill('不应上传');
      assert.equal(await checkbox.isDisabled(),true);
      assert.equal(await submit.isDisabled(),true);
      await submit.evaluate(b=>b.click());
      assert.deepEqual(await reads(),[]);
      assert.deepEqual(await posts(),[]);
    }
  });

  await t.test('长记录按请求限制截取，特殊字符按纯文本预览，提交与预览完全一致',async t=>{
    const {page,open,dialog,field,checkbox,submit,posts,done}=await fixture(t,browser);
    await page.evaluate(()=>{
      fake.messages=Array.from({length:20},(_,i)=>({role:'visitor',text:i+' 消息'+'演示'.repeat(480)}));
      fake.messages.push({role:'staff',text:'<img src=x> 末条内容'});
    });
    await open.click();
    await field.fill('核对附件');
    await checkbox.check();
    await dialog.getByText('末条内容',{exact:false}).first().waitFor();
    assert.equal(await dialog.locator('.usage-history img').count(),0);
    const preview=await dialog.locator('.usage-row span').allTextContents();
    assert(preview.length>0 && preview.length<21);
    assert.equal(preview.at(-1),'<img src=x> 末条内容');
    await submit.click();
    await done();
    const [payload]=await posts();
    assert.deepEqual(payload.messages.map(row=>row.text),preview);
    assert(Buffer.byteLength(JSON.stringify(payload))<=16384);
  });
});

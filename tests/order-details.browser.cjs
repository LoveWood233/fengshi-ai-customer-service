'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

const tenant='demo.servehub.aiconn.com';
const first='D123456789012345678', second='D123456789012345679';
const sampleNo=id=>'D'+String(id).padStart(18,'0');
const log=content=>({id:'18',adminId:'42',at:'2026-12-29 13:45:23',label:'其他操作',status:0,content});
const problem={status:91,label:'问题订单',tone:'review'};
const problemLog=content=>({...log(content),status:91,label:'问题订单'});
const button=(root,name)=>root.getByRole('button',{name,exact:true});

// 使用离线样本投影和真实面板代码。现场分支只有内存消息桩，禁止所有网络请求。
async function panel(t,browser,sample,updates=[]) {
  const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:320,height:568}});
  const page=await context.newPage(), errors=[], url='https://assistant.invalid/';
  page.setDefaultTimeout(4000);
  page.on('pageerror',err=>errors.push(err.message));
  t.after(async()=>{
    try {
      assert.deepEqual(errors,[]);
      assert.deepEqual(await page.evaluate(()=>fake.unexpected),[]);
    } finally { await context.close(); }
  });
  await context.route('**/*',route=>{
    const req=route.request();
    if (req.url()===url && req.isNavigationRequest() && req.method()==='GET')
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="fs-panel"></div>'});
    errors.push('意外网络请求');
    return route.abort();
  });
  await page.goto(url);
  const asset=name=>path.resolve(__dirname,'../extension',name);
  await page.addStyleTag({path:asset('panel.css')});
  for (const name of ['core','order-rules','order-samples','order-data','cs','orders','readonly'])
    await page.addScriptTag({path:asset(name+'.js')});
  await page.evaluate(({sample,tenant,first,second,updates})=>{
    const offline=!!sample;
    const state=window.fake={requests:[],responses:[],cancels:[],unexpected:[],version:0};
    window.chrome ||= {};
    Object.defineProperty(chrome,'runtime',{configurable:true,value:{
      getManifest:()=>({background:{service_worker:'site-worker.js'}}),
      async sendMessage(msg) {
        if (!offline && msg.type==='mmoexpCancel') {
          state.cancels.push(msg.requestId);
          return {ok:true};
        }
        if (!offline && msg.type==='mmoexp' && msg.action==='order-logs') {
          state.requests.push(structuredClone(msg));
          return new Promise(resolve=>state.responses.push(resolve));
        }
        state.unexpected.push(msg.action || msg.type);
        return {error:'意外请求'};
      }
    }});
    FSReadonly.mount(document.querySelector('#fs-panel'),{authorized:true,offline,tabId:7},receive=>{
      state.next=(changes=[])=>{
        state.session=crypto.randomUUID();
        const base={product:'模拟商品',status:31,label:'发货中',tone:'active'};
        const orderView=offline ? FSOrderData.forSession({offline,id:'701',sample,text:''}) :
          {source:'datacenter',verified:true,total:2,orders:[
            {...base,orderNo:first,events:[{label:'已支付',at:'2026-12-25 12:01:08'}],...changes[0]},
            {...base,orderNo:second,listOnly:true,...changes[1]}
          ]};
        receive({type:'snapshot',version:++state.version,data:{status:'ready',text:'DEMO',orderView}});
      };
      return {close(){},async dispatch(cmd) {
        if (cmd.type==='check') return {ok:cmd.version===state.version};
        if (!offline && cmd.type==='orderLogContext' && cmd.version===state.version &&
            [first,second].includes(cmd.orderNo))
          return {ok:true,tenant,session:state.session,orderNo:cmd.orderNo};
        state.unexpected.push(cmd.type);
        return {ok:false};
      }};
    },()=>{});
    state.next(updates);
  },{sample,tenant,first,second,updates});
  const orders=()=>page.locator('nav [data-index="4"]').click();
  const dialog=page.getByRole('dialog',{name:'订单详情'});
  const history=dialog.locator('.order-detail-history');
  const close=async()=>{
    await button(dialog,'关闭订单详情').click();
    await dialog.waitFor({state:'detached'});
  };
  async function open(orderNo) {
    const entry=page.locator('.order-entry').filter({has:page.getByText(orderNo,{exact:true})});
    await button(entry,'订单详情').click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('.order-id').innerText(),orderNo);
  }
  async function request(n,orderNo) {
    await page.waitForFunction(n=>fake.requests.length===n,n);
    const {requestId,...body}=await page.evaluate(()=>fake.requests.at(-1));
    assert.deepEqual(body,{type:'mmoexp',action:'order-logs',tenant,offline:false,tabId:7,orderNo,
      session:await page.evaluate(()=>fake.session)});
    return requestId;
  }
  const reply=(n,result)=>page.evaluate(([n,value])=>fake.responses[n-1](value),[n,result]);
  await orders();
  return {page,dialog,history,orders,open,close,request,reply};
}

async function fits(dialog) {
  const problems=await dialog.evaluate(sheet=>{
    const b=sheet.getBoundingClientRect();
    if (innerWidth!==320 || b.left<0 || b.right>innerWidth || b.top<0 || b.bottom>innerHeight)
      return ['弹窗超出视口'];
    return [sheet,...sheet.querySelectorAll('*')].filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1)
      .map(el=>el.className || el.tagName);
  });
  assert.deepEqual(problems,[]);
}

test('订单详情弹窗隔离模拟数据和按单查询的操作日志',{timeout:60000},async t=>{
  const browser=await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());

  await t.test('Robin 前三单分别可打开，折叠单号 603 保留其他操作，604 保留连续状态',async t=>{
    const {page,dialog,history,open,close}=await panel(t,browser,'robin');
    const buttons=button(page,'订单详情');
    assert.equal(await buttons.count(),3);
    const visible=await page.locator('.order-entry:visible .order-id').allTextContents();
    assert.deepEqual(visible,[601,604,605].map(sampleNo));
    for (const no of visible) {
      await open(no);
      if (no===sampleNo(604)) {
        const labels=await history.locator('li span').allTextContents();
        assert.deepEqual(labels,['发货中','发货中','发货中','验证通过','已支付']);
        assert.equal(await history.locator('.order-demo-action').count(),3);
        assert.match(await history.innerText(),/等待买家确认交易地点/);
        assert.equal(await dialog.locator('.order-line').count(),2);
        await fits(dialog);
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'detached'});
      } else {
        if (no===sampleNo(605)) {
          assert.equal(await dialog.locator('.order-badge').innerText(),'问题订单');
          assert.ok(await dialog.locator('.order-problem').isVisible());
          await fits(dialog);
        }
        await close();
      }
    }
    await button(page,'展开其余 3 单').click();
    assert.equal(await buttons.count(),6);
    await open(sampleNo(606));
    assert.equal(await dialog.locator('.order-badge').innerText(),'已完成');
    assert.match(await dialog.locator('.order-problem').innerText(),/历史问题/);
    await close();
    await open(sampleNo(603));
    const labels=await history.locator('li span').allTextContents();
    assert.equal(labels.length,8);
    assert.equal(labels.filter(value=>value==='其他操作').length,3);
    assert.deepEqual(labels.slice(0,3),['已完成','发货完成','其他操作']);
    assert.equal(labels.includes('未支付'),false);
    await fits(dialog);
    await close();
    await button(page,'收起其余订单').click();
    assert.equal(await buttons.count(),3);
    assert.deepEqual(await page.evaluate(()=>fake.requests),[]);
  });

  await t.test('Alex 仅有订单摘要，缺失日志时不推断状态记录',async t=>{
    const {page,dialog,history,open,close}=await panel(t,browser,'alex');
    await open(sampleNo(701));
    assert.match(await history.innerText(),/仅有订单摘要，未提供操作日志/);
    assert.equal(await dialog.locator('li').count(),0);
    assert.deepEqual(await page.evaluate(()=>fake.requests),[]);
    await close();
  });

  await t.test('验证通过可尚未发货或部分发货，详情仅更新当前单的剩余发货量',async t=>{
    const verified={status:21,label:'验证通过',tone:'active'};
    const {page,dialog,open,close,request,reply}=await panel(t,browser,null,[
      {...verified,shipping:{state:'unshipped'}},
      {...verified,shipping:{state:'remaining',quantity:1}}
    ]);
    const badges=page.locator('summary .order-badge');
    const rows=page.locator('summary .order-shipping:visible');
    const current=dialog.locator('.order-shipping:visible');
    assert.deepEqual(await badges.allInnerTexts(),['验证通过','验证通过']);
    assert.equal(await rows.count(),2);
    assert.match(await rows.first().innerText(),/尚未发货$/);
    assert.match(await rows.last().innerText(),/剩余发货量[：:\s]*1$/);
    assert.deepEqual(await page.evaluate(()=>fake.requests),[]);

    await open(first);
    await request(1,first);
    assert.match(await current.innerText(),/尚未发货$/);
    await reply(1,{orderNo:second,logs:[],shipping:{state:'remaining',quantity:99}});
    await button(dialog,'重新加载日志').waitFor();
    assert.match(await current.innerText(),/尚未发货$/);
    await close();
    assert.match(await rows.last().innerText(),/剩余发货量[：:\s]*1$/);

    await open(second);
    await request(2,second);
    assert.match(await current.innerText(),/剩余发货量[：:\s]*1$/);
    await reply(2,{orderNo:second,logs:[],shipping:{state:'remaining',quantity:2}});
    await dialog.getByText('暂无操作日志').waitFor();
    assert.match(await current.innerText(),/剩余发货量[：:\s]*2$/);
    assert.equal(await dialog.locator('.order-badge').innerText(),'验证通过');
    await fits(dialog);
    await close();
    assert.match(await rows.first().innerText(),/尚未发货$/);
    assert.match(await rows.last().innerText(),/剩余发货量[：:\s]*2$/);
    assert.deepEqual(await badges.allInnerTexts(),['验证通过','验证通过']);
  });

  await t.test('缺少发货信息或剩余量无效时，不依据订单状态、商品数量和历史记录推算',async t=>{
    const {page,dialog,open,close,request,reply}=await panel(t,browser,null,[
      {status:21,label:'验证通过',total:51,items:[{name:'模拟商品',quantity:51}],
        events:[{label:'部分发货',at:'2026-12-25 12:01:08'}]},
      {status:33,label:'部分发货',shipping:{state:'remaining',quantity:0}}
    ]);
    assert.equal(await page.locator('summary .order-shipping:visible').count(),0);
    for (const [i,no] of [first,second].entries()) {
      await open(no);
      await request(i+1,no);
      const old={...log('剩余发货量:99'),status:33,label:'部分发货'};
      await reply(i+1,{orderNo:no,logs:[old],shipping:{state:'remaining',quantity:i ? -1 : 1.5}});
      await dialog.locator('.order-log-content').waitFor();
      assert.equal(await dialog.locator('.order-shipping:visible').count(),0);
      await close();
      assert.equal(await page.locator('summary .order-shipping:visible').count(),0);
    }
  });

  await t.test('当前问题单可从详情或列表摘要显示验证提示，日志缺失或串单不影响识别',async t=>{
    const {page,dialog,open,close,request,reply}=await panel(t,browser,null,[
      {...problem,problemKind:'account'},{...problem,problemKind:'backup'}
    ]);
    assert.equal(await page.locator('summary .order-problem-preview:visible').count(),2);
    assert.deepEqual(await page.evaluate(()=>fake.requests),[]);
    const box=dialog.locator('.order-problem');
    await open(first);
    await request(1,first);
    assert.match(await box.innerText(),/账号或密码/);
    await reply(1,{orderNo:second,logs:[problemLog('另一笔问题单正文')]});
    await button(dialog,'重新加载日志').waitFor();
    assert.doesNotMatch(await dialog.innerText(),/另一笔问题单正文|备用码/);
    await close();
    await open(second);
    await request(2,second);
    await reply(2,{orderNo:second,logs:[]});
    await dialog.getByText('暂无操作日志').waitFor();
    assert.match(await box.innerText(),/备用码/);
    await fits(dialog);
  });

  await t.test('当前问题缺少原因时不猜测，已完成订单显示历史标记并保留主状态',async t=>{
    const {page,dialog,open,close,request,reply}=await panel(t,browser,null,[
      {...problem,problemKind:'unknown'},
      {status:101,label:'已完成',tone:'done',listOnly:false,events:[{label:'问题订单',at:'2026-12-25 10:20:00'}]}
    ]);
    const box=dialog.locator('.order-problem');
    await open(first);
    await request(1,first);
    await reply(1,{orderNo:first,logs:[log('普通操作内容')]});
    await dialog.getByText('普通操作内容').waitFor();
    assert.ok(await box.isVisible());
    assert.doesNotMatch(await box.innerText(),/普通操作内容|账号或密码|备用码|unknown/);
    await close();
    assert.match(await page.locator('summary .order-problem-preview').last().innerText(),/历史问题/);
    await open(second);
    await request(2,second);
    await reply(2,{error:'日志不可用'});
    await button(dialog,'重新加载日志').waitFor();
    assert.equal(await dialog.locator('.order-badge').innerText(),'已完成');
    assert.match(await box.innerText(),/历史问题/);
    await fits(dialog);
  });

  await t.test('仅按单日志出现 91 时摘出最新问题，忽略普通操作及无关验证字段，关闭后清除正文',async t=>{
    const {page,dialog,open,close,request,reply}=await panel(t,browser,null,[{problemKind:'account'}]);
    const box=dialog.locator('.order-problem');
    assert.equal(await page.locator('summary .order-problem-preview:visible').count(),0);
    await open(first);
    await request(1,first);
    assert.equal(await box.isVisible(),false);
    await reply(1,{orderNo:first,logs:[
      {...log('无关操作'),id:'19',at:'2026-12-29 14:00:00',problemNote:'普通备注'},
      {...problemLog('区服信息待核对'+'X'.repeat(300)),problemNote:'请买家确认区服'},
      {...problemLog('较早的问题'),id:'17',at:'2026-12-29 12:00:00'}
    ]});
    await box.waitFor();
    const text=await box.innerText();
    for (const part of ['历史问题','13:45','区服信息待核对','请买家确认区服']) assert.ok(text.includes(part),part);
    assert.doesNotMatch(text,/无关操作|普通备注|账号或密码/);
    assert.equal(await dialog.locator('.order-badge').innerText(),'发货中');
    await fits(dialog);
    await close();
    assert.doesNotMatch(await page.locator('body').textContent(),/区服信息待核对|请买家确认区服/);
  });

  await t.test('点击一次按单请求，日志替换摘要，320px 下长正文按纯文本显示',async t=>{
    const {page,dialog,history,open,request,reply,close}=await panel(t,browser);
    assert.deepEqual(await page.evaluate(()=>fake.requests),[]);
    await open(first);
    await request(1,first);
    assert.match(await history.innerText(),/已支付/);
    const content='核实进度\n<img src=x onerror="window.injected=true">'+'X'.repeat(360);
    await reply(1,{orderNo:first,logs:[log(content)]});
    const row=dialog.locator('.order-log-content');
    await row.waitFor();
    assert.equal(await row.textContent(),content);
    assert.equal(await dialog.locator('img,script,a').count(),0);
    assert.equal(await history.isVisible(),false);
    await fits(dialog);
    await close();
    assert.equal(await page.evaluate(()=>fake.requests.length),1);
    assert.ok(!(await page.locator('body').textContent()).includes(content));
    await open(first);
    await row.waitFor();
    assert.equal(await row.textContent(),content);
    assert.equal(await page.evaluate(()=>fake.requests.length),1);
    await close();
    await page.evaluate(()=>fake.next());
    await page.locator('nav [data-index="4"]').click();
    await open(first);
    await request(2,first);
    assert.equal(await row.count(),0);
    await reply(2,{orderNo:first,logs:[]});
    await dialog.getByText('暂无操作日志').waitFor();
  });

  await t.test('失败保留摘要，同单重试成功后更新内容',async t=>{
    const {dialog,history,open,request,reply}=await panel(t,browser);
    await open(first);
    await request(1,first);
    await reply(1,{error:'日志暂时不可用，请重试。'});
    const retry=button(dialog,'重新加载日志');
    await retry.waitFor();
    assert.match(await history.innerText(),/已支付/);
    assert.match(await dialog.innerText(),/日志暂时不可用/);
    await retry.click();
    await request(2,first);
    await reply(2,{orderNo:first,logs:[log('本次重试成功')]});
    await dialog.getByText('本次重试成功').waitFor();
    assert.equal(await history.isVisible(),false);
  });

  await t.test('关闭及切换会话均取消在途请求，错过的响应不会出现在新弹窗',async t=>{
    const {page,dialog,orders,open,close,request,reply}=await panel(t,browser);
    await open(first);
    const a=await request(1,first);
    await close();
    await open(second);
    const b=await request(2,second);
    await reply(1,{orderNo:first,logs:[problemLog('上一笔订单')]});
    assert.equal(await dialog.locator('.order-log-content').count(),0);
    await page.evaluate(()=>fake.next());
    await dialog.waitFor({state:'detached'});
    await orders();
    await open(second);
    await request(3,second);
    await reply(2,{orderNo:second,logs:[problemLog('上一位访客')]});
    assert.equal(await dialog.locator('.order-log-content').count(),0);
    await reply(3,{orderNo:second,logs:[log('当前会话正确记录')]});
    await dialog.getByText('当前会话正确记录').waitFor();
    assert.deepEqual(await dialog.locator('.order-log-content').allTextContents(),['当前会话正确记录']);
    assert.doesNotMatch(await page.locator('body').textContent(),/上一笔订单|上一位访客/);
    assert.deepEqual(await page.evaluate(()=>fake.cancels),[a,b]);
  });
});

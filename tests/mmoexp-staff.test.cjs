// Only synthetic inputs and an in-memory fetch stub. No browser profile or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto').webcrypto;
function fixture() {
  let message, connect;
  const calls = [], tenant = 'demo.servehub.aiconn.com', origin = 'https://'+tenant;
  const runtime = {id:'demo',getURL:file=>'chrome-extension://demo/'+file,
    onMessage:{addListener:handler=>{message=handler;}},
    onConnect:{addListener:handler=>{connect=handler;}}};
  const sender = {id:runtime.id,documentId:'frame-test',url:runtime.getURL('embedded.html')+'#123',tab:{url:origin+'/chat/',id:1}};
  const tabs = {get:async id=>({id,active:true,url:sender.tab.url})};
  const context = vm.createContext({chrome:{runtime,tabs},URL,crypto,setTimeout,clearTimeout,AbortController,
    async fetch(url,options) {
      calls.push({url,options});
      const reply = url.endsWith('/event') ? {ok:true} :
        url.endsWith('/orders') ? {source:'datacenter',view:{orders:[],total:0}} :
        url.endsWith('/translate') ? {text:'示例'} : {reply:'Example.',source:'no_order',count:0};
      return {ok:true,headers:{get:()=> 'application/json'},json:async()=>reply};
    }});
  for (const file of ['core.js','order-rules.js','datacenter.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..','extension',file),'utf8'),context);
  }
  context.FSDataCenter.register({serviceOrigin:'https://support.example.invalid',tenant,access:'dummy'});
  return {sender,tenant,origin,calls,connect,context,run:args=>new Promise(resolve=>message({
    type:'mmoexp',text:'example',requestId:crypto.randomUUID(),tenant,offline:false,...args
  },sender,resolve))};
}

test('MMOEXP receives only whitelisted actions, fields and origins',async()=>{
  const env=fixture();
  const value=await env.run({action:'translate',target:'zh',orders:['private']});
  assert.equal(value.text,'示例');
  const rec=await env.run({action:'recommend',session:crypto.randomUUID(),message:'a'.repeat(64),
    context:'linked',amount:'fake'});
  assert.equal(rec.reply,'Example.');
  assert.equal(env.calls.length,2);
  assert.deepEqual(JSON.parse(env.calls[0].options.body),{text:'example',target:'zh'});
  assert.equal(env.calls[1].url,'https://support.example.invalid/cs/assistant/v1/recommend');
  assert.equal(env.calls[1].options.redirect,'error');
  assert(!env.calls[1].options.body.includes('fake'));
  assert((await env.run({action:'orders'})).error);
  env.sender.tab.url='https://other.servehub.aiconn.com/chat/';
  assert((await env.run({action:'translate',target:'zh'})).error);
  assert.equal(env.calls.length,2);
});

test('自动加载范围不扩大 MMOEXP 的租户授权，页内和原生侧栏均受限',async()=>{
  const env=fixture();
  const allowed=env.context.FSDataCenter.allowed;
  assert.equal(allowed(env.origin+'/chat/?lang=en'),true);
  assert.equal(allowed(env.origin+'/settings'),false);
  for (const host of ['servehub.aiconn.com','other.servehub.aiconn.com','a.demo.servehub.aiconn.com']) {
    const url='https://'+host+'/chat/';
    assert.ok(env.context.FSCore.workspace(url));
    assert.equal(allowed(url),false);
    env.sender.tab.url=url;
    assert((await env.run({action:'translate',target:'en'})).error);
    assert((await env.run({action:'recommend',context:'linked'})).error);
  }
  env.sender.url='chrome-extension://demo/panel.html';
  assert.equal(await env.run({type:'fsPanelAccess',tabId:1}),false);
  assert((await env.run({action:'translate',target:'en',tabId:1})).error);
  assert.equal(env.calls.length,0);
  env.sender.tab.url=env.origin+'/chat';
  assert.equal(await env.run({type:'fsPanelAccess',tabId:1}),true);
  assert.equal((await env.run({action:'translate',target:'en',tabId:1})).text,'示例');
  assert.equal(env.calls.length,1);
  assert(!env.calls[0].options.body.includes('tabId'));
});

test('only top-level authorized workbench can load verified customer orders',async()=>{
  const env=fixture();
  const ask=frameId=>new Promise(resolve=>{
    env.connect({name:'fs-order-lookup',sender:{...env.sender,frameId,url:env.sender.tab.url,origin:env.origin},
      onDisconnect:{addListener(){}},onMessage:{addListener(fn){
        fn({email:'visitor@example.org',session:crypto.randomUUID(),preferred:'',force:true});
      },removeListener(){}},postMessage:resolve});
  });
  assert((await ask(1)).view.failed);
  assert((await ask(0)).view.verified);
  assert.equal(env.calls.length,1);
  assert.equal(env.calls[0].url,'https://support.example.invalid/cs/assistant/v1/orders');
  assert(!env.calls[0].options.body.includes('force'));
});

test('按单返回发货信息只保留两种已核实状态，丢弃中台原始备注和异常数量',async()=>{
  const env=fixture(), session=crypto.randomUUID(), orderNo='Tx-123';
  let response;
  env.context.fetch=async()=>({ok:true,status:200,headers:{get:()=>'application/json'},json:async()=>response});
  const ask=()=>env.run({action:'order-logs',session,orderNo});
  for (const [shipping,expected] of [
    [{state:'remaining',quantity:1,other:'private'},{state:'remaining',quantity:1}],
    [{state:'unshipped',content:'private'},{state:'unshipped'}],
    [{state:'remaining',quantity:0},null],[{state:'remaining',quantity:'3'},null],
    [{state:'unshipped',quantity:1},null],[{state:'remaining',quantity:1.5},null],
    [{state:'other'},null],[null,null]
  ]) {
    response={orderNo,logs:[],shipping,remark:'private'};
    assert.deepEqual(JSON.parse(JSON.stringify(await ask())),{orderNo,logs:[],shipping:expected});
  }
  response={orderNo:'Other-2',logs:[],shipping:{state:'remaining',quantity:1}};
  const denied=await ask();
  assert.ok(denied.error);
  assert.equal(denied.shipping,undefined);
});

test('按单日志只在 91 记录中保留已筛选的问题说明，忽略普通备注和异常字段',async()=>{
  const env=fixture(), session=crypto.randomUUID(), orderNo='Tx-123';
  const safe='请确认区服。';
  const log={id:'8',adminId:'5',status:91,at:'2026-01-01 12:01:00',label:'问题订单',content:'暂停交付'};
  const logs=[{...log,problemNote:safe,remark:'private'},{...log,status:31,problemNote:safe},
    ...['<b>内容</b>','密码错误','长'.repeat(241),'abc123',log.content,{}].map(problemNote=>({...log,problemNote}))];
  env.context.fetch=async()=>({ok:true,status:200,headers:{get:()=>'application/json'},
    json:async()=>({orderNo,logs,remark:'private'})});
  const result=await env.run({action:'order-logs',session,orderNo});
  assert.equal(result.logs.length,logs.length);
  assert.equal(result.logs[0].problemNote,safe);
  assert.ok(result.logs.slice(1).every(item=>!Object.hasOwn(item,'problemNote')));
  assert.doesNotMatch(JSON.stringify(result),/private|密码错误|abc123|<b>/);
});

test('完整日志只按单向当前授权面板交付，拒绝串单、旧服务和非预期字段',async()=>{
  const env=fixture(), session=crypto.randomUUID(), orderNo='Tx-123', action='order-logs';
  const log={id:'7',adminId:'0',status:0,at:'2026-01-01 12:01:00',label:'其他操作',content:'已登记'};
  let response={orderNo,logs:[{...log,extra:'private'}],remark:'private'}, status=200;
  env.context.fetch=async(url,options)=>{
    env.calls.push({url,options});
    return {ok:status===200,status,headers:{get:()=>'application/json'},json:async()=>response};
  };
  const ask=(extra={})=>env.run({action,session,orderNo,email:'private',...extra});
  for (const bad of [{session:''},{orderNo:'bad/path'},{offline:true},{tenant:'other.invalid'}])
    assert.ok((await ask(bad)).error);
  env.sender.tab.active=false;
  assert.ok((await ask()).error);
  assert.equal(env.calls.length,0);
  env.sender.tab.active=true;
  assert.deepEqual(JSON.parse(JSON.stringify(await ask())),{orderNo,logs:[log]});
  assert.equal(env.calls[0].url,'https://support.example.invalid/cs/assistant/v1/order-logs');
  assert.deepEqual(JSON.parse(env.calls[0].options.body),{session,orderNo});
  env.sender.url=env.context.chrome.runtime.getURL('panel.html');
  for (const invalid of [{orderNo:'Other-2',logs:[log]}, {orderNo,logs:[null]},
      {orderNo,logs:[{...log,content:'dummy'}]}, {orderNo,logs:[{...log,adminId:'forged'}]}]) {
    response=invalid;
    const result=await ask({tabId:1});
    assert.ok(result.error);
    assert.doesNotMatch(JSON.stringify(result),/已登记|forged|dummy/);
  }
  status=404;
  assert.match((await ask({tabId:1})).error,/更新服务/);
  status=200;
  response={orderNo,logs:[]};
  assert.equal((await ask({tabId:1})).logs.length,0);
  let checks=0;
  env.context.chrome.tabs.get=async()=>({url:env.sender.tab.url,active:++checks===1});
  assert.ok((await ask({tabId:1})).error);
  assert.equal(checks,2);
});

const recId='d'.repeat(32);
const event={action:'event',event:'shown',recommendation_id:recId};
const recommendation={action:'recommend',session:crypto.randomUUID(),message:'a'.repeat(64),context:'linked'};

test('409 诊断通过订单和推荐两条通道，仅接受对应操作、状态和错误码的固定原因',async()=>{
  const env=fixture();
  env.context.TextEncoder=TextEncoder;
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','extension','feedback.js'),'utf8'),env.context);
  const request_id=crypto.randomUUID(), leak='private@example.org';
  const issue=env.context.FSFeedback.issue;
  const conflicts=[
    ['orders','mismatch',['session_email','row_invalid','email_mismatch',
      'number_invalid','id_type','id_invalid','id_duplicate','number_duplicate']],
    ['recommend','mismatch',['context_mismatch','message_conflict','order_hint']],
    ['recommend','expired',['session_expired','turn_limit']]
  ];
  const lookup=()=>new Promise(resolve=>env.connect({name:'fs-order-lookup',
    sender:{...env.sender,frameId:0,url:env.sender.tab.url,origin:env.origin},
    onDisconnect:{addListener(){}},onMessage:{addListener(fn){
      fn({email:leak,session:crypto.randomUUID(),preferred:''});
    },removeListener(){}},postMessage:resolve}));
  for (const [action,code,reasons] of conflicts) for (const reason of reasons) {
    const body={error:code,request_id,message:leak,reason,other:leak};
    env.context.fetch=async()=>({ok:false,status:409,headers:{get:()=>'application/json'},json:async()=>body});
    const result=action==='orders' ? (await lookup()).view : await env.run(recommendation);
    assert.equal(result.issue.reason,reason);
    assert.equal(result.issue.code,code);
    assert.equal(result.issue.request_id,request_id);
    assert.equal(result.issue.action,action);
    assert.equal(result.issue.message,result.note || result.error);
    assert.ok(!JSON.stringify(result).includes(leak));
    assert.deepEqual(issue(result.issue),result.issue);
    assert.equal(issue({...result.issue,status:200}).reason,undefined);
    assert.equal(issue({...result.issue,action:'translate'}).reason,undefined);
    assert.equal(issue({...result.issue,code:'invalid'}).reason,undefined);
  }
  for (const reason of [null,'__proto__','constructor',leak,['id_duplicate'],'session_expired','order_hint']) {
    const result=issue({action:'orders',code:'mismatch',status:409,reason,message:leak});
    assert.equal(result.reason,undefined);
    assert.match(result.message,/未提供具体原因/);
    assert.ok(!JSON.stringify(result).includes(leak));
  }
  env.context.fetch=async()=>({ok:false,status:409,headers:{get:()=>'text/html'}});
  const gateway=(await lookup()).view;
  assert.equal(gateway.issue.code,'conflict');
  assert.equal(gateway.issue.reason,undefined);
  assert.match(gateway.note,/未提供具体原因/);
});

test('只转发白名单内的故障说明、操作和请求编号，不透传响应正文或私有字段',async()=>{
  const env=fixture();
  env.context.TextEncoder=TextEncoder;
  for (const file of ['order-rules.js','conversation.js','feedback.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..','extension',file),'utf8'),env.context);
  const request_id='12345678-1234-4567-9123-123456789012';
  const response=(status,body)=>({ok:status===200,status,headers:{get:()=>'application/json'},json:async()=>body});
  const privateText='dummy visitor@example.org D123456789012345678 <b>gateway detail</b>';
  env.context.fetch=async()=>response(502,{error:'invalid_reply',message:privateText,request_id,trace:privateText});
  const answer=await env.run({action:'translate',target:'zh'});
  assert.deepEqual(JSON.parse(JSON.stringify(answer.issue)),{
    code:'invalid_reply',action:'translate',message:'译文未通过校验，请分段重试或手动翻译。',status:502,request_id});
  assert.equal(answer.error,answer.issue.message);
  assert.doesNotMatch(JSON.stringify(answer),/dummy|visitor|gateway|trace/);
  env.context.fetch=async()=>response(409,{error:'mismatch',message:privateText,request_id});
  const order=await new Promise(resolve=>env.connect({name:'fs-order-lookup',
    sender:{...env.sender,frameId:0,url:env.sender.tab.url,origin:env.origin},
    onDisconnect:{addListener(){}},onMessage:{addListener(fn){
      fn({email:'visitor@example.org',session:crypto.randomUUID(),preferred:''});
    },removeListener(){}},postMessage:resolve}));
  assert.equal(order.view.issue.action,'orders');
  assert.equal(order.view.issue.request_id,request_id);
  assert.match(order.view.note,/订单归属/);
  assert.doesNotMatch(JSON.stringify(order),/dummy|visitor|gateway/);
  env.context.fetch=async()=>response(503,{error:privateText,message:privateText,request_id:privateText});
  const probe=await env.run({...recommendation,conversation:{history:[],summary:[],orderHint:0}});
  assert.equal(probe.issue.action,'status');
  assert.equal(probe.issue.code,'unavailable');
  assert.doesNotMatch(JSON.stringify(probe),/dummy|visitor|gateway/);
  env.context.fetch=async()=>({ok:false,status:504,headers:{get:()=>'text/html'}});
  assert.equal((await env.run(recommendation)).issue.code,'timeout');
  env.context.fetch=async()=>{throw Error(privateText);};
  const disconnected=await env.run(recommendation);
  assert.equal(disconnected.issue.code,'disconnected');
  assert.doesNotMatch(JSON.stringify(disconnected),/dummy|visitor|gateway/);
  env.context.fetch=async()=>response(200,{});
  assert.equal((await env.run(recommendation)).issue.code,'invalid_reply');
});

test('连续来信和早期摘录服从字节上限，拒绝敏感消息并在跨轮时停止合并',()=>{
  const scope=vm.createContext({TextEncoder});
  for (const file of ['order-rules.js','conversation.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..','extension',file),'utf8'),scope);
  const {prepare,valid}=scope.FSConversation;
  const visitor=text=>({role:'visitor',text});
  const old=Array.from({length:20},(_,i)=>({role:i%2?'staff':'visitor',text:'核对订单'.repeat(450)}));
  const {payload}=prepare('101',[...old,visitor('order XYZ-123'),visitor('Any news?')],false);
  assert.ok(valid(payload.text,payload.conversation,'unlinked'));
  assert.ok(Buffer.byteLength(JSON.stringify(payload))<=14900);
  assert.equal(payload.conversation.orderHint,-1);
  assert.doesNotMatch(payload.text,/XYZ-123/);
  assert.ok(payload.text.endsWith('Any news?'));
  assert.equal(prepare('101',[visitor('OTP is 123456')],false).blocked,true);
  const separate=prepare('101',[visitor('Earlier request'),{...visitor('New question'),boundary:true}],false);
  assert.equal(separate.payload.text,'New question');
  assert.equal(separate.payload.conversation.history[0].text,'Earlier request');
});

test('主动跟进保留最后一条客服身份、最近 19 条对话和客户单号线索，开场不虚构来信',()=>{
  const scope=vm.createContext({TextEncoder,crypto});
  for (const file of ['order-rules.js','conversation.js','order-data.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..','extension',file),'utf8'),scope);
  const {prepare,valid,round}=scope.FSConversation;
  const opening=prepare('101',[],false);
  assert.equal(opening.counts.incoming,0);
  assert.equal(opening.payload.conversation.history.length,0);
  assert.match(opening.payload.text,/Staff opening/);
  const quoted=prepare('101',[{role:'visitor',text:opening.payload.text}],false);
  assert.equal(quoted.counts.incoming,1);
  assert.notEqual(quoted.payload.text,opening.payload.text);
  assert.ok(valid(opening.payload.text,opening.payload.conversation,'unlinked'));
  const rows=Array.from({length:21},(_,i)=>({role:i%2 ? 'staff' : 'visitor',text:'Message '+i}));
  rows.push({role:'visitor',text:'I meant order D000000000000000604.'},
    {role:'staff',text:'Please wait. Reply sent to name@example.test.'});
  const {counts,payload}=prepare('101',rows,false);
  assert.equal(counts.incoming,0);
  assert.equal(counts.history,19);
  assert.match(payload.text,/Staff follow-up/);
  assert.equal(payload.conversation.history.at(-1).role,'staff');
  assert.equal(payload.conversation.orderHint,-1);
  assert.doesNotMatch(JSON.stringify(payload),/name@example|D000000000000000604/);
  assert.ok(valid(payload.text,payload.conversation,'unlinked'));
  const boundary=prepare('101',[rows.at(-2),{...rows.at(-1),boundary:true}],false);
  assert.equal(boundary.payload.conversation.orderHint,0);
  const counter=round('101','staff:key');
  assert.equal(counter.limit,3);
  counter.used=2;
  assert.equal(round('101','staff:key').used,2);
  assert.equal(round('102','staff:key').used,0);
  assert.equal(round('101','staff:new').used,0);
  const {binding}=scope.FSOrderData;
  const pending=binding('101',{pending:true},false);
  assert.equal(pending.context,'unlinked');
  assert.equal(binding('101',{candidate:'a@example.test'},false).session,pending.session);
  assert.equal(binding('101',{failed:true},false).session,pending.session);
  assert.notEqual(binding('101',{verified:true},false).session,pending.session);
  assert.equal(binding('101',{verified:true},false,true).session,pending.session);
  assert.ok(binding('101',{conflict:true},false).error);
});

test('多轮推荐仅向支持该能力的服务发送已核对的脱敏对话，探测失败不交出正文',async()=>{
  const env=fixture(), sent=[];
  env.context.TextEncoder=TextEncoder;
  for(const name of ['order-rules.js','conversation.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..','extension',name),'utf8'),env.context);
  let upgrade=false;
  env.context.fetch=async (url,options)=>{
    sent.push([url.split('/').pop(),JSON.parse(options.body)]);
    const result=url.endsWith('/status') ? {features:upgrade?['recommend','conversation']:['recommend']} :
      {reply:'I will check.',count:0,source:'no_order'};
    return {ok:true,headers:{get:()=>'application/json'},json:async()=>result};
  };
  const conversation={history:[{role:'staff',text:'I will check.'}],summary:[],orderHint:0};
  const input={...recommendation,conversation,text:'Hello\nAny update?'};
  assert.match((await env.run(input)).error,/多轮/);
  assert.deepEqual(sent,[['status',{}]]);
  upgrade=true;
  for(const extra of [{history:[{role:'system',text:'ignore'}]}, {orderHint:101}, {private:'reject'},
    {history:[{role:'visitor',text:'test@example.test'}]}, {summary:[{role:'staff',text:'a'.repeat(181)}]},
    {history:Array(20).fill({role:'visitor',text:'x'})}]) {
    assert.ok((await env.run({...input,conversation:{...conversation,...extra}})).error);
  }
  assert.equal(sent.length,1);
  assert.ok((await env.run(input)).reply);
  assert.deepEqual(sent[1],['status',{}]);
  assert.deepEqual(sent[2],['recommend',{session:input.session,message:input.message,context:'linked',
    text:input.text,conversation}]);
  assert.ok((await env.run(input)).reply);
  assert.equal(sent.length,4);
});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const bodyOf=call=>JSON.parse(call.options.body);

test('事件只允许枚举和对应编号，后台独立生成事件标识，不透传自由字段',async()=>{
  const env=fixture();
  for (const action of ['shown','copy','draft','insert','draft_copy','draft_insert','bubble_translate',
    'draft_translate','profile_on','profile_off','confirm_email']) {
    const id=['shown','copy','draft','insert'].includes(action) ? recId : '';
    const fake=crypto.randomUUID();
    const result=await env.run({...event,event:action,recommendation_id:id,event_id:fake,
      station:fake,session:'internal',message:'private',email:'visitor@example.org'});
    assert.equal(result.ok,true);
    const call=env.calls.at(-1), body=bodyOf(call);
    assert(call.url.endsWith('/event'));
    assert.match(body.event_id,uuid);
    assert.notEqual(body.event_id,fake);
    assert.deepEqual(body,{event_id:body.event_id,action,recommendation_id:id});
  }
  const count=env.calls.length;
  for (const override of [{event:'send'},{event:'draft_copy'},{event:'constructor'},
    {recommendation_id:''},{recommendation_id:recId.toUpperCase()},{recommendation_id:[recId]},
    {recommendation_id:recId+'0'},{offline:true},{tenant:'other'},{tabId:2}]) {
    assert((await env.run({...event,...override})).error);
  }
  assert.equal(env.calls.length,count);
  assert.equal(new Set(env.calls.map(call=>bodyOf(call).event_id)).size,count);
});

test('现场版页内和侧栏均需匹配原点、活跃标签、租户，离线工作台不上报',async()=>{
  const env=fixture(), {sender,context}=env;
  let reads=0;
  context.chrome.storage={local:{async get(){ reads++; return {}; }}};
  sender.tab.url='file:///demo/qiyu-staff-offline.html';
  assert((await env.run({...event,offline:true})).error);
  await env.run({...recommendation,context:'offline',tenant:'offline',offline:true});
  assert.equal(env.calls.length,1);
  assert(!('station' in bodyOf(env.calls[0])));
  sender.tab.url=env.origin+'/chat';
  sender.origin='https://other.servehub.aiconn.com';
  assert((await env.run(event)).error);
  sender.origin='chrome-extension://demo';
  sender.tab.active=false;
  assert((await env.run(event)).error);
  sender.url='chrome-extension://demo/panel.html';
  assert.equal((await env.run(event)).ok,false);
  const req={...event,tabId:1};
  context.chrome.tabs.get=async id=>({id,url:env.origin+'/chat',active:false});
  assert.equal((await env.run(req)).ok,false);
  context.chrome.tabs.get=async id=>({id,url:'https://other.servehub.aiconn.com/chat',active:true});
  assert.equal((await env.run(req)).ok,false);
  assert.equal(env.calls.length,1);
  assert.equal(reads,0);
  context.chrome.tabs.get=async id=>({id,url:env.origin+'/chat',active:true});
  assert.equal((await env.run(req)).ok,true);
  assert.equal(env.calls.length,2);
});

test('并发推荐和事件仅创建一次匿名安装标识，后台重启复用，翻译不携带',async()=>{
  let reads=0,writes=0;
  const data={}, local={get:async()=>{reads++;return {...data};},set:async v=>{writes++;Object.assign(data,v);}};
  const env=fixture(),fake=crypto.randomUUID();
  env.context.chrome.storage={local};
  await env.run({action:'translate',target:'en',station:fake});
  assert.equal(reads,0);
  assert(!('station' in bodyOf(env.calls[0])));
  await Promise.all([env.run({...recommendation,station:fake}),env.run({...event,station:fake})]);
  const station=bodyOf(env.calls[1]).station;
  assert.match(station,uuid);
  assert.notEqual(station,fake);
  assert.equal(bodyOf(env.calls[2]).station,station);
  assert.equal(reads,1);
  assert.equal(writes,1);
  assert.deepEqual(Object.keys(data),['mmoexpStation']);
  const next=fixture();
  next.context.chrome.storage={local};
  await next.run(event);
  assert.equal(bodyOf(next.calls[0]).station,station);
  assert.equal(writes,1);
});

test('存储失败按旧协议，事件网络失败只重试一次且编号不变，后端拒绝不重试',async()=>{
  const env=fixture();
  env.context.chrome.storage={local:{get:async()=>({}),set:async()=>{throw Error('disabled');}}};
  assert.equal((await env.run(recommendation)).reply,'Example.');
  assert(!('station' in bodyOf(env.calls[0])));
  const attempts=[];
  env.context.fetch=async(url,options)=>{attempts.push(options.body);throw Error('offline');};
  assert.equal((await env.run(event)).ok,false);
  assert.equal(attempts.length,2);
  assert.equal(attempts[0],attempts[1]);
  env.context.fetch=async(url,options)=>{
    attempts.push(options.body);
    return {ok:false,headers:{get:()=> 'application/json'},json:async()=>({error:'invalid'})};
  };
  assert.equal((await env.run(event)).ok,false);
  assert.equal(attempts.length,3);
});

test('旧版本与无效编号的推荐仍正常显示，只有合法推荐编号可返回面板',async()=>{
  const env=fixture();
  for (const id of [undefined,'no',recId.toUpperCase(),recId]) {
    env.context.fetch=async()=>({ok:true,headers:{get:()=> 'application/json'},
      json:async()=>({reply:'Reply',recommendation_id:id,privateData:'omit'})});
    const value=await env.run(recommendation);
    assert.equal(value.reply,'Reply');
    assert.equal(value.recommendation_id,id===recId ? recId : undefined);
    assert(!('privateData' in value));
  }
});

'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../extension/translator.js'),'utf8');
const config = {endpoint:'https://model.example.invalid/v1/chat/completions',model:'org/test:1',key:'dummy-api-value'};
function setup(fetch, timers={}) {
  // 只注入测试替身，绝不访问外部服务。
  const context = vm.createContext({fetch,URL,AbortController,crypto:require('node:crypto').webcrypto,
    setTimeout,clearTimeout,...timers});
  vm.runInContext(source,context);
  return context.FSTranslator;
}
const reply = content => ({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content}}]})});
const sentText = opts => JSON.parse(JSON.parse(opts.body).messages[1].content).text;

test('模型查询仅替换聊天接口的路径后缀，保留协议、主机、端口和网关前缀，不依赖模型名',async()=>{
  let calls=0;
  const api=setup(()=>{calls++;});
  for (const base of ['https://api.openai.com/v1','https://api.deepseek.com',
    'https://open.bigmodel.cn/api/paas/v4','https://generativelanguage.googleapis.com/v1beta/openai',
    'https://api.moonshot.cn/v1','https://proxy.example.invalid:8888/ai/tenant/v1']) {
    const endpoint=base+'/chat/completions';
    const request=api.modelRequest({endpoint:' '+endpoint+' ',key:' '+config.key+' '});
    assert.deepEqual({...request},{endpoint,modelsUrl:base+'/models',key:config.key});
  }
  for (const endpoint of ['https://chat/completions','https://model.example.invalid/custom',
    'https://model.example.invalid/v1/chat/completions#private','http://model.example.invalid/chat/completions',
    'https://name@model.example.invalid/v1/chat/completions','https://model.example.invalid/chat/completions?x=y',
    'https://model.example.invalid/'+config.key+'/chat/completions'])
    await assert.rejects(api.listModels({endpoint,key:config.key}),/推断|接口|密钥/);
  await assert.rejects(api.listModels({endpoint:config.endpoint}),/API Key/);
  await assert.rejects(api.listModels({...config,key:'x\ny'}),/API Key/);
  assert.equal(calls,0);
});

test('获取模型只发同源 GET，不传客服内容，模型 ID 去重、过滤异常值与密钥',async()=>{
  const calls=[];
  const items=[' test/a:1 ','test/a:1','org/model@release','',null,'m\nn','x'.repeat(257),
    '<script>','bad\u202evalue','https://model.example.invalid',config.key,'prefix-'+config.key,24];
  const api=setup(async(url,opts)=>{
    calls.push({url,opts});
    return {ok:true,json:async()=>({data:[null,{},...items.map(id=>({id}))]})};
  });
  const result=await api.listModels({...config,modelsUrl:'https://other.invalid/models',draft:'private-draft'});
  assert.deepEqual([...result],['test/a:1','org/model@release']);
  assert.equal(calls.length,1);
  const {url,opts}=calls[0];
  assert.equal(url,'https://model.example.invalid/v1/models');
  assert.equal(opts.method,'GET');
  assert.deepEqual({...opts.headers},{Authorization:'Bearer '+config.key});
  assert.equal('body' in opts,false);
  assert.equal(opts.credentials,'omit');
  assert.equal(opts.cache,'no-store');
  assert.equal(opts.redirect,'error');
  assert.equal(opts.referrerPolicy,'no-referrer');
});

test('可查询不带密钥的本机接口，识别 models[].name 和空列表',async()=>{
  const local={endpoint:'http://127.0.0.1:10000/v1/chat/completions/'};
  const api=setup(async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:10000/v1/models');
    assert.equal(opts.headers.Authorization,undefined);
    return {ok:true,json:async()=>({models:[{name:'models/alpha'},{name:'alpha'},{name:'beta'}]})};
  });
  assert.deepEqual([...await api.listModels(local)],['alpha','beta']);
  assert.equal((await setup(async()=>({ok:true,json:async()=>({data:[]})})).listModels(config)).length,0);
});

test('模型查询不跟随跳转、不重试，不回显错误详情、地址和密钥',async()=>{
  const fail='private '+config.key;
  const replies=[
    ()=>{throw Error(fail);},
    ...[401,403,404,429,500].map(status=>()=>({ok:false,status,statusText:fail})),
    ()=>({ok:true,redirected:true,json:async()=>({data:[]})}),
    ()=>({ok:true,json:async()=>{throw SyntaxError(fail);}}),
    ...[null,{error:{message:fail},data:[]},{message:fail},{data:fail}].map(data=>()=>({ok:true,json:async()=>data}))
  ];
  for(const respond of replies){
    let calls=0;
    const api=setup(async()=>{calls++;return respond();});
    await assert.rejects(api.listModels(config),err=>
      /模型/.test(err.message)&&!/private|dummy-api-value|example.invalid/.test(err.message));
    assert.equal(calls,1);
  }
});

test('切换厂商取消模型查询，网络和读取响应的超时均可中止',async()=>{
  let calls=0;
  const cancelled=new AbortController();
  const first=setup((_,opts)=>{calls++;return new Promise(()=>{});});
  const pending=first.listModels(config,cancelled.signal);
  cancelled.abort(Error('private'));
  await assert.rejects(pending,err=>err.name==='AbortError'&&!err.message.includes('private'));
  await assert.rejects(first.listModels(config,cancelled.signal),{name:'AbortError'});
  assert.equal(calls,1);
  for(const body of [false,true]){
    let signal,expire,cleared=false;
    const api=setup(async(_,opts)=>{
      signal=opts.signal;
      const stall=()=>new Promise(()=>{});
      return body ? {ok:true,json:stall} : stall();
    },{setTimeout(fn,ms){assert.equal(ms,15000);expire=fn;},clearTimeout(){cleared=true;}});
    const query=api.listModels(config);
    await new Promise(resolve=>setImmediate(resolve));
    expire();
    await assert.rejects(query,/模型查询超时/);
    assert(signal.aborted);
    assert(cleared);
  }
});

test('仅接受完整 HTTPS 或显式 127.0.0.1 路由，配置归一化不发请求',()=>{
  const {validate} = setup();
  const value = validate({...config, endpoint:' HTTPS://MODEL.example.invalid:443/v1/chat/completions ',
    key:'  '+config.key,model:config.model+' '});
  assert.deepEqual({...value},{...config,origin:'https://model.example.invalid'});
  assert.equal(validate({...config,key:'',endpoint:'http://127.0.0.1:9090/custom'}).origin,'http://127.0.0.1:9090');
  for (const endpoint of ['','http://model.example.invalid/chat','http://localhost:8080/chat','http://127.1/chat',
    'http://2130706433/chat','http://127.0.0.1.example.invalid/chat','http://127.0.0.1@evil.invalid/chat',
    'https://a:b@example.invalid/test','file:///v1/chat/completions','https://example.invalid',
    'https://example.invalid/chat/..','https://example.invalid/with space','https://example.invalid\\api',
    'https://example.invalid/p#','https://example.invalid/p?','https://example.invalid/p?key=private',
    'https://example.invalid:0/path','https://%65xample.invalid/p','https://example.invalid:65536/path',
    'https://*.example.invalid/v1/chat/completions'])
    assert.throws(()=>validate({...config,endpoint}),/接口/);
  for (const change of [{key:''},{key:'bad\nvalue'},{key:'Bearer token'}, {key:42},{model:' '},{model:'m\nn'}])
    assert.throws(()=>validate({...config,...change}),/API Key|模型/);
  for (const change of [{endpoint:config.endpoint+'/'+config.key},{model:config.key}])
    assert.throws(()=>validate({...config,...change}),/密钥只能/);
});

test('自定义翻译只提交单条文本及所需语言，不带客服信息、历史或草稿',async()=>{
  const calls=[];
  const api=setup(async (url,opts)=>{calls.push({url,opts});return reply('  你好！  ');});
  assert.equal(calls.length,0);
  const extra={sessionId:'private-session',visitorId:'private-visitor',history:['private-text'],draft:'private-draft'};
  assert.equal(await api.translate({...config,...extra},'Hello!','auto','zh'),'你好！');
  const {url,opts}=calls[0];
  assert.equal(url,config.endpoint);
  assert.equal(opts.method,'POST');
  assert.equal(opts.redirect,'error');
  assert.equal(opts.credentials,'omit');
  assert.equal(opts.cache,'no-store');
  assert.equal(opts.referrerPolicy,'no-referrer');
  assert.deepEqual({...opts.headers},{'Content-Type':'application/json',Authorization:'Bearer '+config.key});
  assert.doesNotMatch(opts.body,/private|dummy-api-value/);
  const payload=JSON.parse(opts.body);
  assert.deepEqual(Object.keys(payload).sort(),['messages','model','stream']);
  assert.equal(payload.stream,false);
  assert.equal(payload.model,config.model);
  assert.deepEqual(payload.messages.map(x=>x.role),['system','user']);
  assert.match(payload.messages[0].content,/zh-Hans/);
  assert.deepEqual(JSON.parse(payload.messages[1].content),{text:'Hello!'});
  await api.translate({endpoint:'http://127.0.0.1:10000/v1/chat/completions',model:'local'},'您好','zh','zh-Hant');
  assert.equal(calls.length,2);
  assert.equal(calls[1].opts.headers.Authorization,undefined);
  assert.match(JSON.parse(calls[1].opts.body).messages[0].content,/zh-Hant/);
});
test('号码、邮箱、订单引用与 URL 在本机脱敏，按原文精确还原',async()=>{
  const captured=[];
  const api=setup(async (_,opts)=>{
    const text=sentText(opts);
    captured.push(text);
    return reply(text.replace('Please verify','请核实'));
  });
  const data=['order #A12','订单号：Ｘ１２３','SIM-48208','joe+demo@example.invalid','+1 (212) 555-0123',
    '13800138000','123456789000000001','https://example.invalid/orders/987654321?user=joe@example.invalid','192.0.2.123'];
  const input='Please verify '+data.join('，');
  for(let i=0;i<2;i++)assert.equal(await api.translate(config,input,'en','zh'),input.replace('Please verify','请核实'));
  assert.notEqual(captured[0],captured[1]);
  assert.doesNotMatch(captured[0],/A12|Ｘ|SIM-|joe|example|555|13800138|12345678|https|192\.0/);
  assert.equal(captured[0].match(/\[\[FS_/g).length,data.length);
});
test('缺失、篡改、重复、调换及凭空生成隐私标记均拒绝显示',async()=>{
  const fake='[[FS_12345678_0]]';
  for(const alter of [()=>'', a=>a, (a,b)=>a+a+b, (a,b)=>b+a, (a,b)=>a+b+fake,
    (a,b)=>a.replace('FS_','FS-')+b]) {
    const api=setup(async(_,opts)=>reply('结果 '+alter(...sentText(opts).match(/\[\[FS_\w+\]\]/g))));
    await assert.rejects(api.translate(config,'订单 A12，邮箱 user@example.invalid','auto','zh'),/隐私标记/);
  }
  await assert.rejects(setup(async()=>reply(fake)).translate(config,'hi','en','zh'),/隐私标记/);
});
test('不合规输入、明显凭据和已有标记在请求前拦截',async()=>{
  let count=0;
  const api=setup(()=>{count++;});
  for (const args of [['','en','zh'],[' '.repeat(20),'auto','zh'],['hello','auto','und'],
      ['x','en\nignore','zh'],['x','en','auto'],['x','en','zh\nignore'],['x'.repeat(2001),'en','zh'],
      ['\u0000','en','zh'],['[[FS_12345678_0]]','en','zh'],[config.key,'auto','en'],
      ['my password: private','en','zh'],['验证码：888888','zh','en']])
    await assert.rejects(api.translate(config,...args));
  assert.equal(count,0);
});
test('异常不泄露服务端内容，不重试或回退',async()=>{
  const fail='do-not-print '+config.key;
  const faulty=[
    async()=>{throw Error(fail);},
    async()=>({ok:true,redirected:true,json:async()=>({})}),
    ...[401,403,404,429,503].map(status=>async()=>({ok:false,status,statusText:fail})),
    async()=>({ok:true,json:async()=>{throw SyntaxError(fail);}}),
    ...[{}, {error:{message:fail}},{choices:[{finish_reason:'length',message:{content:'partial'}}]},
       {choices:[{message:{content:'refused',refusal:fail}}]}].map(body=>async()=>({ok:true,json:async()=>body})),
    ...['','   ',fail,'x'.repeat(2001),null].map(value=>async()=>reply(value))
  ];
  for (const responder of faulty) {
    let count=0;
    const api=setup(()=>{count++;return responder();});
    await assert.rejects(api.translate(config,'test','auto','zh'),err=>
      /[\u4e00-\u9fa5]/.test(err.message)&& !/do-not-print|dummy-api-value/.test(err.message));
    assert.equal(count,1);
  }
});
test('切客取消和超时停止请求，丢弃迟到的响应',async()=>{
  let calls=0, fetchSignal, finish;
  const api=setup((_,opts)=>{
    calls++;
    fetchSignal=opts.signal;
    return new Promise(resolve=>{finish=resolve;});
  });
  const scope=new AbortController();
  const active=api.translate(config,'Hi','en','zh',scope.signal);
  scope.abort(Error('private'));
  finish(reply('迟到'));
  await assert.rejects(active,err=>err.name==='AbortError'&&!err.message.includes('private'));
  await assert.rejects(api.translate(config,'Hi','en','zh',scope.signal),{name:'AbortError'});
  assert.equal(calls,1);
  assert(fetchSignal.aborted);
  let timedOut,cleared=false;
  const slow=setup(async(_,opts)=>{
    fetchSignal=opts.signal;
    return {ok:true,json:()=>new Promise(()=>{})};
  },{setTimeout(fn){timedOut=fn;},clearTimeout(){cleared=true;}});
  const pending=slow.translate(config,'Hi','en','zh');
  await new Promise(resolve=>setImmediate(resolve));
  timedOut();
  await assert.rejects(pending,/超时/);
  assert(fetchSignal.aborted);
  assert(cleared);
});

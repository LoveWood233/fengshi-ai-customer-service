'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const files=['translator','translation-settings'].map(name=>
  fs.readFileSync(require.resolve('../extension/'+name+'.js'),'utf8'));
const first={endpoint:'https://provider.example.invalid:8443/v1/chat/completions',model:'demo/one',key:'fake-first-only'};
const second={endpoint:'https://other.example.invalid/v1/chat/completions',model:'demo/two',key:'fake-second-only'};
const host1='https://provider.example.invalid/*', host2='https://other.example.invalid/*';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const signal=()=>new AbortController().signal;

function setup(document,models,post) {
  const listeners=new Set(), granted=new Set(), requested=[], removed=[], calls=[], localWrites=[];
  const storage={onChanged:{
    addListener:fn=>listeners.add(fn),removeListener:fn=>listeners.delete(fn)
  }};
  for (const area of ['local','session']) {
    const data={};
    storage[area]={
      data,
      async get(key){return key in data ? {[key]:structuredClone(data[key])} : {};},
      async set(items){
        if(area==='local') localWrites.push(structuredClone(items));
        const changes={};
        for(const [key,value] of Object.entries(items)){
          changes[key]={oldValue:data[key],newValue:structuredClone(value)};
          data[key]=structuredClone(value);
        }
        for(const fn of listeners) fn(changes,area);
      },
      async remove(key){
        if(!(key in data)) return;
        const oldValue=data[key];
        delete data[key];
        for(const fn of listeners) fn({[key]:{oldValue}},area);
      }
    };
  }
  const permissions={
    allow:true,
    async request({origins}){
      requested.push([...origins]);
      if (!permissions.allow) return false;
      for (const origin of origins) granted.add(origin);
      return true;
    },
    async remove({origins}){
      removed.push([...origins]);
      for (const origin of origins) granted.delete(origin);
      return true;
    },
    async contains({origins}) {return origins.every(origin=>granted.has(origin));}
  };
  const context=vm.createContext({
    document,chrome:{storage,permissions},URL,AbortController,crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout,
    // 两个生产模块在同一隔离环境运行，唯一的 fetch 是这个本地替身。
    fetch:async(url,options)=>{
      if (options.method==='GET') {
        calls.push({url,method:options.method,headers:{...options.headers},body:options.body,signal:options.signal});
        return models();
      }
      calls.push({url,method:options.method,headers:{...options.headers},body:JSON.parse(options.body),signal:options.signal});
      if(post) return post();
      return {ok:true,json:async()=>({choices:[{message:{content:'模拟译文'},finish_reason:'stop'}]})};
    }
  });
  for (const file of files) vm.runInContext(file,context);
  const api=context.FSTranslation;
  const translate=id=>api.translate(id,'Where do I enter the code?','auto','zh',signal());
  return {api,translate,local:storage.local,session:storage.session,listeners,granted,requested,
    removed,permissions,calls,localWrites};
}

// 只模拟翻译设置对话框，存储、主机授权和翻译请求沿用上面的本地替身。
function modelList(...ids) {
  return {ok:true,json:async()=>({data:ids.map(id=>({id}))})};
}
function settingsDialog(models=()=>modelList('model-a','model-b'),post) {
  let dialog;
  const document={
    body:{append(node){dialog=node;}},
    querySelector:selector=>selector==='dialog.api-settings' ? dialog : null,
    createElement:tag=>({
      tag,children:[],value:'',
      append(...nodes){this.children.push(...nodes);},
      replaceChildren(...nodes){this.children=nodes;},
      setAttribute(name,value){this[name]=value;},
      showModal(){this.open=true;},
      close(){this.open=false;this.onclose();},
      remove(){dialog=null;},
      all(){return [this,...this.children.flatMap(node=>node.all())];}
    })
  };
  const env=setup(document,models,post);
  async function open(){
    env.api.open();
    assert(dialog.open);
    const nodes=dialog.all();
    const byClass=name=>nodes.find(node=>node.className===name);
    const vendor=byClass('api-vendor');
    assert(vendor && vendor.disabled,'读取原配置时不能切换厂商');
    await tick();
    assert.equal(vendor.disabled,false);
    const input=type=>nodes.find(node=>node.tag==='input' && node.type===type);
    const key=input('password'), model=byClass('api-model');
    return {dialog,vendor,endpoint:input('url'),model,key,manual:byClass('api-manual'),
      query:byClass('api-query'),custom:input('text'),summary:byClass('api-current'),
      probe:byClass('api-test'),status:byClass('api-status'),
      apply:nodes.find(node=>node.tag==='button' && node.textContent==='保存并授权'),
      enterKey(value=first.key,inputType='insertFromPaste'){
        key.value=value;
        return key.oninput({inputType});
      },
      choose(id){
        assert(!model.disabled && model.children.some(option=>option.value===id));
        model.value=id;
        model.onchange();
      },
      select(id){
        assert(vendor.children.some(option=>option.value===id));
        vendor.value=id;
        vendor.onchange();
      }};
  }
  return {...env,open};
}

test('密钥位于模型选择框前，选择厂商只填写地址，不预选模型、不授权、不发请求',async()=>{
  const s=settingsDialog();
  const {dialog,vendor,endpoint,model,key,select,apply}=await s.open();
  const nodes=dialog.all();
  assert(nodes.indexOf(endpoint)<nodes.indexOf(key) && nodes.indexOf(key)<nodes.indexOf(model));
  assert.equal(vendor.value,'custom');
  select('openai');
  assert.equal(endpoint.value,'https://api.openai.com/v1/chat/completions');
  key.value=first.key;
  select('deepseek');
  assert.equal(endpoint.value,'https://api.deepseek.com/chat/completions');
  assert.equal(key.value,'');
  for(const option of vendor.children.filter(item=>item.value!=='custom')){
    select(option.value);
    assert.match(endpoint.value,/^https:\/\/[^/]+\/.*chat\/completions$/);
    assert.equal(model.value,'');
    assert(model.disabled && apply.disabled);
  }
  assert.deepEqual(s.requested,[]);
  assert.deepEqual(s.calls,[]);
  assert.deepEqual(s.local.data,{});
  assert.deepEqual(s.session.data,{});
});

test('粘贴密钥后仅获取模型列表，必须手选并保存，重开时显示原模型但不重用密钥',async()=>{
  const s=settingsDialog();
  const form=await s.open();
  form.select('openai');
  const loading=form.enterKey();
  assert(form.query.disabled && form.model.disabled && form.apply.disabled);
  await loading;
  await form.key.onblur({relatedTarget:null});
  assert.equal(s.calls.length,1);
  const [call]=s.calls;
  assert.equal(call.method,'GET');
  assert.equal(call.url,'https://api.openai.com/v1/models');
  assert.equal(call.headers.Authorization,'Bearer '+first.key);
  assert.equal(call.body,undefined);
  assert.deepEqual(form.model.children.map(o=>o.value),['','model-a','model-b']);
  assert.equal(form.model.value,'');
  assert(form.apply.disabled);
  assert.equal(await s.api.info(),null);
  assert.deepEqual(s.session.data,{});
  form.choose('model-b');
  assert(!form.apply.disabled);
  const saved=form.apply.onclick();
  assert(form.vendor.disabled);
  await saved;
  assert(!form.dialog.open);
  assert.equal(form.key.value,'');
  assert.deepEqual([...s.granted],['https://api.openai.com/*']);
  assert.equal((await s.api.info()).model,'model-b');
  const next=await s.open();
  assert.equal(next.vendor.value,'openai');
  assert.equal(next.endpoint.value,form.endpoint.value);
  assert.match(next.summary.textContent,/model-b/);
  assert.equal(next.model.value,'');
  assert.equal(next.key.value,'');
  assert.equal(s.calls.length,1);
});

test('编辑预设地址时转为自定义并清空密钥，按完整路径识别厂商',async()=>{
  const s=settingsDialog();
  const {select,endpoint,vendor,key}=await s.open();
  select('deepseek');
  key.value=first.key;
  endpoint.value='https://api.deepseek.com/other/chat/completions';
  endpoint.oninput();
  assert.equal(vendor.value,'custom');
  assert.equal(key.value,'');
  endpoint.value='https://api.openai.com/v1/chat/completions';
  endpoint.oninput();
  assert.equal(vendor.value,'openai');
  assert.deepEqual(s.requested,[]);
});

test('旧自定义配置可在厂商间切换后恢复，关闭未保存的窗口不改变已授权配置',async()=>{
  const s=settingsDialog();
  await s.api.save(first);
  const original=await s.api.info();
  const {dialog,vendor,endpoint,model,key,select,summary}=await s.open();
  assert.equal(vendor.value,'custom');
  assert.equal(endpoint.value,first.endpoint);
  assert(summary.textContent.includes(first.model));
  select('deepseek');
  key.value=second.key;
  select('custom');
  assert.equal(endpoint.value,first.endpoint);
  assert.equal(model.value,'');
  assert.equal(key.value,'');
  select('openai');
  dialog.close();
  assert.deepEqual(await s.api.info(),original);
  assert.deepEqual(s.requested,[[host1]]);
  assert.deepEqual(s.removed,[]);
  assert.equal(Object.values(s.session.data)[0].key,first.key);
});

test('逐字输入时不查询，回车或移出后才查询，修改密钥和地址都要重新选择',async()=>{
  const s=settingsDialog();
  const form=await s.open();
  form.select('deepseek');
  await form.enterKey(first.key,'insertText');
  assert.equal(s.calls.length,0);
  let prevented=false;
  await form.key.onkeydown({key:'Enter',preventDefault(){prevented=true;}});
  assert(prevented);
  assert.equal(s.calls[0].url,'https://api.deepseek.com/models');
  form.choose('model-a');
  await form.enterKey(second.key,'insertText');
  assert.equal(form.model.value,'');
  assert(form.model.disabled && form.apply.disabled);
  await form.key.onblur({relatedTarget:null});
  assert.equal(s.calls.length,2);
  assert.equal(s.calls[1].headers.Authorization,'Bearer '+second.key);
  form.choose('model-b');
  form.endpoint.value=first.endpoint;
  form.endpoint.oninput();
  assert.equal(form.key.value,'');
  assert.equal(form.model.value,'');
  assert(form.model.disabled && form.apply.disabled);
});

test('切换厂商时取消旧查询，迟到结果不能覆盖新模型或保留旧授权',async()=>{
  let finish;
  const s=settingsDialog(()=>finish ? modelList('new') : new Promise(resolve=>{finish=resolve;}));
  const form=await s.open();
  form.select('openai');
  const old=form.enterKey();
  await tick();
  assert.equal(s.calls.length,1);
  form.select('deepseek');
  assert.equal(s.calls[0].signal.aborted,true);
  assert.equal(form.key.value,'');
  await form.enterKey(second.key);
  finish(modelList('old'));
  await old;
  await tick();
  assert.deepEqual(form.model.children.map(o=>o.value),['','new']);
  assert.deepEqual([...s.granted],['https://api.deepseek.com/*']);
  form.dialog.close();
  await tick();
  assert.equal(s.granted.size,0);
  assert.equal(await s.api.info(),null);
});

test('拒绝权限不发送密钥，重试返回空列表时可手动指定模型',async()=>{
  const s=settingsDialog(()=>modelList());
  const form=await s.open();
  form.select('openai');
  s.permissions.allow=false;
  await form.enterKey();
  assert.equal(s.calls.length,0);
  assert(form.model.disabled && form.apply.disabled && !form.query.disabled);
  s.permissions.allow=true;
  await form.query.onclick();
  assert.equal(s.calls.length,1);
  assert(form.model.disabled && form.apply.disabled && !form.query.disabled);
  form.manual.onclick();
  assert(form.model.hidden && !form.custom.hidden);
  form.custom.value='manual-model';
  form.custom.oninput();
  assert(!form.apply.disabled);
  await form.apply.onclick();
  assert.equal((await s.api.info()).model,'manual-model');
  assert.equal(s.calls.length,1);
});

test('已有厂商设置下临时查询其他模型后取消，仅释放新增的主机授权',async()=>{
  const s=settingsDialog();
  await s.api.save(first);
  const original=await s.api.info();
  const form=await s.open();
  form.select('openai');
  await form.enterKey(second.key);
  form.choose('model-a');
  form.dialog.close();
  await tick();
  assert.deepEqual(await s.api.info(),original);
  assert.deepEqual([...s.granted],[host1]);
  assert.equal(Object.values(s.session.data)[0].key,first.key);
});

test('本机自定义服务可留空密钥查询，不会请求新的主机权限',async()=>{
  const s=settingsDialog();
  const form=await s.open();
  form.endpoint.value='http://127.0.0.1:12001/v1/chat/completions';
  form.endpoint.oninput();
  assert(!form.query.disabled);
  await form.query.onclick();
  assert.equal(s.calls[0].url,'http://127.0.0.1:12001/v1/models');
  assert.equal(s.calls[0].headers.Authorization,undefined);
  assert.deepEqual(s.requested,[]);
  form.choose('model-b');
  assert(!form.apply.disabled);
});

test('测试接口仅用当前表单和固定短句，未选择模型不可测试，不保存或替换原配置',async()=>{
  const s=settingsDialog();
  await s.api.save(first);
  const saved=await s.api.info(), secrets=structuredClone(s.session.data);
  const f=await s.open();
  assert.equal(f.probe.textContent,'测试接口');
  assert(f.probe.disabled);
  f.select('deepseek');
  await f.enterKey(second.key);
  assert(f.probe.disabled);
  await f.probe.onclick();
  assert.equal(s.calls.length,1);
  f.choose('model-b');
  assert(!f.probe.disabled);
  await f.probe.onclick();
  assert.equal(s.calls.length,2);
  const req=s.calls[1];
  assert.equal(req.method,'POST');
  assert.equal(req.url,'https://api.deepseek.com/chat/completions');
  assert.equal(req.headers.Authorization,'Bearer '+second.key);
  assert.equal(req.body.model,'model-b');
  assert.deepEqual(req.body.messages.map(m=>m.role),['system','user']);
  assert.deepEqual(JSON.parse(req.body.messages[1].content),{text:'你好'});
  assert(!JSON.stringify(req.body).includes(second.key));
  assert(!JSON.stringify(req).includes(first.key));
  assert.match(f.status.textContent,/测试成功/);
  assert(!f.probe.disabled && !f.apply.disabled && f.dialog.open);
  assert.deepEqual(await s.api.info(),saved);
  assert.deepEqual(s.session.data,secrets);
  assert.equal(s.localWrites.length,1);
  f.choose('model-a');
  assert.equal(f.status.textContent,'');
  f.dialog.close();
  await tick();
  assert.deepEqual([...s.granted],[host1]);
});

test('手填模型可直接测试，验证地址与主机授权后才发请求，取消时释放临时授权',async()=>{
  const s=settingsDialog();
  const f=await s.open();
  f.endpoint.value=second.endpoint;
  f.endpoint.oninput();
  await f.enterKey(second.key,'insertText');
  f.manual.onclick();
  assert(f.probe.disabled);
  f.custom.value=second.model;
  f.custom.oninput();
  s.permissions.allow=false;
  await f.probe.onclick();
  assert.match(f.status.textContent,/权限|授权/);
  assert.equal(s.calls.length,0);
  s.permissions.allow=true;
  await f.probe.onclick();
  assert.match(f.status.textContent,/测试成功/);
  assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].url,second.endpoint);
  assert.equal(s.calls[0].body.model,second.model);
  assert.equal(s.calls[0].headers.Authorization,'Bearer '+second.key);
  assert.equal(await s.api.info(),null);
  assert.deepEqual(s.session.data,{});
  f.dialog.close();
  await tick();
  assert.equal(s.granted.size,0);
});

test('测试认证失败、模型不存在或响应不兼容时只显示安全提示，可在原表单重试',async()=>{
  const secret='私密提示'+second.key;
  const failures=[
    [{ok:false,status:401,statusText:secret},/认证|密钥|API Key/],
    [{ok:false,status:404,statusText:secret},/地址|模型/],
    [{ok:true,json:async()=>({error:{message:secret}})},/测试失败/]
  ];
  const s=settingsDialog(undefined,()=>failures[0][0]);
  const f=await s.open();
  f.select('openai');
  await f.enterKey(second.key);
  f.choose('model-b');
  while(failures.length) {
    await f.probe.onclick();
    const [,pattern]=failures.shift();
    assert.match(f.status.textContent,pattern);
    assert.doesNotMatch(f.status.textContent,/私密提示|fake-second-only|测试成功/);
    assert(f.dialog.open && !f.probe.disabled);
    assert.equal(f.model.value,'model-b');
  }
  assert.equal(await s.api.info(),null);
});

test('连续点击仅发一次测试，编辑配置或关闭窗口会取消请求并丢弃迟到结果',async()=>{
  for (const change of [f=>f.choose('model-b'),f=>f.select('openai'),
    f=>f.enterKey(second.key,'insertText'),f=>f.dialog.close()]) {
    let finish;
    const s=settingsDialog(undefined,()=>new Promise(resolve=>{finish=resolve;}));
    const f=await s.open();
    f.select('deepseek');
    await f.enterKey();
    f.choose('model-a');
    const running=f.probe.onclick();
    assert(f.probe.disabled && f.apply.disabled);
    await f.probe.onclick();
    await tick();
    assert.equal(s.calls.length,2);
    change(f);
    assert(s.calls[1].signal.aborted);
    finish({ok:true,json:async()=>({choices:[{message:{content:'Hello'}}]})});
    await running;
    assert.equal(f.status.textContent,'');
    assert.equal(await s.api.info(),null);
    if(f.dialog.open) f.dialog.close();
  }
});

test('保存只授权指定主机，密钥仅进入会话存储，不对外展示或请求模型',async()=>{
  const {api,local,session,requested,calls,localWrites}=setup();
  assert.equal(await api.info(),null);
  const saved=api.save(first);
  assert.deepEqual(requested,[[host1]],'主机授权必须由保存点击直接触发');
  await saved;
  const info=await api.info();
  assert(info.id && info.ready);
  assert.deepEqual({...info},{id:info.id,endpoint:first.endpoint,model:first.model,
    host:'provider.example.invalid:8443',ready:true});
  assert.deepEqual(Object.values(local.data),[{id:info.id,endpoint:first.endpoint,model:first.model}]);
  assert.deepEqual(Object.values(session.data),[{...first,id:info.id}]);
  assert(!JSON.stringify(localWrites).includes(first.key));
  assert.equal(calls.length,0);
});

test('拒绝授权与无效地址不破坏旧配置，禁止通配符和远程 HTTP',async()=>{
  const {api,requested,removed,permissions,session,granted,calls}=setup();
  await api.save(first);
  const original=await api.info();
  permissions.allow=false;
  await assert.rejects(api.save(second),/权限/);
  for(const endpoint of ['http://other.example.invalid/v1/chat/completions','https://*.example.invalid/v1/translate'])
    await assert.rejects(api.save({...second,endpoint}));
  assert.deepEqual(requested,[[host1],[host2]]);
  assert.deepEqual([...granted],[host1]);
  assert.deepEqual(removed,[]);
  assert.deepEqual(await api.info(),original);
  assert.equal(Object.values(session.data)[0].key,first.key);
  assert.equal(calls.length,0);
});

test('明确选择后仅提交当前单条来信或草稿，使用指定模型与密钥',async()=>{
  const {api,translate,calls,local,session}=setup();
  await api.save(first);
  const {id}=await api.info();
  assert.equal(await translate(id),'模拟译文');
  assert.equal(await api.translate(id,'请检查结算页。','zh','en',signal()),'模拟译文');
  assert.equal(calls.length,2);
  for(const {url,headers,body} of calls){
    assert.equal(url,first.endpoint);
    assert.equal(headers.Authorization,'Bearer '+first.key);
    assert.equal(body.model,first.model);
    assert.deepEqual(body.messages.map(item=>item.role),['system','user']);
    assert(!JSON.stringify(body).includes(first.key));
    assert(!JSON.stringify(body).includes(id));
  }
  assert.deepEqual(calls.map(call=>JSON.parse(call.body.messages[1].content)),[
    {text:'Where do I enter the code?'},{text:'请检查结算页。'}
  ]);
  assert.doesNotMatch(JSON.stringify([local.data,session.data]),/结算页|enter the code|模拟译文/);
});

test('切换接口和模型使旧点击失效，不将旧密钥转移到新主机',async()=>{
  const {api,translate,calls,removed,granted,localWrites}=setup();
  await api.save(first);
  const a=await api.info();
  await assert.rejects(api.save({...second,key:''}),/API Key/);
  await api.save(second);
  const b=await api.info();
  assert.notEqual(a.id,b.id);
  assert.deepEqual(removed,[[host1]]);
  assert.deepEqual([...granted],[host2]);
  await assert.rejects(translate(a.id),/配置/);
  assert.equal(calls.length,0);
  await translate(b.id);
  assert.equal(calls[0].url,second.endpoint);
  assert.equal(calls[0].headers.Authorization,'Bearer '+second.key);
  assert(!JSON.stringify(calls).includes(first.key));
  await api.save({...second,model:'demo/three'});
  await assert.rejects(translate(b.id),/配置/);
  assert.deepEqual(removed,[[host1]],'同一主机更换模型不应撤销仍需的权限');
  assert.doesNotMatch(JSON.stringify(localWrites),/fake-first|fake-second/);
});

test('重启丢失会话密钥、地址或模型被改动时，拒绝复用已有凭证',async()=>{
  for (const change of [null,{endpoint:second.endpoint},{model:second.model},{id:'stale'}]) {
    const {api,translate,local,session,calls,granted}=setup();
    await api.save(first);
    const [key]=Object.keys(local.data);
    if (change) await local.set({[key]:{...local.data[key],...change}});
    else await session.remove(Object.keys(session.data)[0]);
    granted.add(host2);
    const info=await api.info();
    assert.equal(info.ready,false);
    assert(!('key' in info));
    await assert.rejects(translate(info.id),/配置/);
    assert.equal(calls.length,0);
  }
});

test('配置标识或会话凭证字段不完整时不显示可用状态',async()=>{
  for(const field of ['id','key']){
    const {api,translate,local,session,calls}=setup();
    await api.save(first);
    const {id}=await api.info();
    delete Object.values(local.data)[0][field];
    delete Object.values(session.data)[0][field];
    assert.equal((await api.info()).ready,false);
    await assert.rejects(translate(id),/配置/);
    assert.equal(calls.length,0);
  }
});

test('未授权、已取消或已清除时不发请求，清除时撤销主机权限',async()=>{
  const {api,translate,granted,local,session,removed,calls}=setup();
  await assert.rejects(translate('missing'),/配置/);
  await api.save(first);
  const {id}=await api.info();
  granted.clear();
  assert.equal((await api.info()).ready,false,'撤销主机权限后，草稿页应提示重新配置');
  await assert.rejects(translate(id),/授权/);
  granted.add(host1);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(api.translate(id,'Hi','en','zh',controller.signal),{name:'AbortError'});
  await api.clear();
  assert.deepEqual(local.data,{});
  assert.deepEqual(session.data,{});
  assert.equal(await api.info(),null);
  assert.deepEqual(removed,[[host1]]);
  assert.equal(granted.size,0);
  await assert.rejects(translate(id),/配置/);
  assert.equal(calls.length,0);
});

test('本机无密钥接口使用既有回环权限，不额外授权，不发送认证头',async()=>{
  const {api,translate,requested,removed,calls}=setup();
  await api.save({endpoint:'http://127.0.0.1:4000/v1/chat/completions',model:'offline',key:''});
  const info=await api.info();
  assert(info.ready);
  await translate(info.id);
  assert.equal(calls[0].headers.Authorization,undefined);
  await api.clear();
  assert.deepEqual(requested,[]);
  assert.deepEqual(removed,[]);
});

test('配置观察者不暴露密钥，关闭后不再接收更新',async()=>{
  const {api,listeners}=setup();
  const changes=[];
  const unwatch=api.observe(value=>changes.push(value));
  await tick();
  assert.deepEqual(changes,[null]);
  await api.save(first);
  await tick();
  assert.equal(changes.at(-1).ready,true);
  assert(!JSON.stringify(changes).includes(first.key));
  unwatch();
  assert.equal(listeners.size,0);
  const count=changes.length;
  await api.clear();
  await tick();
  assert.equal(changes.length,count);
});

test('写入会话或本地存储失败时保留旧配置，只撤销新主机授权',async()=>{
  for (const area of ['session','local']) {
    const s=setup();
    await s.api.save(first);
    const info=await s.api.info();
    const prior=structuredClone(s.session.data);
    s[area].set=async()=>{throw Error('private storage failure');};
    await assert.rejects(s.api.save(second),err=>/保存/.test(err.message)&&!err.message.includes('private'));
    assert.deepEqual(await s.api.info(),info);
    assert.deepEqual(s.session.data,prior);
    assert.deepEqual([...s.granted],[host1]);
    assert.deepEqual(s.removed,[[host2]]);
    assert.equal(s.calls.length,0);
    await s.translate(info.id);
    assert.equal(s.calls[0].url,first.endpoint);
    assert.equal(s.calls[0].headers.Authorization,'Bearer '+first.key);
  }
});

test('首次保存失败不遗留凭证，原主机更换模型失败不撤销旧授权',async()=>{
  const fail=async()=>{throw Error('storage');};
  const fresh=setup();
  fresh.local.set=fail;
  await assert.rejects(fresh.api.save(first),/保存/);
  assert.equal(await fresh.api.info(),null);
  assert.deepEqual(fresh.session.data,{});
  assert.equal(fresh.granted.size,0);
  const existing=setup();
  await existing.api.save(first);
  const info=await existing.api.info();
  existing.local.set=fail;
  await assert.rejects(existing.api.save({...first,model:second.model,key:second.key}),/保存/);
  assert.deepEqual(existing.removed,[]);
  assert.deepEqual(await existing.api.info(),info);
  await existing.translate(info.id);
  assert.equal(existing.calls[0].headers.Authorization,'Bearer '+first.key);
});

test('检查权限期间清除或切换配置，旧请求在调用模型前再次核验并停止',async()=>{
  for (const change of ['clear','switch','restart']) {
    const {api,translate,permissions,session,calls}=setup();
    await api.save(first);
    const {id}=await api.info();
    let release;
    permissions.contains=()=>new Promise(resolve=>{release=resolve;});
    const pending=translate(id);
    await tick();
    assert.equal(typeof release,'function');
    if (change==='clear') await api.clear();
    else if (change==='switch') await api.save(second);
    else await session.remove(Object.keys(session.data)[0]);
    release(true);
    await assert.rejects(pending,/配置/);
    assert.equal(calls.length,0);
  }
});

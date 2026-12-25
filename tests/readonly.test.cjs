'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../extension/readonly.js'),'utf8');

// 仅模拟扩展面板自身的 DOM。没有七鱼编辑器、存储、网络或系统剪贴板。
class Node {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.style = {};
    this.value = '';
  }
  get options() { return this.children; }
  get isConnected() { return this.tag === 'root' || !!this.parent?.isConnected; }
  getClientRects() { return this.isConnected ? [{}] : []; }
  getBoundingClientRect() { return {top:0,left:0,width:340,bottom:600}; }
  focus() { this.onfocus?.(); }
  setAttribute(key,value) { this.attrs[key] = value; }
  removeAttribute(key) { delete this.attrs[key]; }
  append(...children) {
    for (const item of children) {
      if (typeof item === 'string') this.textContent += item;
      else { item.parent = this; this.children.push(item); }
    }
  }
  prepend(item) { this.append(item); }
  replaceChildren(...items) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.textContent = '';
    this.append(...items);
  }
  all() { return [this,...this.children.flatMap(child=>child.all())]; }
}

function setup(dispatch,provider,config={},business=false) {
  const root = new Node('root'), selection = [], writes = [], commands = [];
  let notify, version = 0;
  const scope = {
    AbortController,
    FSTranslation:provider,
    document: {
      createElement: tag=>new Node(tag), createElementNS: (_,tag)=>new Node(tag),
      getSelection: ()=>({selectAllChildren:node=>selection.push(node)})
    },
    navigator: {clipboard:{writeText:async text=>{ writes.push(text); throw Error('blocked'); }}},
    FSDevice: {
      detect:async ()=>'en',
      templates:code=>[{text:'reply-'+code,zh:'示例回复',tone:'示例'}],
      translate:async ()=>'本机译文'
    }
  };
  if (business) {
    for (const file of ['mmoexp.js','business.js'])
      vm.runInNewContext(require('node:fs').readFileSync(require.resolve('../extension/'+file),'utf8'),scope);
  }
  vm.runInNewContext(source,scope);
  const destroy = scope.FSReadonly.mount(root,config,send=>{
    notify = send;
    return {close(){},dispatch(cmd) {
      commands.push({...cmd});
      return dispatch ? dispatch(cmd) : {ok:cmd.type==='check' && cmd.version===version};
    }};
  });
  const find = predicate=>root.all().find(predicate);
  return {
    destroy,selection,writes,scope,find,notify,commands,
    field:()=>find(node=>node.attrs['aria-label']==='中文草稿'),
    draftButton:text=>find(node=>node.className==='draft').all().find(node=>node.tag==='button' && node.textContent===text),
    output:()=>find(node=>node.className==='output'),
    button:text=>find(node=>node.tag==='button' && (node.textContent===text || node.attrs['aria-label']===text)),
    async snapshot(status='ready',extra={}) {
      const text = status==='ready' ? 'Where is my order?' : '';
      notify({type:'snapshot',version:++version,data:{status,text,...extra}});
      await new Promise(resolve=>setImmediate(resolve));
    }
  };
}

function translationProvider() {
  let notify;
  const provider = {
    current:null,checks:0,opened:0,calls:[],
    observe(fn) { notify=fn; fn(provider.current); return ()=>{notify=null;}; },
    publish(value) { provider.current=value; notify?.(value); },
    async info() { provider.checks++; return provider.current; },
    open() { provider.opened++; },
    async translate(id,text,from,to,signal) {
      provider.calls.push({id,text,from,to,signal});
      return 'Your order has shipped.';
    }
  };
  return provider;
}

const service = {ready:true,id:'configured',host:'example.test',model:'sample'};

const bubble = (token,text='Hello',serviceId=service.id)=>({type:'bubbleTranslate',token,text,serviceId});
const flush = ()=>new Promise(resolve=>setImmediate(resolve));

test('气泡只同步服务标识和主机，点击后只翻译该句，保留右侧最新来信与草稿',async ()=>{
  const provider = translationProvider(), s = setup(()=>({ok:true}),provider,{bubbles:true});
  await s.snapshot();
  provider.publish(service);
  assert.equal(s.commands.length,1);
  assert.deepEqual(structuredClone(s.commands[0]),{type:'bubbleService',service:{id:service.id,host:service.host}});
  assert.equal(provider.calls.length,0);
  s.button('草稿翻译').onclick();
  s.field().value = '手写草稿';
  const latest = s.find(node=>node.className==='translated');
  assert.equal(latest.textContent,'本机译文');
  s.notify(bubble(1,'An earlier message'));
  await flush();
  assert.deepEqual(provider.calls.map(({signal,...args})=>args),[
    {id:service.id,text:'An earlier message',from:'auto',to:'zh'}
  ]);
  assert.deepEqual(s.commands.slice(1),[
    {type:'bubbleCheck',token:1},{type:'bubbleResult',token:1,text:'Your order has shipped.'}
  ]);
  assert.equal(s.find(node=>node.className==='translated'),latest);
  assert.equal(latest.textContent,'本机译文');
  assert.equal(s.field().value,'手写草稿');
  assert.deepEqual(s.writes,[]);
  provider.publish({...service,ready:false});
  assert.deepEqual(s.commands.at(-1),{type:'bubbleService',service:null});
  s.destroy();
});

test('禁用气泡、服务不匹配或会话校验未通过时不调用 API，等待校验时可以取消',async ()=>{
  const provider = translationProvider();
  provider.current = service;
  const disabled = setup(()=>({ok:true}),provider);
  await disabled.snapshot();
  disabled.notify(bubble(1));
  await flush();
  assert.deepEqual(disabled.commands,[]);
  disabled.destroy();
  let approve;
  const s = setup(cmd=>{
    if (cmd.type!=='bubbleCheck') return {ok:true};
    if (cmd.token===3) return new Promise(resolve=>{approve=resolve;});
    return {ok:false};
  },provider,{bubbles:true,offline:true});
  await s.snapshot();
  assert.equal(s.commands[0].type,'bubbleService');
  s.notify(bubble(1,'Hello','previous'));
  s.notify(bubble(2));
  s.notify(bubble(3));
  await flush();
  assert.deepEqual(s.commands.filter(c=>c.type==='bubbleCheck').map(c=>c.token),[2,3]);
  assert.ok(s.commands.some(c=>c.type==='bubbleResult' && c.token===2 && c.error && !c.text));
  s.notify({type:'bubbleCancel',token:3});
  approve({ok:true});
  await flush();
  assert.equal(provider.calls.length,0);
  assert.ok(!s.commands.some(c=>c.type==='bubbleResult' && c.token===3));
  s.destroy();
});

test('气泡并发请求互相独立，重复点击不重发，取消、换配置和关闭后丢弃迟到结果',async ()=>{
  const provider = translationProvider(), jobs = [];
  provider.translate = (id,text,from,to,signal)=>new Promise(done=>jobs.push({signal,done}));
  const s = setup(()=>({ok:true}),provider,{bubbles:true});
  await s.snapshot();
  provider.publish(service);
  s.notify(bubble(1));
  s.notify(bubble(1));
  s.notify(bubble(2,'Thanks'));
  await flush();
  assert.equal(jobs.length,2);
  s.notify({type:'bubbleCancel',token:1});
  assert.equal(jobs[0].signal.aborted,true);
  assert.equal(jobs[1].signal.aborted,false);
  jobs[1].done('谢谢');
  jobs[0].done('已取消');
  await flush();
  s.notify(bubble(3));
  await flush();
  provider.publish({...service,id:'replacement'});
  assert.equal(jobs[2].signal.aborted,true);
  jobs[2].done('旧配置译文');
  s.notify(bubble(4,'Hello','replacement'));
  await flush();
  s.destroy();
  assert.equal(jobs[3].signal.aborted,true);
  jobs[3].done('关闭后译文');
  await flush();
  assert.deepEqual(s.commands.filter(c=>c.type==='bubbleResult'),[
    {type:'bubbleResult',token:2,text:'谢谢'}
  ]);
});

test('草稿页保留浏览器翻译，未配置或授权失效时点击 API 翻译优先打开设置，保存不会自动发出草稿',async ()=>{
  const provider = translationProvider(), s = setup(undefined,provider);
  s.scope.FSDevice.detect = async ()=>'und';
  await s.snapshot();
  s.button('草稿翻译').onclick();
  assert.ok(s.draftButton('浏览器翻译'));
  assert.equal(s.draftButton('本机 AI 翻译'),undefined);
  const api = s.draftButton('API 翻译');
  assert.ok(!api.hidden);
  await api.onclick();
  assert.equal(provider.opened,1);
  s.field().value = '已发货';
  provider.publish(service);
  assert.equal(provider.calls.length,0);
  assert.equal(s.field().value,'已发货');
  // 设置监听器仍显示可用，但实际主机授权已失效。
  provider.current = {...service,ready:false};
  await api.onclick();
  assert.equal(provider.opened,2);
  assert.equal(provider.checks,2);
  assert.equal(provider.calls.length,0);
  assert.equal(s.commands.length,0);
  assert.equal(api.disabled,false);
});

test('草稿 API 翻译按点击时的配置和语言提交，复制与填入使用译文，编辑或切换后旧按钮失效',async ()=>{
  const provider = translationProvider(), s = setup(()=>({ok:true}),provider);
  await s.snapshot('ready',{canFill:true});
  s.button('草稿翻译').onclick();
  s.field().value = '  已发货  ';
  provider.current = service;
  const api = s.draftButton('API 翻译');
  await api.onclick();
  assert.equal(provider.opened,0);
  assert.deepEqual(provider.calls.map(({signal,...args})=>args),[
    {id:'configured',text:'已发货',from:'zh',to:'en'}
  ]);
  const actions = ()=>s.output().all().find(node=>node.className==='actions').children;
  assert.deepEqual(actions().map(b=>b.attrs['aria-label']),['复制回复','填入输入框']);
  const [copy,insert] = actions();
  await copy.onclick();
  assert.deepEqual(s.writes,['Your order has shipped.']);
  await insert.onclick();
  assert.deepEqual(s.commands.slice(-2),[{type:'check',version:1},
    {type:'fillReply',version:1,text:'Your order has shipped.'}]);
  assert.match(s.find(node=>node.className==='feedback').textContent,/未发送/);
  s.field().value = '正在备货';
  s.field().oninput();
  assert.equal(s.output().children.length,0);
  await insert.onclick();
  await api.onclick();
  const second = actions()[1];
  await s.snapshot('ready',{canFill:true,text:'下一位访客'});
  await second.onclick();
  assert.equal(s.commands.filter(cmd=>cmd.type==='fillReply').length,1);
});

test('重复点击仅核对一次 API 配置，切换期间迟到的未配置结果不弹窗',async ()=>{
  const provider = translationProvider(), s = setup(undefined,provider);
  let resolve;
  provider.info = ()=>{provider.checks++;return new Promise(done=>{resolve=done;});};
  await s.snapshot();
  const api = s.draftButton('API 翻译');
  s.field().value = '正在核实';
  const first = api.onclick(), second = api.onclick();
  assert.equal(provider.checks,1);
  await s.snapshot('hidden');
  resolve(null);
  await Promise.all([first,second]);
  assert.equal(provider.opened,0);
  assert.equal(provider.calls.length,0);
});

test('API 翻译中更改配置会取消请求，后到译文不可填入',async ()=>{
  const provider = translationProvider(), s = setup(undefined,provider);
  provider.publish(service);
  let finish, signal;
  provider.translate = (id,text,from,to,token)=>{
    signal = token;
    return new Promise(resolve=>{finish=resolve;});
  };
  await s.snapshot('ready',{canFill:true});
  s.field().value = '正在核实';
  const api = s.draftButton('API 翻译'), converting = api.onclick();
  await new Promise(resolve=>setImmediate(resolve));
  provider.publish({...service,id:'replacement'});
  assert.equal(signal.aborted,true);
  finish('Stale result');
  await converting;
  assert.equal(s.output().children.length,0);
  assert.equal(api.disabled,false);
  assert.equal(s.field().value,'正在核实');
});

test('离线草稿翻译也展示复制和填入，无法核实会话时禁止填入',async ()=>{
  const s = setup(undefined,translationProvider(),{offline:true});
  await s.snapshot();
  s.field().value = '示例回复';
  await s.draftButton('离线翻译').onclick();
  const actions = s.output().all().find(node=>node.className==='actions').children;
  assert.deepEqual(actions.map(b=>b.attrs['aria-label']),['复制回复','填入输入框']);
  assert.equal(actions[1].attrs['aria-disabled'],'true');
  await actions[1].onclick();
  assert.ok(!s.commands.some(cmd=>cmd.type==='fillReply'));
});

test('切回原消息只复用已完成的译文，按钮绑定新快照，换密钥或换客户不复用',async ()=>{
  const provider = translationProvider();
  provider.current = service;
  const s = setup(()=>({ok:true}),provider);
  await s.snapshot('ready',{canFill:true});
  await s.button('API 翻译').onclick();
  s.button('草稿翻译').onclick();
  s.field().value = '手写草稿';
  await s.draftButton('API 翻译').onclick();
  const insert = ()=>s.output().all().find(n=>n.attrs['aria-label']==='填入输入框');
  const original = insert();
  await s.snapshot('hidden');
  await s.snapshot('ready',{canFill:true,resumed:true});
  assert.equal(provider.calls.length,2);
  assert.equal(s.find(n=>n.className==='phrase-label')?.textContent,'API 译文');
  assert.ok(s.output().all().some(n=>n.textContent==='Your order has shipped.'));
  await original.onclick();
  await insert().onclick();
  assert.deepEqual(s.commands.filter(c=>c.type==='fillReply').map(c=>c.version),[3]);
  await s.snapshot('hidden');
  provider.publish({...service,id:'new'});
  await s.snapshot('ready',{resumed:true});
  assert.equal(s.field().value,'手写草稿');
  assert.equal(s.output().children.length,0);
  assert.notEqual(s.find(n=>n.className==='phrase-label')?.textContent,'API 译文');
  await s.snapshot('hidden');
  await s.snapshot('ready');
  assert.equal(s.field().value,'');
  assert.equal(provider.calls.length,2);
  s.destroy();
});

test('同一来信切回后保留本机生成内容，更新来信时清除旧建议与译文',async ()=>{
  const s = setup();
  let calls = 0;
  s.scope.FSLocalAI = {async analyze(){
    calls++;
    return {language:'en',translation:'原来信译文',replies:[{text:'First reply',zh:'原建议',tone:'简洁'}]};
  }};
  await s.snapshot();
  await s.button('本机 AI 生成').onclick();
  await s.snapshot('hidden');
  await s.snapshot('ready',{resumed:true});
  assert.ok(s.find(n=>n.textContent==='First reply'));
  assert.equal(s.find(n=>n.className==='translated').textContent,'原来信译文');
  await s.snapshot('ready',{updated:true,text:'Another question'});
  assert.equal(s.find(n=>n.textContent==='First reply'),undefined);
  assert.equal(calls,1);
  s.destroy();
});

test('同一会话切回标签后恢复草稿、所选语言和工具，换客户即使来信相同也不带入',async ()=>{
  const s = setup();
  await s.snapshot();
  const lang = s.find(node=>node.tag==='select');
  lang.value = 'ja';
  await lang.onchange();
  s.button('草稿翻译').onclick();
  s.field().value = '手写回复';
  await s.snapshot('hidden');
  assert.equal(s.field(),undefined);
  assert.equal(s.find(node=>node.className==='original'),undefined);
  s.notify({type:'snapshot',version:1,data:{status:'ready',text:'过期快照'}});
  assert.equal(s.find(node=>node.className==='original'),undefined);
  await s.snapshot('ready',{resumed:true});
  assert.equal(s.field().value,'手写回复');
  assert.equal(s.find(node=>node.tag==='select').value,'ja');
  assert.equal(s.button('草稿翻译').attrs['aria-pressed'],'true');
  await s.snapshot('hidden');
  await s.snapshot();
  assert.equal(s.field().value,'');
  assert.equal(s.button('推荐回复').attrs['aria-pressed'],'true');
  s.field().value = '上一个会话';
  s.notify({type:'snapshot',version:7,data:{status:'ready',text:'Where is my order?',resumed:true}});
  assert.equal(s.field().value,'');
  s.destroy();
  assert.equal(s.field(),undefined);
});

test('隐藏时中止翻译，恢复后有新来信则提示复核，无法确认时丢弃草稿',async ()=>{
  const s = setup();
  await s.snapshot();
  s.button('草稿翻译').onclick();
  s.field().value = '草稿';
  let finish, signal;
  const translate = s.scope.FSDevice.translate;
  s.scope.FSDevice.translate = (text,from,to,token)=>{
    // 恢复时新来信也会触发翻译，只有草稿请求需要延迟完成。
    if (from!=='zh') return translate(text,from,to,token);
    signal = token;
    return new Promise(resolve=>{ finish = resolve; });
  };
  const converting = s.button('浏览器翻译').onclick();
  await s.snapshot('hidden');
  assert.equal(signal.aborted,true);
  await s.snapshot('ready',{sameSession:true,text:'I have not received my package yet.'});
  finish('过期译文');
  await converting;
  assert.equal(s.field().value,'草稿');
  assert.match(s.find(node=>node.className==='muted draft-origin').textContent,/核对/);
  assert.equal(s.find(node=>node.textContent==='过期译文'),undefined);
  await s.snapshot('hidden');
  await s.snapshot('waiting');
  await s.snapshot('ready',{resumed:true});
  assert.equal(s.field().value,'');
});

test('切到其他软件时页面可见，同窗新来信保留手写草稿并提醒复核，旧译文和建议立即失效',async ()=>{
  const s = setup(()=>({ok:true}));
  s.scope.FSDevice.templates = (code,text)=>[{text:'reply-'+text,zh:'示例回复',tone:'示例'}];
  await s.snapshot('ready',{canFill:true,text:'Question A'});
  const earlier = s.button('填入输入框');
  s.button('草稿翻译').onclick();
  s.field().value = '还在核对，请稍候';
  await s.draftButton('浏览器翻译').onclick();
  const insert = s.output().all().find(node=>node.attrs['aria-label']==='填入输入框');
  assert.ok(insert);
  // 窗口失焦不一定触发 visibilitychange。面板直接收到 live.js 的同会话更新。
  await s.snapshot('ready',{canFill:true,updated:true,text:'Question B'});
  assert.equal(s.field().value,'还在核对，请稍候');
  assert.equal(s.button('草稿翻译').attrs['aria-pressed'],'true');
  assert.match(s.find(node=>node.className==='muted draft-origin').textContent,/核对/);
  assert.equal(s.output().children.length,0);
  assert.equal(s.find(node=>node.textContent==='reply-Question A'),undefined);
  assert.ok(s.find(node=>node.textContent==='reply-Question B'));
  await insert.onclick();
  await earlier.onclick();
  assert.ok(!s.commands.some(cmd=>cmd.type==='fillReply'));
  await s.snapshot('ready',{canFill:true,text:'Question B'});
  assert.equal(s.field().value,'');
  assert.equal(s.button('推荐回复').attrs['aria-pressed'],'true');
  assert.equal(s.find(node=>node.className==='muted draft-origin').textContent,'');
  s.destroy();
});

test('换客户后拒绝迟到的核单参考和聊天记录，当前 FAQ 搜索及草稿只在原消息切回时恢复',async ()=>{
  const prior = {}, text = '模拟结算如何录入优惠码？';
  const current = [{from:'visitor',text,time:'10:30'}];
  const s = setup(cmd=>{
    if (cmd.type==='check') return {ok:true};
    if (cmd.version===1) return new Promise(resolve=>{prior[cmd.type]=resolve;});
    return {ok:true,messages:current,session:{id:'102',verified:true}};
  },undefined,{offline:true},true);
  const brief = ()=>s.find(node=>node.className?.startsWith('business'));
  const search = ()=>s.find(node=>node.className==='faq-search');
  const tick = ()=>new Promise(resolve=>setImmediate(resolve));
  await s.snapshot('ready',{text:'Where is my order?'});
  s.button('聊天记录').onclick();
  await s.snapshot('ready',{text});
  s.button('聊天记录').onclick();
  await tick();
  const old = [{from:'visitor',text:'Where is my order?',time:'10:29'}];
  prior.reference({ok:true,messages:old});
  prior.transcript({ok:true,messages:old,session:{id:'101',verified:true}});
  await tick();
  assert.equal(s.find(node=>node.tag==='code').textContent,'102');
  assert.equal(s.find(node=>node.textContent==='Where is my order?'),undefined);
  assert.equal(brief().className,'business match');
  assert.equal(brief().all().find(node=>node.className==='faq-id').textContent,'C02');
  s.button('推荐回复').onclick();
  s.button('查看适用条件').onclick();
  assert.equal(s.button('业务知识').attrs['aria-pressed'],'true');
  assert.equal(search().value,'C02');
  const entry = s.find(node=>node.className==='faq-results').all();
  const answer = entry.find(node=>node.className==='answer').textContent;
  entry.find(node=>node.textContent==='用作草稿').onclick();
  assert.equal(s.field().value,answer);
  s.button('业务知识').onclick();
  await s.snapshot('hidden');
  assert.equal(search(),undefined);
  await s.snapshot('ready',{text,resumed:true});
  assert.equal(search().value,'C02');
  assert.equal(s.button('业务知识').attrs['aria-pressed'],'true');
  assert.equal(s.field().value,answer);
  await s.snapshot('ready',{text,answered:true});
  assert.equal(brief().children.length,0);
  assert.equal(s.find(node=>node.className==='reply-cards').hidden,true);
  assert.equal(s.commands.some(cmd=>cmd.version===5 && cmd.type==='reference'),false);
  await s.snapshot('ready',{text});
  assert.equal(search().value,'');
  assert.equal(s.field().value,'');
  assert.equal(s.button('推荐回复').attrs['aria-pressed'],'true');
  assert.ok(!s.commands.some(cmd=>cmd.type==='fillReply'));
  assert.deepEqual(s.writes,[]);
  s.destroy();
});

test('剪贴板不可用时只选中当前回复，切换会话后旧按钮和延迟的复制请求均失效',async ()=>{
  const s = setup();
  await s.snapshot();
  const button = s.button('复制回复');
  await button.onclick();
  assert.deepEqual(s.writes,['reply-en']);
  assert.deepEqual(s.selection,[s.find(node=>node.className==='foreign')]);
  let reject;
  s.scope.navigator.clipboard.writeText = ()=>new Promise((_,fail)=>{reject = fail;});
  const copying = button.onclick();
  await new Promise(resolve=>setImmediate(resolve));
  await s.snapshot();
  reject(Error('denied'));
  await copying;
  await button.onclick();
  assert.equal(s.selection.length,1);
  assert.equal(s.selection[0].isConnected,false);
});

test('三个图标可通过悬停或键盘识别，填入采用对客原文，助手草稿使用中文',async ()=>{
  const s = setup(()=>({ok:true}));
  await s.snapshot('ready',{canFill:true});
  const actions = s.find(node=>node.className==='actions').children;
  assert.deepEqual(actions.map(b=>b.attrs['aria-label']),['用作草稿','复制回复','填入输入框']);
  const tooltip = s.find(node=>node.attrs.role==='tooltip');
  tooltip.offsetWidth = 92;
  tooltip.offsetHeight = 28;
  for (const b of actions) {
    assert.equal(b.textContent,'');
    assert.equal(b.children[0].tag,'svg');
    b.getBoundingClientRect = ()=>({left:303,top:6,width:31,bottom:37});
    b.onmouseenter();
    assert.equal(tooltip.textContent,b.attrs['aria-label']);
    assert.equal(tooltip.hidden,false);
    assert.equal(tooltip.style.top,'43px');
    assert.equal(tooltip.style.left,'243px');
    b.onmouseleave();
    assert.equal(tooltip.hidden,true);
    b.onfocus();
    assert.equal(tooltip.hidden,false);
    b.onkeydown({key:'Escape'});
    assert.equal(tooltip.hidden,true);
  }
  await actions[2].onclick();
  assert.deepEqual(s.commands,[{type:'check',version:1},{type:'fillReply',version:1,text:'reply-en'}]);
  assert.match(s.find(node=>node.className==='feedback').textContent,/未发送/);
  await actions[0].onclick();
  assert.equal(s.field().value,'示例回复');
  assert.equal(s.button('草稿翻译').attrs['aria-pressed'],'true');
});

test('只读、手动试用、切换中或不可确认的会话均不可填入，重复点击不重复发指令',async ()=>{
  let checked;
  const s = setup(()=>new Promise(resolve=>{checked=resolve;}));
  for (const data of [{},{manual:true,canFill:true,profile:{enabled:true}}]) {
    await s.snapshot('ready',data);
    assert.equal(s.button('填入输入框').attrs['aria-disabled'],'true');
    await s.button('填入输入框').onclick();
    assert.equal(s.button('自动填客户资料'),undefined);
  }
  assert.equal(s.commands.length,0);
  await s.snapshot('ready',{canFill:true});
  const old = s.button('填入输入框');
  const first = old.onclick();
  await old.onclick();
  await s.snapshot('ready',{canFill:true,text:'下一位访客'});
  checked({ok:true});
  await first;
  await old.onclick();
  assert.deepEqual(s.commands,[{type:'check',version:3}]);
});

test('填入失败展示具体原因，不自动复制或发送',async ()=>{
  const s = setup(cmd=>cmd.type==='check' ? {ok:true} : {error:'输入框已有文字'});
  await s.snapshot('ready',{canFill:true});
  await s.button('填入输入框').onclick();
  assert.equal(s.find(node=>node.className==='feedback').textContent,'输入框已有文字');
  assert.equal(s.commands.length,2);
  assert.equal(s.writes.length,0);
});

test('客户资料开关只遵循当前会话快照，开启前核对，关闭直接撤销，切换后丢弃旧结果',async ()=>{
  let late;
  const s = setup(cmd=>cmd.type==='check' ? {ok:true} : cmd.version===2 ?
    new Promise(resolve=>{late=resolve;}) : {ok:true,enabled:cmd.enabled,fields:cmd.enabled?['邮箱']:[]});
  await s.snapshot('waiting',{profile:{enabled:false}});
  const button = s.button('自动填客户资料');
  assert.equal(button.attrs['aria-checked'],'false');
  assert.match(s.find(node=>node.className==='profile-warning').textContent,/可能自动保存/);
  assert.equal(s.commands.length,0);
  await button.onclick();
  assert.equal(button.attrs['aria-checked'],'true');
  assert.match(s.find(node=>node.className==='profile-status').textContent,/已填入邮箱/);
  await button.onclick();
  assert.equal(button.attrs['aria-checked'],'false');
  assert.deepEqual(s.commands,[{type:'check',version:1},
    {type:'autoProfile',version:1,enabled:true},{type:'autoProfile',version:1,enabled:false}]);
  await s.snapshot('ready',{profile:{enabled:true}});
  const revoking = s.button('自动填客户资料').onclick();
  await s.snapshot('ready',{profile:{enabled:false}});
  late({ok:true,enabled:true,reason:'来自上一会话'});
  await revoking;
  assert.equal(s.button('自动填客户资料').attrs['aria-checked'],'false');
  assert.equal(s.find(node=>node.className==='profile-status').textContent,'');
  await s.snapshot('hidden');
  assert.equal(s.button('自动填客户资料'),undefined);
});

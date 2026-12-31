'use strict';
// 只运行扩展面板代码。工作台、剪贴板、曝光观察器和扩展后台均在内存中模拟。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const id = 'a'.repeat(32);
const flush = ()=>new Promise(resolve=>setImmediate(resolve));

class Element {
  constructor(tag) {
    Object.assign(this,{tag,children:[],attrs:{},dataset:{},textContent:'',value:''});
  }
  setAttribute(key,value) { this.attrs[key]=value; }
  getAttribute(key) { return this.attrs[key]; }
  append(...children) { for (const child of children) { child.parent=this; this.children.push(child); } }
  prepend(...children) { this.append(...children); }
  replaceChildren(...children) {
    for (const child of this.children) child.parent=null;
    this.children=[];
    this.append(...children);
  }
  get isConnected() { return this.tag==='root' || !!this.parent?.isConnected; }
  closest() { return this.hidden ? this : this.parent?.closest(); }
  getClientRects() { return this.isConnected && !this.closest() ? [{}] : []; }
  all() { return [this,...this.children.flatMap(child=>child.all())]; }
  focus() {}
}

function panel(options={}) {
  const root=new Element('root'), events=[], requests=[], document=new EventTarget();
  document.createElement=tag=>new Element(tag);
  document.createElementNS=(_,tag)=>new Element(tag);
  document.getSelection=()=>({selectAllChildren(){}});
  const ref={ok:true,tenant:'demo.servehub.aiconn.com',session:crypto.randomUUID(),
    messageId:'incoming',context:'unlinked',text:'你好',
    prepared:{text:'你好',conversation:{history:[],summary:[],orderHint:0}}};
  let notify,observe,confirmEmail,version=0;
  const runtime={
    getManifest:()=>({background:{service_worker:'site-worker.js'}}),
    async sendMessage(msg) {
      if (msg.action==='event') {
        events.push(msg);
        if (options.eventFailure) throw Error('offline');
        return {ok:true};
      }
      requests.push(msg);
      if (msg.action==='recommend') {
        if (options.stale) ref.messageId='next';
        return {reply:'收到',recommendation_id:options.legacy ? undefined : id};
      }
      if (msg.action==='translate') return options.translateFailure ? {error:'翻译失败'} : {text:'Translated'};
    }
  };
  const scope=vm.createContext({
    document,chrome:{runtime},crypto,AbortController,TextEncoder,setTimeout:()=>0,clearTimeout(){},
    navigator:{clipboard:{writeText:async()=>{if (options.noClipboard) throw Error('blocked');}}},
    IntersectionObserver:class {
      constructor(fn) { observe=ratio=>fn([{isIntersecting:ratio>0,intersectionRatio:ratio}]); }
      observe() {}
      disconnect() {}
    },
    FSOrders:{create(input) {
      confirmEmail=input.confirmEmail;
      return {root:new Element('section'),count:0};
    }}
  });
  for (const file of ['cs.js','readonly.js'])
    vm.runInContext(fs.readFileSync(require.resolve('../extension/'+file),'utf8'),scope);
  const destroy=scope.FSReadonly.mount(root,{bubbles:true,authorized:true,tabId:4,...options.config},send=>{
    notify=send;
    return {close(){},dispatch(cmd) {
      if (cmd.type==='mmoContext') return {...ref};
      if (cmd.type==='bubbleResult' && options.deliver) return options.deliver();
      if (cmd.type==='autoProfile' && options.paused) return {ok:true,enabled:false};
      return {ok:cmd.type!==options.reject,enabled:cmd.enabled};
    }};
  });
  const snapshot=(data={})=>notify({type:'snapshot',version:++version,
    data:{status:'ready',text:ref.text,canFill:true,profile:{enabled:false},...data}});
  snapshot();
  const find=(name,node=root)=>node.all().find(el=>el.className===name || el.attrs['aria-label']===name ||
    el.tag==='button' && el.textContent===name);
  const click=(name,node)=>find(name,node).onclick();
  return {events,requests,notify,document,destroy,snapshot,find,click,
    confirm:()=>confirmEmail(),expose:(ratio=1)=>observe?.(ratio),
    actions:()=>events.map(msg=>msg.event)};
}

test('已核对建议进入可见区域才计展示，隐藏、切页、过期或重复曝光不多计',async()=>{
  const p=panel();
  await p.click('推荐回复');
  await p.click('获取推荐回复');
  p.expose(0);
  p.document.hidden=true;
  p.expose();
  p.document.hidden=false;
  await p.click('草稿翻译');
  p.document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(p.actions(),[]);
  await p.click('推荐回复');
  p.expose();
  p.expose();
  assert.deepEqual(p.actions(),['shown']);
  for (const opts of [{stale:true},{legacy:true},{config:{offline:true}},{config:{authorized:false}},{}]) {
    const other=panel(opts);
    await other.click('推荐回复');
    await other.click('获取推荐回复');
    if (!Object.keys(opts).length) other.snapshot({status:'hidden'});
    other.expose();
    assert.deepEqual(other.actions(),[]);
  }
});

test('复制、用作草稿、填入和推荐译文归同一建议，改写草稿后解除归属',async()=>{
  const p=panel({eventFailure:true});
  await p.click('推荐回复');
  await p.click('获取推荐回复');
  p.expose();
  await p.click('复制回复');
  const picker=p.find('客户语言');
  picker.value='en';
  picker.onchange();
  await flush();
  const translated=p.find('cs-translation-body');
  await p.click('填入输入框',translated);
  await p.click('用作草稿',translated);
  await p.click('使用 MMOEXP 翻译');
  await p.click('填入输入框',p.find('output'));
  await p.click('复制回复',p.find('output'));
  const field=p.find('回复草稿');
  field.value='改写的内容';
  field.oninput();
  await p.click('使用 MMOEXP 翻译');
  await p.click('复制回复',p.find('output'));
  await p.click('填入输入框',p.find('output'));
  assert.deepEqual(p.actions(),['shown','copy','insert','draft','draft_translate','insert','copy',
    'draft_translate','draft_copy','draft_insert']);
  for (const msg of p.events) {
    assert.equal(msg.recommendation_id,msg.event.startsWith('draft_') ? '' : id);
    assert.deepEqual(Object.keys(msg).sort(),['action','event','offline','recommendation_id','requestId','tabId','type']);
    assert.equal(msg.tabId,4);
  }
});

test('剪贴板降级、已有草稿、填入失败与迟到结果不计使用',async()=>{
  const options={noClipboard:true,reject:'fillReply'};
  const p=panel(options);
  await p.click('推荐回复');
  await p.click('获取推荐回复');
  p.expose();
  await p.click('复制回复');
  await p.click('填入输入框');
  p.find('回复草稿').value='保留已有内容';
  await p.click('用作草稿');
  const stale=p.find('填入输入框');
  p.snapshot();
  options.reject='';
  await stale.onclick();
  assert.deepEqual(p.actions(),['shown']);
});

test('默认隐藏自动填资料整行，不影响推荐和草稿入口',async()=>{
  for (const offline of [false,true]) {
    const p=panel({config:{offline}});
    for (const status of ['ready','waiting']) {
      p.snapshot({status,text:status==='ready'?'你好':''});
      assert.equal(p.find('自动填客户资料'),undefined);
      assert.equal(p.find('profile-warning'),undefined);
      assert.equal(p.find('profile-tools'),undefined);
      if (status==='ready') {
        assert.ok(p.find('获取推荐回复'));
        assert.ok(p.find('草稿翻译'));
      }
    }
    assert.deepEqual(p.actions(),[]);
    p.destroy();
  }
});

test('确认邮箱、资料开关、气泡与草稿翻译只统计成功操作，均不带推荐编号',async()=>{
  const options={reject:'confirmOrderEmail',config:{showAutoProfile:true}}, p=panel(options);
  assert.equal(await p.confirm(),false);
  options.reject='autoProfile';
  await p.click('自动填客户资料');
  options.reject='bubbleResult';
  const bubble=token=>p.notify({type:'bubbleTranslate',token,text:'Example',serviceId:'mmoexp'});
  await bubble(1);
  const field=p.find('回复草稿');
  field.value='临时草稿';
  options.translateFailure=true;
  await p.click('使用 MMOEXP 翻译');
  assert.deepEqual(p.actions(),[]);
  options.reject='';
  options.translateFailure=false;
  assert.equal(await p.confirm(),true);
  await p.click('自动填客户资料');
  await p.click('自动填客户资料');
  await bubble(2);
  await p.click('使用 MMOEXP 翻译');
  assert.deepEqual(p.actions(),['confirm_email','profile_on','profile_off','bubble_translate','draft_translate']);
  assert(p.events.every(msg=>msg.recommendation_id===''));
});

test('工作台暂停自动填入、气泡在等待确认时收起，均不算成功',async()=>{
  let resolve;
  const p=panel({config:{showAutoProfile:true},paused:true,deliver:()=>new Promise(done=>{resolve=done;})});
  await p.click('自动填客户资料');
  const job=p.notify({type:'bubbleTranslate',token:1,text:'Example',serviceId:'mmoexp'});
  await flush();
  p.notify({type:'bubbleCancel',token:1});
  resolve({ok:true});
  await job;
  assert.deepEqual(p.actions(),[]);
});

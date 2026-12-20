'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../extension/guard.js'),'utf8');

function setup() {
  const signal = () => ({addListener(fn) { this.emit = fn; }});
  const emitter = () => ({
    addEventListener(type,fn) { this[type] = fn; },
    removeEventListener(type) { delete this[type]; }
  });
  const window = emitter();
  window.top = window;
  const page = 'https://company.example/desk', frame = 'https://staff.example/toolbar';
  const item = {
    ...emitter(),contentWindow:{},isConnected:true,src:frame,
    closest:()=>null,visibility:'visible',
    getBoundingClientRect:()=>({left:0,top:0,width:700,height:600,right:700,bottom:600})
  };
  const frames = [item];
  const runtime = {id:'test',getURL:s=>'chrome-extension://test/'+s,onConnect:signal()};
  const replies = [];
  const port = {
    name:'guard',sender:{id:runtime.id,url:runtime.getURL('panel.html')},
    onMessage:signal(),onDisconnect:signal(),postMessage:m=>replies.push(m.reply),
    disconnect(){ this.closed = true; }
  };
  let changed, tick;
  vm.runInNewContext(source,{
    window, document:{querySelectorAll:()=>frames},location:new URL(page),URL,
    chrome:{runtime},getComputedStyle:el=>el,innerWidth:800,innerHeight:600,
    setInterval:fn=>{ tick = fn; }, clearInterval(){tick = null;},
    MutationObserver:class {
      constructor(fn){ changed = fn; }
      observe(){}
      disconnect(){changed = null;}
    }
  });
  runtime.onConnect.emit(port);
  port.onMessage.emit({type:'bind',seq:1,page,frame,nonce:'challenge'});
  port.onMessage.emit({type:'check',seq:2});
  const identify = extra=>window.message({source:item.contentWindow,origin:new URL(frame).origin,
    data:'challenge',isTrusted:true,...extra});
  return {port,item,frames,identify,replies,tick:()=>tick(),changed:(records=[])=>changed(records)};
}

test('顶层守卫只接受目标来源、随机值与真实消息，校验后才放行',()=>{
  const s = setup();
  s.identify({origin:'https://other.example'});
  s.identify({data:'wrong'});
  s.identify({isTrusted:false});
  assert.deepEqual(s.replies,[1]);
  s.identify();
  assert.deepEqual(s.replies,[1,2]);
  s.item.parentElement = {visibility:'visible',opacity:'0'};
  s.port.onMessage.emit({type:'check',seq:3});
  assert(s.port.closed);
  assert.deepEqual(s.replies,[1,2]);
});

test('初始隐藏、非页面子窗口和重复可见 iframe 不得接通',()=>{
  for (const kind of ['hidden','unknown','duplicate']) {
    const s = setup();
    if (kind === 'hidden') s.item.display = 'none';
    if (kind === 'duplicate') s.frames.push({...s.item,contentWindow:{}});
    s.identify(kind === 'unknown' ? {source:{}} : {});
    assert(s.port.closed);
    assert.deepEqual(s.replies,[1]);
  }
});

test('已绑定工具条被替换、隐藏、重载、切换地址或重复显示均断开',()=>{
  for (const change of [
    s=>{ s.item.contentWindow = {}; s.changed(); },
    s=>{ s.item.isConnected = false; s.changed(); },
    s=>{ s.item.visibility = 'hidden'; s.tick(); },
    s=>{ s.item.load(); },
    s=>{ s.changed([{target:s.item,attributeName:'src'}]); },
    s=>{ s.frames.push({...s.item,contentWindow:{}}); s.changed(); }
  ]) {
    const s = setup();
    s.identify();
    assert.deepEqual(s.replies,[1,2]);
    change(s);
    assert(s.port.closed);
    assert.equal(s.item.load,undefined);
  }
});

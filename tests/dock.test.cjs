'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const source = file=>readFileSync(require.resolve('../extension/'+file),'utf8');
const tenant = 'https://example.servehub.aiconn.com/chat/';
const offline = 'http://127.0.0.1:18769/qiyu-staff-offline.html';
const event = ()=>{
  const handlers = new Set();
  return {addListener:fn=>handlers.add(fn),removeListener:fn=>handlers.delete(fn),
    emit:msg=>[...handlers].map(fn=>fn(msg)),size:()=>handlers.size};
};

test('工具栏对员工端和离线工作台只注入点击的文档，不依赖活动窗口和侧栏',async()=>{
  for (const url of [tenant+'?token=private',offline,'file:///E:/test/qiyu-staff-offline.html']) {
    const calls=[], mounted=[], notices=[];
    const chrome = {
      action:{onClicked:event(),setBadgeText:x=>notices.push(x),setTitle(){}},
      scripting:{executeScript:async opts=>{
        calls.push(opts);
        if (opts.files) return [];
        const window={}; window.top=window;
        const f=vm.runInNewContext('('+opts.func+')',{window,location:new URL(url),
          document:{body:{dataset:{qiyuOffline:'1'}},querySelector:()=>({})},
          FSDock:{attach:(id,page)=>{mounted.push([id,page]);return true;}}});
        return [{documentId:'chosen',frameId:0,result:f(...opts.args)}];
      }}
    };
    const scope=vm.createContext({chrome,URL,importScripts:(...files)=>files.forEach(f=>vm.runInContext(source(f),scope))});
    vm.runInContext(source('worker.js'),scope);
    assert.equal(calls.length,0);
    await chrome.action.onClicked.emit({id:8,windowId:7,url})[0];
    assert.deepEqual(mounted,[[8,url.split('?')[0]]]);
    assert.equal(notices[0].text,'');
    assert.equal(JSON.stringify(calls).includes('private'),false);
    assert.equal(calls.length,3);
    for (const c of calls.slice(1)) {
      assert.equal(c.target.tabId,8);
      assert.equal(c.target.documentIds.join(','),'chosen');
    }
    const orders = url.startsWith(tenant) ? [] : ['order-samples.js','order-data.js'];
    assert.deepEqual([...calls[1].files],['core.js','order-rules.js','contact.js','forms.js','bubbles.js',...orders,'live.js','dock.js']);
  }
});

test('自动启动限定工作台，只有已授权的租户注入查单脚本',async()=>{
  let update;
  const calls = [];
  const chrome = {
    tabs:{onUpdated:{addListener:fn=>{update=fn;}}},
    action:{onClicked:event()},
    scripting:{executeScript:async opts=>{
      calls.push(opts);
      return [{frameId:0,documentId:'chosen',result:true}];
    }}
  };
  const scope=vm.createContext({chrome,URL,importScripts:(...files)=>files.forEach(f=>vm.runInContext(source(f),scope))});
  vm.runInContext(source('worker.js'),scope);
  scope.FSDataCenter={allowed:page=>page===tenant};
  for (const url of [offline,'file:///tmp/qiyu-staff-offline.html','https://servehub.aiconn.com/login/',
    tenant+'details','https://evil.example/chat/']) await update(3,{status:'complete'},{url});
  await update(3,{title:'new title'},{url:tenant});
  assert.equal(calls.length,0);
  for (const url of [tenant,'https://servehub.aiconn.com/chat','https://a.b.servehub.aiconn.com/chat/']) {
    calls.length=0;
    await update(3,{status:'complete'},{url:url+'?secret=test'});
    assert.equal(calls.length,3);
    assert.equal(calls[1].files.includes('order-data.js'),url===tenant);
    assert.equal(calls[2].args[2].authorized,url===tenant);
    assert.equal(calls[2].args[2].automatic,true);
    assert(!JSON.stringify(calls).includes('secret'));
    assert.equal(calls[2].target.documentIds[0],'chosen');
  }
});

test('不将点击授权转给其他租户、同名伪造页面或不同文档', async()=>{
  for (const [url,actual,mark] of [[tenant,tenant.replace('example','other'),true],
    [tenant,tenant+'#login',true],[offline,offline,false],[offline,offline+'?x',true]]) {
    const w={}; w.top=w;
    const calls=[];
    const chrome={scripting:{executeScript:async opt=>{
      calls.push(opt);
      const f=vm.runInNewContext('('+opt.func+')',{window:w,location:new URL(actual),
        document:{body:{dataset:{qiyuOffline:mark?'1':'0'}},querySelector:()=>({})}});
      return [{frameId:0,documentId:'doc',result:f(...opt.args)}];
    }}};
    const scope=vm.createContext({chrome,URL});
    vm.runInContext(source('launcher.js'),scope);
    await assert.rejects(scope.FSLauncher.attach(4,{page:url,readOnly:true,offline:url===offline}));
    assert.equal(calls.length,1);
  }
});

class Node {
  constructor(tag){
    this.tag=tag; this.children=[]; this.style={setProperty:(n,v)=>this.style[n]=v};
    this.classList={toggle:(n,v)=>{this[n]=v;}};
  }
  attachShadow(opts){assert.equal(opts.mode,'closed'); return this.shadow=new Node('shadow');}
  setAttribute(k,v){this[k]=v;}
  append(...els){for(const el of els){el.isConnected=true;el.parent=this;this.children.push(el);}}
  prepend(el){this.append(el);this.children.unshift(this.children.pop());}
  remove(){this.isConnected=false;this.parent.children=this.parent.children.filter(c=>c!==this);}
  replaceChildren(){this.children=[];}
}
function desk() {
  const top=new EventTarget(), location=new URL(tenant), root=new Node('html');
  const document=Object.assign(new EventTarget(),{
    adoptedStyleSheets:[],documentElement:root,createElement:n=>new Node(n),
    querySelector:()=>({getBoundingClientRect:()=>({height:820,top:68})})
  });
  const runtime={id:'demo',getURL:s=>'chrome-extension://demo/'+s,onConnect:event()};
  const commands=[];
  let snapshot, closed=0, started=0;
  const ctx=vm.createContext({
    window:top,top,document,location,chrome:{runtime},crypto,URL,innerWidth:1908,innerHeight:1064,
    CSSStyleSheet:class{replaceSync(value){this.value=value;}},
    MutationObserver:class{observe(){} disconnect(){}},
    setTimeout,clearTimeout,cancelAnimationFrame(){},requestAnimationFrame:fn=>setImmediate(fn),
    FSLive:{connect:(config,notify)=>{
      started++; snapshot=notify; assert.equal(config.readOnly,true);
      return {close:()=>closed++,dispatch:({seq,...cmd})=>{
        commands.push(cmd);
        if (cmd.type==='mmoContext') return {ok:true,sessionId:'101',tenant:location.hostname,messageId:'m1',text:'Hi'};
        return {ok:['check','bubbleService','bubbleCheck','bubbleResult'].includes(cmd.type)};
      }};
    }}
  });
  vm.runInContext(source('core.js'),ctx);
  vm.runInContext(source('dock.js'),ctx);
  assert.equal(ctx.FSDock.attach(5,tenant),true);
  const host=root.children[0], [,box,toggle]=host.shadow.children;
  const frame=box.children[0];
  const ports=[];
  const connect=(id,opts)=>{
    const view={onMessage:event(),onDisconnect:event(),postMessage:m=>queueMicrotask(()=>hostPort.onMessage.emit(m))};
    const hostPort={name:opts.name,sender:{id:'demo',tab:{id},url:frame.src},onMessage:event(),onDisconnect:event(),
      postMessage:m=>queueMicrotask(()=>view.onMessage.emit(m)),disconnect:()=>view.onDisconnect.emit()};
    assert.equal(opts.frameId,0);
    ports.push(hostPort);
    runtime.onConnect.emit(hostPort);
    return view;
  };
  const panel={};
  function start() {
    const win=new EventTarget();
    vm.runInNewContext(source('embedded.js'),{
      window:win,top,parent:top,location:new URL(frame.src),setTimeout,clearTimeout,
      document:{querySelector:()=>new Node('div')},chrome:{tabs:{connect},runtime},
      FSReadonly:{mount:(_r,c,open,stop)=>{
        assert.equal(c.readOnly,true);
        assert.equal(c.bubbles,true);
        panel.stop=stop;
        panel.bridge=open(msg=>panel.snap=msg);
        return ()=>{panel.closed=true;};
      }}
    });
    return new Promise(resolve=>setImmediate(resolve));
  }
  return {document,ctx,top,location,root,host,box,toggle,frame,runtime,ports,panel,start,commands,
    send:msg=>snapshot(msg),started:()=>started,closed:()=>closed};
}

test('仅在页内助手主动请求时转发当前版本的 mmoContext，回复不混入普通快照',async()=>{
  const d=desk();
  await d.start();
  const snapshot={type:'snapshot',version:7,data:{status:'ready',text:'Hi'}};
  d.send(snapshot);
  await Promise.resolve();
  assert.deepEqual(d.commands,[]);
  const cmd={type:'mmoContext',version:7};
  const result=await d.panel.bridge.dispatch(cmd);
  assert.deepEqual(d.commands,[cmd]);
  assert.deepEqual(result,{ok:true,sessionId:'101',tenant:'example.servehub.aiconn.com',messageId:'m1',text:'Hi'});
  assert.deepEqual(d.panel.snap,snapshot);
  d.panel.stop();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(d.closed(),1);
});
test('收起面板时气泡仍可通过当前文档端口请求翻译、校验、返回和取消',async()=>{
  const d=desk();
  await d.start();
  d.toggle.onclick();
  const service={id:'configured',host:'example.test'};
  const request={type:'bubbleTranslate',token:1,text:'Hello',serviceId:service.id};
  const commands=[{type:'bubbleService',service},{type:'bubbleCheck',token:1},
    {type:'bubbleResult',token:1,text:'你好'},{type:'bubbleService',service:null}];
  const dispatch=async cmd=>assert.equal((await d.panel.bridge.dispatch(cmd)).ok,true);
  await dispatch(commands[0]);
  d.send(request);
  await Promise.resolve();
  assert.deepEqual(d.panel.snap,request);
  await dispatch(commands[1]);
  await dispatch(commands[2]);
  d.send({...request,token:2});
  d.send({type:'bubbleCancel',token:2});
  await Promise.resolve();
  assert.deepEqual(d.panel.snap,{type:'bubbleCancel',token:2});
  await dispatch(commands[3]);
  assert.deepEqual(d.commands,commands);
  d.panel.stop();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(d.closed(),1);
});

test('每个文档只挂载一个独立面板，隐藏、收起和会话变化都不销毁连接，停止恢复布局',async()=>{
  const d=desk();
  await d.start();
  assert.equal(d.started(),1);
  assert.match(d.document.adoptedStyleSheets[0].value,/calc/);
  d.toggle.onclick();
  assert.equal(d.box.hidden,true);
  assert(d.ctx.FSDock.attach(5,tenant,{automatic:true}));
  assert.equal(d.box.hidden,true);
  assert.equal(d.document.adoptedStyleSheets[0].value,'');
  assert(d.ctx.FSDock.attach(5,tenant));
  assert(!d.box.hidden);
  assert.equal(d.root.children.length,1);
  d.document.dispatchEvent(new Event('visibilitychange'));
  for(const status of ['hidden','ready','waiting','ready']){
    d.send({type:'snapshot',data:{status}});
    await Promise.resolve();
    assert.equal(d.panel.snap.data.status,status);
  }
  assert.equal(d.started(),1);
  assert.equal(d.closed(),0);
  assert.equal((await d.panel.bridge.dispatch({type:'check',version:5})).ok,true);
  d.panel.stop();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(d.document.adoptedStyleSheets.length,0);
  assert.equal(d.runtime.onConnect.size(),0);
  assert.equal(d.root.children.length,0);
  assert.equal(d.closed(),1);
  assert(d.panel.closed);
  assert(d.ctx.FSDock.attach(5,tenant,{automatic:true}));
  assert.equal(d.root.children.length,0);
});

test('扩展重载后即使旧端口失效，切回标签也会清理面板和布局',async()=>{
  const d=desk();
  await d.start();
  d.runtime.id = undefined;
  d.ports[0].disconnect = ()=>{throw Error('Extension context invalidated.');};
  d.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(d.root.children.length,0);
  assert.equal(d.document.adoptedStyleSheets.length,0);
  assert.equal(d.closed(),1);
  assert.equal(d.frame.isConnected,false);
});

test('伪造连接被拒绝，离开当前会话路由自动卸载',async()=>{
  const d=desk();
  const port={name:'dock:'+d.frame.src.split('/').at(-1),sender:{id:'demo',url:d.frame.src,tab:{id:5}}};
  for (const fake of [{...port,name:'dock:bad'},...[
    {id:'other'},{tab:{id:6}},{url:'https://example.org/embedded.html'}
  ].map(other=>({...port,sender:{...port.sender,...other}}))]) d.runtime.onConnect.emit(fake);
  assert.equal(d.started(),0);
  await d.start();
  d.location.search='?next=1';
  d.top.dispatchEvent(new Event('popstate'));
  assert.equal(d.closed(),0);
  d.location.pathname='/login';
  d.top.dispatchEvent(new Event('popstate'));
  assert.equal(d.closed(),1);
  assert.equal(d.root.children.length,0);
});

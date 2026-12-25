'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const base = path.resolve(__dirname, '../extension');
const read = name => fs.readFileSync(path.join(base,name),'utf8');
const sandbox = (files,env={})=>{
  const scope = vm.createContext({URL, AbortController, setTimeout, clearTimeout,...env});
  scope.importScripts = (...names)=>names.forEach(name=>vm.runInContext(read(name),scope));
  for (const file of files) vm.runInContext(read(file+'.js'), scope);
  return scope;
};
const pause = () => new Promise(resolve=>setImmediate(resolve));
const plain = a => JSON.parse(JSON.stringify(a));
const event = ()=>{const callbacks=[];return {addListener:f=>callbacks.push(f),emit:(...args)=>callbacks.forEach(f=>f(...args))};};
const samplePage = 'http://127.0.0.1:8767/desk.html';
const embedPage = 'http://127.0.0.1:8767/embed.html';
const offlineFile = 'file:///E:/demo%20desk/qiyu-staff-offline.html';
const offlineHttp = 'http://127.0.0.1:18769/qiyu-staff-offline.html';
const boot = opts=>sandbox(['settings','samples','core'],opts);

test('MV3 资源完整，默认只有本机测试权限，无常驻注入',()=>{
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.manifest_version,3);
  assert.deepEqual(m.permissions.sort(),['activeTab','scripting','sidePanel','storage'].sort());
  assert.deepEqual(m.host_permissions,['http://127.0.0.1/*']);
  assert.deepEqual(m.optional_host_permissions,['https://*/*']);
  assert(!m.content_scripts && !m.externally_connectable);
  assert(read(m.background.service_worker).includes('onClicked'));
  for (const [,link] of read(m.side_panel.default_path).matchAll(/(?:src|href)="([^"]+)"/g)) assert(read(link));
  const scripts = [...read(m.side_panel.default_path).matchAll(/<script defer src="([^"]+)"/g)].map(match=>match[1]);
  const pipeline = ['translator.js','translation-settings.js','mmoexp.js','business.js','readonly.js','panel.js'];
  assert.deepEqual(scripts.filter(name=>pipeline.includes(name)),pipeline);
});

test('白名单核对协议、主机、端口和路径，不传递登录参数',()=>{
  const {FS_SETTINGS:s, FSCore:core} = boot();
  const cfg = core.workspace(samplePage+'?token=fake#123',s);
  assert.equal(cfg.url,samplePage);
  assert(!JSON.stringify(cfg).includes('fake'));
  assert.equal(core.workspace(embedPage,s).url,'http://127.0.0.1:8768/desk.html');
  for (const bad of ['https://example.org','http://127.0.0.1:8767/desk.html/fake','http://127.0.0.1:8766/desk.html'])
    assert.equal(core.workspace(bad,s),null);
  assert.equal(core.workspace(samplePage,{workspaces:[{page:samplePage,demo:false}]}),null);
});

test('三语离线示例能翻译新消息和指定草稿，其他内容不伪造译文、不联网',async()=>{
  const {FS_SETTINGS:s,FSCore:core,FS_SAMPLES:rows} = boot({fetch:()=>assert.fail('unexpected fetch')});
  const call = core.gateway(core.workspace(embedPage,s),s);
  for (const row of rows) {
    const d = await call('analyze',{sessionId:row.id,messages:[...row.messages,row.next]});
    assert.equal(d.language,row.lang);
    assert.equal(d.translations.at(-1),row.next.zh);
    assert.deepEqual(plain(d.replies).map(x=>x.tone),['简洁','专业','安抚']);
    assert.equal((await call('translate',{sessionId:row.id,language:d.language,draft:row.draft.zh})).text,row.draft.text);
    assert.equal((await call('context',{sessionId:row.id})).session.id,row.id);
    await assert.rejects(call('translate',{sessionId:row.id,language:d.language,draft:'测试未收录语句'}));
  }
});

test('企业网关只接收必要字段，不传页面地址、访客或消息 ID',async()=>{
  const requests=[];
  const {FSCore:core} = boot({fetch:async(url,init)=>{
    requests.push({url,init});
    return {ok:true,json:async()=>({translations:['译文']})};
  }});
  const settings = {gateway:'https://corp.example.org'};
  const call=core.gateway({},settings,'short-lived');
  const signal=new AbortController().signal;
  const data={sessionId:'23',userId:'42',messages:[{from:'client',text:'Hi',id:'55'}],draft:'你好',language:'en'};
  for(const name of ['analyze','translate','context']) await call(name,data,signal);
  assert.deepEqual(requests.map(r=>JSON.parse(r.init.body)),[
    {sessionId:'23',messages:[{from:'client',text:'Hi'}]},
    {sessionId:'23',draft:'你好',language:'en'},{sessionId:'23'}
  ]);
  for (const {url,init} of requests) {
    assert(url.startsWith(settings.gateway+'/api/assistant/'));
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    assert.equal(init.headers.Authorization,'Bearer short-lived');
  }
  await assert.rejects(call('login',data,signal));
  assert.throws(()=>core.gateway({},settings,''));
  assert.throws(()=>core.gateway({},{gateway:'http://corp.example.org'},'token'));
  const aborted=new AbortController();
  aborted.abort();
  await assert.rejects(call('analyze',data,aborted.signal));
  assert.equal(requests.length,3);
});

test('单击只为当前窗口打开原生侧栏，临时存储没有 URL 和消息',async()=>{
  const onClicked = event(), logs=[];
  sandbox(['worker'],{chrome:{
    action:{onClicked},sidePanel:{open:async request=>logs.push(plain(request))},
    storage:{session:{set:async item=>logs.push(plain(item))}}
  }});
  onClicked.emit({id:3,windowId:4,url:samplePage+'?key=private'});
  assert.deepEqual(logs[0],{windowId:4});
  assert.deepEqual(Object.keys(logs[1]['open:4']),['tabId','time']);
  assert.equal(logs[1]['open:4'].tabId,3);
});

test('无侧栏 API 时只开扩展页面并绑定原窗口，不在窗口 URL 中拼接业务数据',async()=>{
  const onClicked=event(), windows=[], items=[];
  sandbox(['worker'],{chrome:{action:{onClicked},runtime:{getURL:p=>'chrome-extension://id/'+p},
    windows:{create:async options=>{windows.push(options);return {id:8};}},
    storage:{session:{set:async item=>items.push(item)}}}});
  onClicked.emit({id:7,windowId:2,url:'https://example.org/?private'});
  await pause();
  assert.equal(windows[0].url,'chrome-extension://id/panel.html');
  assert.equal(items[0]['open:8'].sourceWindow,2);
  assert.equal(items[0]['open:8'].tabId,7);
});

async function browserMock(url, count=1, fixture, fileAccess=false, tabState={}) {
  const root={children:[],replaceChildren(n){this.text=n?.textContent;this.children=[n];},
    append(n){this.children.push(n);}};
  const tab={id:3,active:true,windowId:4,url,...tabState};
  const script=[], mounts=[], hello=[], ports=[];
  const chrome={
    extension:{isAllowedFileSchemeAccess:async()=>fileAccess},
    windows:{getCurrent:async()=>({id:4})},
    tabs:{get:async()=>({...tab}),query:async()=>[tab],onActivated:event(),onRemoved:event(),onUpdated:event(),
      connect:(tabId,options)=>{
        const p={tabId,options,onDisconnect:event(),onMessage:event(),postMessage:m=>{
          if (options.name === 'guard') {
            if (m.type === 'check' || m.type === 'bind') queueMicrotask(()=>p.onMessage.emit({reply:m.seq,ok:true}));
          } else hello.push(m);
        },
          disconnect(){this.closed=true;}};
        ports.push(p);return p;
      }},
    storage:{session:{get:async()=>fixture ? {} : {'open:4':{tabId:3,time:Date.now()}},remove:async()=>{}},onChanged:event()},
    scripting:{executeScript:async request=>{
      script.push(request);
      if (fixture && request.func) {
        // 模拟浏览器在目标页面的隔离环境执行探测函数，不继承侧栏变量。
        const probe=vm.runInNewContext('('+request.func.toString()+')',fixture);
        return [{frameId:0,documentId:'local-doc',result:probe(...request.args)}];
      }
      const hits=Array.from({length:count},(_,i)=>({frameId:i+1,documentId:'doc'+i,result:true}));
      if (request.target.allFrames) hits.push({frameId:0,documentId:'top',result:false});
      return hits;
    }}
  };
  const panel={mount(_,cfg,open){
      mounts.push(cfg);
      const port = open(()=>{});
      return ()=>port.close();
  }};
  sandbox(['settings','core','panel'],{crypto,document:{querySelector:()=>root,createElement:()=>({})},
    window:{addEventListener(){}},chrome,FSPanel:fixture ? undefined : panel,FSReadonly:panel});
  await pause();
  if (fixture) {
    // 已经打开的传统侧栏仍支持手动重连；工具栏的页内入口在 dock.test.cjs 单独验证。
    assert.equal(script.length,0,'未点击连接时不应探测页面');
    assert.equal(mounts.length,0);
    chrome.storage.onChanged.emit({'open:4':{newValue:{tabId:3,time:Date.now()}}},'session');
    await pause();
  }
  return {root,chrome,script,mounts,hello,ports,tab};
}
function offlineFixture(url) {
  const window=new EventTarget();
  window.top=window;
  const el=(nodes={})=>({visibility:'visible',getClientRects:()=>[{}],closest:()=>null,
    matches:()=>false,querySelectorAll:key=>nodes[key] || [],querySelector:key=>nodes[key]?.[0]});
  const bubble={...el(),innerText:'Where is my order?'};
  const list=el({'.m-ct-message .msg-text.msg-left, .m-ct-message .msg-richtext.msg-left':
    [el({'.msg-bubble':[bubble]})]});
  const root=el({'.m-chat-session .m-session-card.z-crt':[el()],'.m-chat-pannel .m-chat-pannel-list':[list]});
  const document=Object.assign(new EventTarget(),el({'.m-kefu-chat':[root]}),{body:{dataset:{qiyuOffline:'1'}}});
  return {window,document,location:new URL(url),getComputedStyle:node=>node};
}
test('离线工作台只接受指定文件名或本机固定地址，无企业网关',()=>{
  const {FSCore:core,FS_SETTINGS:s}=boot();
  for(const url of [offlineFile,offlineHttp]) {
    const cfg=core.workspace(url,s);
    assert.equal(cfg.page,url);
    assert.equal(cfg.url,url);
    assert.equal(cfg.readOnly,true);
    assert.equal(cfg.offline,true);
    assert.throws(()=>core.gateway(cfg,{gateway:'https://example.org'},'unused'),/只读/);
    for(const suffix of ['?','#','?debug=1','#panel','/more','.bak']) assert.equal(core.workspace(url+suffix,s),null);
  }
  for(const url of ['file://server/share/qiyu-staff-offline.html','file:////server/share/qiyu-staff-offline.html',
    'file:///E:/other.html',
    'file:///E:/not-qiyu-staff-offline.html',offlineHttp.replace('18769','8767'),
    offlineHttp.replace('127.0.0.1','other.example')]) assert.equal(core.workspace(url,s),null);
});
test('文件访问权限未开启或浏览器隐藏当前网址时，显示操作提示且不探测、不注入',async()=>{
  for(const url of [offlineFile,undefined]) {
    const b=await browserMock(url,1,offlineFixture(offlineFile),false);
    assert.match(b.root.text,/允许访问文件网址/);
    assert.equal(b.script.length,0);
    assert.equal(b.mounts.length,0);
    assert.equal(b.ports.length,0);
  }
});
test('传统独立侧栏手动重连离线页时仍按文档绑定，切走时清除旧内容',async()=>{
  for (const url of [offlineFile,offlineHttp]) {
    const fixture=offlineFixture(url);
    const {chrome,script,mounts,ports,hello}=await browserMock(url,1,fixture,url===offlineFile);
    assert.equal(mounts.length,1);
    assert.equal(mounts[0].offline,true);
    assert.equal(script[0].target.allFrames,false);
    assert.deepEqual(plain(script[1].target),{tabId:3,documentIds:['local-doc']});
    assert.deepEqual(plain(script[1].files),['device.js','bubbles.js','live.js','content.js']);
    assert.deepEqual(plain(ports[0].options),{name:'desk',documentId:'local-doc'});
    assert.equal(hello[0].config.readOnly,true);
    assert.equal(hello[0].config.url,url);
    // file URL 的 origin 可能是 "null"，使用实际内容脚本检查初始握手与拒绝写入。
    const runtime={id:'a'.repeat(32),onConnect:event(),getURL:p=>'chrome-extension://id/'+p};
    const replies=[];
    sandbox(['live','content'],{...fixture,chrome:{runtime},MutationObserver:class {observe(){} disconnect(){}}});
    const port={name:'desk',sender:{id:runtime.id,url:runtime.getURL('panel.html')},
      onMessage:event(),onDisconnect:event(),postMessage:m=>replies.push(m)};
    runtime.onConnect.emit(port);
    port.onMessage.emit(plain(hello[0]));
    assert.equal(replies[0].type,'snapshot');
    assert.deepEqual(plain(replies[0].data),{status:'ready',text:'Where is my order?'});
    port.onMessage.emit({seq:1,type:'fill',version:replies[0].version,text:'test'});
    assert(replies[1].result.error);
    port.onDisconnect.emit();
    chrome.tabs.onActivated.emit({windowId:4,tabId:5});
    assert(ports[0].closed);
  }
});
test('地址变化、伪装同名文件、缺工作台或处于 iframe 时不注入离线助手',async()=>{
  for (const change of [f=>{f.location.hash='other';},f=>{delete f.document.body.dataset.qiyuOffline;},
    f=>{f.document.querySelector=()=>null;},f=>{f.window.top={};}]) {
    const fixture=offlineFixture(offlineFile);
    change(fixture);
    const b=await browserMock(offlineFile,1,fixture,true);
    assert.equal(b.script.length,1);
    assert(!b.script.some(s=>s.files));
    assert.equal(b.mounts.length,0);
    assert.equal(b.ports.length,0);
  }
});
test('海外员工端限定单层租户主机、HTTPS 和会话页，使用独立只读适配器',async()=>{
  const page='https://sandbox.servehub.aiconn.com/chat/';
  const {FSCore:core,FS_SETTINGS:s}=boot();
  const config=core.workspace(page+'?secret=hidden',s);
  assert.deepEqual(plain(config),{page,url:page,readOnly:true,demo:false});
  assert.throws(()=>core.gateway(config,{gateway:'https://example.org'},'unused'),/只读/);
  for(const url of ['https://servehub.aiconn.com/chat/',page+'#settings',page+'report',
    page.replace('https:','http:'),page.replace('sandbox','evil.sandbox'),
    page.replace('sandbox','person@sandbox'),page.replace('.com/','.com.evil.test/'),
    page.replace('.com/','.com:8443/')]) assert.equal(core.workspace(url,s),null);
  const b=await browserMock(page);
  assert.deepEqual(plain(b.script.at(-1).files),['device.js','bubbles.js','live.js','content.js']);
  assert.deepEqual(plain(b.hello[0].config),{url:page,readOnly:true});
  b.chrome.tabs.onUpdated.emit(3,{url:page+'#settings'});
  assert(b.ports.every(p=>p.closed));
});
const deskOrigin='https://demo-tenant.servehub.aiconn.com';
const retryButton=b=>b.root.children.find(n=>n.textContent==='连接当前页');
test('七鱼当前会话页兼容两种路径，零会话也能只读挂载，登录和其他路由不注入',async()=>{
  for (const suffix of ['/chat/','/chat']) {
    const url=deskOrigin+suffix+'?private=hidden';
    const f=offlineFixture(url);
    f.document.querySelector('.m-kefu-chat').querySelectorAll=key=>
      key==='.m-chat-empty'?[f.document]:[];
    const b=await browserMock(url,1,f);
    assert.deepEqual(plain(b.hello[0].config),{url:deskOrigin+suffix,readOnly:true});
    assert.deepEqual(plain(b.script[1].files),['device.js','bubbles.js','live.js','content.js']);
    const {FSLive}=sandbox(['live'],{...f,MutationObserver:class {observe(){} disconnect(){}}});
    const messages=[];
    const desk=FSLive.connect(b.hello[0].config,msg=>messages.push(msg));
    assert.deepEqual(plain(messages[0].data),{status:'empty',text:''});
    desk.close();
    b.chrome.tabs.onRemoved.emit(3);
  }
  for (const suffix of ['/login?token=private','/chat/#settings','/chat/history','/chat//']) {
    const b=await browserMock(deskOrigin+suffix);
    assert.equal(b.script.length,0);
    assert(!b.root.text.includes('private'));
    assert(retryButton(b));
  }
});
test('登录后同一页进入会话页可重新连接，切换标签时清除之前的错误并取消旧按钮',async()=>{
  const b=await browserMock(deskOrigin+'/login');
  assert.match(b.root.text,/登录页/);
  const stale=retryButton(b);
  b.tab.url=deskOrigin+'/chat/';
  b.chrome.tabs.onUpdated.emit(3,{url:b.tab.url},b.tab);
  assert.match(b.root.text,/已识别工作台/);
  await stale.onclick();
  assert.equal(b.script.length,0);
  await retryButton(b).onclick();
  assert.equal(b.mounts.length,1);
  assert.equal(b.mounts[0].readOnly,true);
  b.chrome.tabs.onActivated.emit({windowId:4,tabId:5});
  assert(b.ports.every(p=>p.closed));
  const other=await browserMock('https://example.org/?other');
  const first=retryButton(other);
  const previous=other.root.text;
  other.chrome.tabs.onActivated.emit({windowId:4,tabId:5});
  assert.notEqual(other.root.text,previous);
  await first.onclick();
  assert.equal(other.script.length,0);
});
test('加载时点击仅允许同一标签同一租户完成绑定，拒绝事件后跳到另一租户或演示页',async()=>{
  const target=deskOrigin+'/chat/';
  for (const next of [target,'https://other.servehub.aiconn.com/chat/',samplePage]) {
    const b=await browserMock(target,1,null,false,{status:'loading'});
    assert.equal(b.script.length,0);
    Object.assign(b.tab,{url:next,status:'complete'});
    b.chrome.tabs.onUpdated.emit(3,{status:'complete'},{url:target,status:'complete'});
    await pause();
    assert.equal(b.mounts.length,next===target?1:0);
    if (next!==target) assert.equal(b.script.length,0);
    b.chrome.tabs.onRemoved.emit(3);
  }
});
test('读取页签时收到导航事件会复查，切换站点后不沿用旧请求',async()=>{
  for (const next of [deskOrigin+'/chat/','https://new.servehub.aiconn.com/chat/']) {
    const b=await browserMock(deskOrigin+'/login');
    let count=0;
    b.chrome.tabs.get=async()=>{
      if (++count===1) {
        b.chrome.tabs.onUpdated.emit(3,{url:next});
        return b.tab;
      }
      return {...b.tab,url:next};
    };
    await retryButton(b).onclick();
    assert.equal(count,2);
    assert.equal(b.mounts.length,next.startsWith(deskOrigin+'/')?1:0);
    b.chrome.tabs.onRemoved.emit(3);
  }
});
test('独立和嵌入分别限制注入范围，连接唯一文档，切走即断开',async()=>{
  for(const url of [samplePage,embedPage]) {
    const {chrome,script,mounts,hello,ports}=await browserMock(url);
    assert.equal(mounts.length,1);
    assert.equal(script.find(s=>'allFrames' in s.target).target.allFrames,url===embedPage);
    assert.deepEqual(plain(script.find(s=>s.files?.includes('content.js')).target),{tabId:3,documentIds:['doc0']});
    assert.equal(ports.find(p=>p.options.name==='desk').options.documentId,'doc0');
    assert.equal(hello[0].type,'start');
    assert(!('token' in hello[0].config));
    chrome.tabs.onActivated.emit({windowId:4,tabId:5});
    assert(ports.every(p=>p.closed));
  }
});
test('未匹配或匹配多个工具条都禁止启动',async()=>{
  for(const [url,n] of [['https://other.example',1],[embedPage,2],[embedPage,0]]) {
    const b=await browserMock(url,n);
    assert.equal(b.mounts.length,0);
    assert(!b.script.some(s=>s.files));
  }
});

test('同一时间只监听一个来源正确的扩展连接',()=>{
  const id='a'.repeat(32), runtime={id,onConnect:event(),getURL:p=>'chrome-extension://'+id+'/'+p};
  let opened=0,closed=0;
  const url = new URL(samplePage);
  sandbox(['content','content'],{chrome:{runtime},location:url,
    FSAdapter:{connect(){opened++;return {close(){closed++;}};}}});
  function open(page,source=samplePage) {
    const port={name:'desk',sender:{id,url:page},onMessage:event(),onDisconnect:event(),
      disconnect(){this.onDisconnect.emit();}};
    runtime.onConnect.emit(port);
    port.onMessage.emit({type:'start',config:{url:source}});
    return port;
  }
  open('https://invalid.test');
  open(runtime.getURL('panel.html'),embedPage);
  assert.equal(opened,0);
  open(runtime.getURL('panel.html'));
  const b=open(runtime.getURL('panel.html'));
  assert.equal(opened,2);
  assert.equal(closed,1);
  b.onDisconnect.emit();
  assert.equal(closed,2);
});

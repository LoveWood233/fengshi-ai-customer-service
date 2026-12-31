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
// 独立网页预览由本地演示服务器提供专用的 core，不能回退到发行版工作台。
const preview = opts=>sandbox(['settings','samples','../extension_demo/preview-core'],opts);

test('MV3 资源完整，普通版只在七鱼域名申请站点权限',()=>{
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.manifest_version,3);
  assert.deepEqual(m.permissions.sort(),['activeTab','scripting','sidePanel','storage'].sort());
  assert.deepEqual(m.host_permissions,['https://*.servehub.aiconn.com/*']);
  assert.equal(m.optional_host_permissions,undefined);
  assert(!m.content_scripts && !m.externally_connectable);
  assert(read(m.background.service_worker).includes('onClicked'));
  for (const [,link] of read(m.side_panel.default_path).matchAll(/(?:src|href)="([^"]+)"/g)) assert(read(link));
  const scripts = [...read(m.side_panel.default_path).matchAll(/<script defer src="([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(scripts,['core.js','order-rules.js','order-settings.js','cs.js','orders.js','visitor.js','feedback.js','readonly.js','panel.js']);
  const embedded = [...read('embedded.html').matchAll(/<script defer src="([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(embedded,['core.js','order-rules.js','order-settings.js','cs.js','orders.js','visitor.js','feedback.js','readonly.js','embedded.js']);
});

test('独立网页预览白名单核对协议、主机、端口和路径，不传递登录参数',()=>{
  const {FS_SETTINGS:s, FSCore:core} = preview();
  const cfg = core.workspace(samplePage+'?token=fake#123',s);
  assert.equal(cfg.url,samplePage);
  assert(!JSON.stringify(cfg).includes('fake'));
  assert.equal(core.workspace(embedPage,s).url,'http://127.0.0.1:8768/desk.html');
  for (const bad of ['https://example.org','http://127.0.0.1:8767/desk.html/fake','http://127.0.0.1:8766/desk.html'])
    assert.equal(core.workspace(bad,s),null);
  assert.equal(core.workspace(samplePage,{workspaces:[{page:samplePage,demo:false}]}),null);
});

test('三语离线示例能翻译新消息和指定草稿，其他内容不伪造译文、不联网',async()=>{
  const {FS_SETTINGS:s,FSCore:core,FS_SAMPLES:rows} = preview({fetch:()=>assert.fail('unexpected fetch')});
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

test('发行版不加载预览数据，也不允许通过旧网关或自定义白名单启用演示页',()=>{
  const {FSCore:core}=sandbox(['core']);
  const {FSCore:demo,FS_SETTINGS:settings}=preview();
  for (const url of [samplePage,embedPage,'http://127.0.0.1:8768/desk.html'])
    assert.equal(core.workspace(url,settings),null);
  assert.equal(core.gateway,undefined);
  assert.equal(core.sample,undefined);
  for (const url of [offlineFile,offlineHttp,'https://demo.servehub.aiconn.com/chat/']) {
    const config=core.workspace(url);
    assert.equal(config.demo,false);
    assert.equal(demo.workspace(url,settings),null);
    assert.throws(()=>demo.gateway(config),/静态样例/);
  }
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
      const hits=Array.from({length:count},(_,i)=>({frameId:i,documentId:'doc'+i,result:true}));
      return hits;
    }}
  };
  const panel={mount(_,cfg,open){
      mounts.push(cfg);
      const port = open(()=>{});
      return ()=>port.close();
  }};
  sandbox(['core','panel'],{crypto,document:{querySelector:()=>root,createElement:()=>({})},
    window:{addEventListener(){}},chrome,FSReadonly:panel});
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
  const {FSCore:core}=sandbox(['core']);
  for(const url of [offlineFile,offlineHttp]) {
    const cfg=core.workspace(url);
    assert.equal(cfg.page,url);
    assert.equal(cfg.url,url);
    assert.equal(cfg.readOnly,true);
    assert.equal(cfg.offline,true);
    assert.equal(cfg.demo,false);
    for(const suffix of ['?','#','?debug=1','#panel','/more','.bak']) assert.equal(core.workspace(url+suffix),null);
  }
  for(const url of ['file://server/share/qiyu-staff-offline.html','file:////server/share/qiyu-staff-offline.html',
    'file:///E:/other.html',
    'file:///E:/not-qiyu-staff-offline.html',offlineHttp.replace('18769','8767'),
    offlineHttp.replace('127.0.0.1','other.example')]) assert.equal(core.workspace(url),null);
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
    assert.deepEqual(plain(script[0].target),{tabId:3,frameIds:[0]});
    assert.deepEqual(plain(script[1].target),{tabId:3,documentIds:['local-doc']});
    assert.deepEqual(plain(script[1].files),['core.js','order-rules.js','bubbles.js','order-samples.js','order-data.js','live.js','content.js']);
    assert.deepEqual(plain(ports[0].options),{name:'desk',documentId:'local-doc'});
    assert.equal(hello[0].config.readOnly,true);
    assert.equal(hello[0].config.url,url);
    // file URL 的 origin 可能是 "null"，使用实际内容脚本检查初始握手与拒绝写入。
    const runtime={id:'a'.repeat(32),onConnect:event(),getURL:p=>'chrome-extension://id/'+p};
    const replies=[];
    sandbox(['core','live','content'],{...fixture,chrome:{runtime},MutationObserver:class {observe(){} disconnect(){}}});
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
test('七鱼主域和各级子域仅匹配 HTTPS 会话页，排除伪域、非默认端口和登录信息',()=>{
  const page='https://sandbox.servehub.aiconn.com/chat/';
  const {FSCore:core}=sandbox(['core']);
  const config=core.workspace(page+'?secret=hidden');
  assert.deepEqual(plain(config),{page,url:page,readOnly:true,demo:false});
  for(const url of ['https://servehub.aiconn.com/chat/',page.replace('sandbox','team.office')])
    assert.equal(core.workspace(url).page,url);
  for(const url of [page+'#settings',page+'report',page.replace('sandbox.','bad'),
    page.replace('https:','http:'),page.replace('sandbox','bad..sandbox'),
    page.replace('sandbox','person@sandbox'),page.replace('.com/','.com.evil.test/'),
    page.replace('.com/','.com:8443/')]) assert.equal(core.workspace(url),null);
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
    assert.deepEqual(plain(b.script[1].files),['core.js','order-rules.js','bubbles.js','live.js','content.js']);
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
test('独立预览和嵌入预览都不能触发发行版注入或消息连接',async()=>{
  for(const url of [samplePage,embedPage,embedPage+'?token=private']) {
    const b=await browserMock(url);
    assert.equal(b.mounts.length,0);
    assert.equal(b.script.length,0);
    assert.equal(b.ports.length,0);
    assert(!b.root.text.includes('private'));
  }
});
test('工作台必须唯一匹配顶层文档，切换后断开旧连接',async()=>{
  for(const n of [0,1,2]) {
    const b=await browserMock(deskOrigin+'/chat/?private=hidden',n);
    assert.deepEqual(plain(b.script[0].target),{tabId:3,frameIds:[0]});
    if(n!==1) {
      assert.equal(b.mounts.length,0);
      assert(!b.script.some(s=>s.files));
      continue;
    }
    assert.deepEqual(plain(b.script[1].target),{tabId:3,documentIds:['doc0']});
    assert.deepEqual(plain(b.ports[0].options),{name:'desk',documentId:'doc0'});
    assert.equal(b.hello[0].type,'start');
    assert(!JSON.stringify(b.hello).includes('hidden'));
    b.chrome.tabs.onActivated.emit({windowId:4,tabId:5});
    assert(b.ports.every(p=>p.closed));
  }
});

test('同一时间只监听一个来源正确的扩展连接',()=>{
  const id='a'.repeat(32), runtime={id,onConnect:event(),getURL:p=>'chrome-extension://'+id+'/'+p};
  let opened=0,closed=0;
  const target=deskOrigin+'/chat/';
  const url = new URL(target);
  sandbox(['core','content','content'],{chrome:{runtime},location:url,
    FSLive:{connect(){opened++;return {close(){closed++;}};}}});
  function open(page,source=target,readOnly=true) {
    const port={name:'desk',sender:{id,url:page},onMessage:event(),onDisconnect:event(),
      disconnect(){this.onDisconnect.emit();}};
    runtime.onConnect.emit(port);
    port.onMessage.emit({type:'start',config:{url:source,readOnly}});
    return port;
  }
  open('https://invalid.test');
  open(runtime.getURL('panel.html'),target,false);
  open(runtime.getURL('panel.html'),embedPage);
  assert.equal(opened,0);
  open(runtime.getURL('panel.html'));
  const b=open(runtime.getURL('panel.html'));
  assert.equal(opened,2);
  assert.equal(closed,1);
  b.onDisconnect.emit();
  assert.equal(closed,2);
});

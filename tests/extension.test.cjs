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
  for (const file of files) vm.runInContext(read(file+'.js'), scope);
  return scope;
};
const pause = () => new Promise(resolve=>setImmediate(resolve));
const plain = a => JSON.parse(JSON.stringify(a));
const event = ()=>{const callbacks=[];return {addListener:f=>callbacks.push(f),emit:(...args)=>callbacks.forEach(f=>f(...args))};};
const samplePage = 'http://127.0.0.1:8767/desk.html';
const embedPage = 'http://127.0.0.1:8767/embed.html';
const boot = opts=>sandbox(['settings','samples','core'],opts);

test('MV3 资源完整，默认只有本机测试权限，无常驻注入',()=>{
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.manifest_version,3);
  assert.deepEqual(m.permissions.sort(),['activeTab','scripting','sidePanel','storage'].sort());
  assert.deepEqual(m.host_permissions,['http://127.0.0.1/*']);
  assert(!m.content_scripts && !m.externally_connectable);
  assert(read(m.background.service_worker).includes('onClicked'));
  for (const [,link] of read(m.side_panel.default_path).matchAll(/(?:src|href)="([^"]+)"/g)) assert(read(link));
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

async function browserMock(url, count=1) {
  const root={replaceChildren(n){this.text=n?.textContent;}};
  const script=[], mounts=[], hello=[], ports=[];
  const chrome={
    windows:{getCurrent:async()=>({id:4})},
    tabs:{get:async()=>({active:true,windowId:4,url}),onActivated:event(),onRemoved:event(),onUpdated:event(),
      connect:(tabId,options)=>{
        const p={tabId,options,onDisconnect:event(),onMessage:event(),postMessage:m=>{
          if (options.name === 'guard') {
            if (m.type === 'check' || m.type === 'bind') queueMicrotask(()=>p.onMessage.emit({reply:m.seq,ok:true}));
          } else hello.push(m);
        },
          disconnect(){this.closed=true;}};
        ports.push(p);return p;
      }},
    storage:{session:{get:async()=>({'open:4':{tabId:3,time:Date.now()}}),remove:async()=>{}},onChanged:event()},
    scripting:{executeScript:async request=>{
      script.push(request);
      const hits=Array.from({length:count},(_,i)=>({frameId:i+1,documentId:'doc'+i,result:true}));
      if (request.target.allFrames) hits.push({frameId:0,documentId:'top',result:false});
      return hits;
    }}
  };
  sandbox(['settings','core','panel'],{crypto,document:{querySelector:()=>root,createElement:()=>({})},
    window:{addEventListener(){}},chrome,FSPanel:{mount(_,cfg,open){
      mounts.push(cfg);
      const port = open(()=>{});
      return ()=>port.close();
    }}});
  await pause();
  return {root,chrome,script,mounts,hello,ports};
}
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

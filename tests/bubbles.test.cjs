'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

function element() {
  return {
    children:[], style:{},
    setAttribute(name,value){ this[name]=value; },
    addEventListener(){},
    append(...children){ for (const c of children) { c.parentNode=this; this.children.push(c); } },
    remove(){
      this.parentNode.children=this.parentNode.children.filter(c=>c!==this);
      this.parentNode=null;
    },
    attachShadow({mode}){ assert.equal(mode,'closed'); return this.shadow=element(); },
    closest(){ return null; },
    getBoundingClientRect(){ return {left:22}; }
  };
}

function setup(device) {
  const context=vm.createContext({
    document:{createElement:element,createElementNS:element},CSSStyleSheet:class {replaceSync(){}},
    AbortController,setTimeout,clearTimeout
  });
  for(const name of ['device','bubbles'])
    vm.runInContext(readFileSync(require.resolve('../extension/'+name+'.js'),'utf8'),context);
  if (device) context.FSDevice=device;
  const sent=[], session={id:'1',list:{}}, rows=[];
  const bubbles=context.FSBubbles.create({
    inspectRow:row=>row, valid:(id,list,row)=>session.id===id && session.list===list && rows.includes(row),
    notify:msg=>sent.push(JSON.parse(JSON.stringify(msg)))
  });
  const sync=()=>bubbles.sync(session,rows);
  function add(text) {
    const row={host:element(),footer:element(),key:String(rows.length)};
    row.row=row;
    row.node={innerText:text,closest:()=>row.host};
    rows.push(row);
    sync();
    return row;
  }
  return {session,rows,sent,bubbles,sync,add,service:id=>bubbles.dispatch({
    type:'bubbleService', service:id?{id,host:'api.example.test'}:null
  })};
}
function ui(row) {
  const block=row.host.children[0], toggle=row.footer.children[0].shadow.children[0];
  const [caption,answer]=block.shadow.children[0].children;
  const [label,retry,remote]=caption.children;
  return {block,toggle,label,retry,remote,answer};
}
const click=button=>button.onclick({isTrusted:true});
const flush=()=>new Promise(r=>setImmediate(r));

test('多条来信按需展开和收起，追加消息不重复挂载，停止时清理所有控件',()=>{
  const s=setup();
  const row=s.add('Three days ago. It was due yesterday.'), first=ui(row);
  const second=ui(s.add('Where is my order?'));
  first.toggle.onclick({isTrusted:false});
  assert.ok(first.block.hidden && second.block.hidden);
  click(first.toggle);
  assert.equal(first.answer.textContent,'三天前。原本应该昨天送到。');
  assert.ok(second.block.hidden);
  click(second.toggle);
  assert.equal(second.answer.textContent,'我的订单到哪里了？');
  s.add('It says “In transit”.');
  assert.equal(row.footer.children.length,1);
  assert.equal(ui(row).toggle,first.toggle);
  assert.equal(first.toggle['aria-expanded'],'true');
  click(first.toggle);
  assert.ok(first.block.hidden && !second.block.hidden);
  assert.equal(first.toggle['aria-expanded'],'false');
  assert.equal(s.sent.length,0);
  s.bubbles.clear();
  assert.ok(s.rows.every(r=>!r.host.children.length && !r.footer.children.length));
});

test('本机翻译按行取消、缓存，收起或复用旧节点后不接收迟到的结果',async()=>{
  const jobs=[];
  const s=setup({
    phrase(){},detect:async()=>'en',
    translate:(text,from,to,signal)=>new Promise(resolve=>jobs.push({text,signal,resolve}))
  });
  const row=s.add('early'), first=ui(row), second=ui(s.add('latest'));
  click(first.toggle);
  click(second.toggle);
  await flush();
  assert.deepEqual(jobs.map(j=>j.text),['early','latest']);
  click(second.toggle);
  assert.equal(jobs[1].signal.aborted,true);
  jobs[1].resolve('过期');
  jobs[0].resolve('较早的消息');
  await flush();
  assert.equal(first.answer.textContent,'较早的消息');
  assert.notEqual(second.answer.textContent,'过期');
  click(first.toggle);
  click(first.toggle);
  await flush();
  assert.equal(jobs.length,2);
  row.node.innerText='edited';
  s.sync();
  assert.notEqual(ui(row).toggle,first.toggle);
  assert.ok(ui(row).block.hidden);
  click(ui(row).toggle);
  await flush();
  s.session.id='2';
  s.sync();
  assert.equal(jobs[2].signal.aborted,true);
  jobs[2].resolve('旧会话结果');
  await flush();
  assert.ok(ui(row).block.hidden);
  assert.notEqual(ui(row).answer.textContent,'旧会话结果');
});

test('配置 API 后仍需单独点击，仅提交该条，原文变化、切客及撤销权限时拒收旧译文',()=>{
  const s=setup();
  s.service('s1');
  const row=s.add('Where is my order?'), a=ui(row);
  const b=ui(s.add('It says “In transit”.'));
  click(a.toggle);
  click(b.toggle);
  assert.equal(s.sent.length,0);
  assert.equal(a.remote.hidden,false);
  click(a.remote);
  click(a.remote);
  assert.deepEqual(s.sent,[{type:'bubbleTranslate',token:1,text:row.node.innerText,serviceId:'s1'}]);
  assert.ok(s.bubbles.dispatch({type:'bubbleCheck',token:1}).ok);
  row.node.innerText='corrected';
  const result=token=>s.bubbles.dispatch({type:'bubbleResult',token,text:'API 结果'}).ok;
  assert.equal(result(1),false);
  s.sync();
  assert.deepEqual(s.sent.at(-1),{type:'bubbleCancel',token:1});
  click(b.remote);
  assert.ok(result(2));
  assert.equal(b.answer.textContent,'API 结果');
  s.service(null);
  assert.ok(b.block.hidden && !b.answer.textContent);
  s.service('s2');
  click(b.toggle);
  click(b.remote);
  s.session.id='2';
  assert.equal(result(3),false);
  s.sync();
  assert.deepEqual(s.sent.at(-1),{type:'bubbleCancel',token:3});
  assert.ok(ui(row).block.hidden);
  s.bubbles.clear();
});

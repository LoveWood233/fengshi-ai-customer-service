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

function setup(t) {
  const context=vm.createContext({
    document:{createElement:element,createElementNS:element},CSSStyleSheet:class {replaceSync(){}},
    setTimeout,clearTimeout
  });
  vm.runInContext(readFileSync(require.resolve('../extension/bubbles.js'),'utf8'),context);
  const sent=[], session={id:'1',list:{}}, rows=[];
  const bubbles=context.FSBubbles.create({
    inspectRow:row=>row, valid:(id,list,row)=>session.id===id && session.list===list && rows.includes(row),
    notify:msg=>sent.push(JSON.parse(JSON.stringify(msg)))
  });
  t.after(()=>bubbles.clear());
  const sync=()=>bubbles.sync(session,rows);
  function add(text) {
    const row={host:element(),footer:element(),key:String(rows.length)};
    row.row=row;
    row.node={innerText:text,closest:()=>row.host};
    rows.push(row);
    sync();
    return row;
  }
  const result=(token,text,error)=>bubbles.dispatch({type:'bubbleResult',token,text,error}).ok;
  return {session,rows,sent,bubbles,sync,add,result,service:id=>bubbles.dispatch({
    type:'bubbleService', service:id?{id,host:'api.example.test'}:null
  })};
}
function ui(row) {
  const block=row.host.children[0], toggle=row.footer.children[0].shadow.children[0];
  const [caption,answer]=block.shadow.children[0].children;
  const [source,retry]=caption.children;
  return {block,toggle,label:toggle.children[1],source,retry,answer};
}
const click=button=>button.onclick({isTrusted:true});

test('多条来信按需展开和收起，追加消息不重复挂载，停止时清理所有控件',t=>{
  const s=setup(t);
  s.service('mmoexp');
  const row=s.add('Three days ago. It was due yesterday.'), first=ui(row);
  const second=ui(s.add('Where is my order?'));
  first.toggle.onclick({isTrusted:false});
  assert.ok(first.block.hidden && second.block.hidden);
  assert.equal(first.label.textContent,'查看翻译');
  assert.deepEqual(s.sent,[]);
  click(first.toggle);
  assert.equal(first.label.textContent,'收起翻译');
  assert.equal(first.source.textContent,'MMOEXP 翻译中…');
  assert.ok(second.block.hidden);
  click(second.toggle);
  assert.deepEqual(s.sent,[
    {type:'bubbleTranslate',token:1,text:row.node.innerText,serviceId:'mmoexp'},
    {type:'bubbleTranslate',token:2,text:'Where is my order?',serviceId:'mmoexp'}
  ]);
  assert.ok(s.result(2,'我的订单到哪里了？'));
  assert.ok(s.result(1,'三天前。原本应该昨天送到。'));
  assert.equal(first.answer.textContent,'三天前。原本应该昨天送到。');
  assert.equal(second.answer.textContent,'我的订单到哪里了？');
  s.add('It says “In transit”.');
  assert.equal(row.footer.children.length,1);
  assert.equal(ui(row).toggle,first.toggle);
  assert.equal(first.toggle['aria-expanded'],'true');
  click(first.toggle);
  assert.ok(first.block.hidden && !second.block.hidden);
  assert.equal(first.toggle['aria-expanded'],'false');
  assert.equal(first.label.textContent,'查看翻译');
  assert.equal(s.sent.length,2);
  s.bubbles.clear();
  assert.ok(s.rows.every(r=>!r.host.children.length && !r.footer.children.length));
});

test('MMOEXP 翻译按行取消、缓存，收起或复用旧节点后不接收迟到的结果',t=>{
  const s=setup(t);
  s.service('mmoexp');
  const row=s.add('early'), first=ui(row), second=ui(s.add('latest'));
  click(first.toggle);
  click(second.toggle);
  assert.deepEqual(s.sent.map(j=>j.text),['early','latest']);
  click(second.toggle);
  assert.deepEqual(s.sent.at(-1),{type:'bubbleCancel',token:2});
  assert.equal(s.result(2,'过期'),false);
  assert.ok(s.result(1,'较早的消息'));
  assert.equal(first.answer.textContent,'较早的消息');
  assert.notEqual(second.answer.textContent,'过期');
  click(first.toggle);
  click(first.toggle);
  assert.equal(first.answer.textContent,'较早的消息');
  assert.equal(first.source.textContent,'MMOEXP 译文');
  assert.equal(s.sent.length,3);
  row.node.innerText='edited';
  s.sync();
  assert.notEqual(ui(row).toggle,first.toggle);
  assert.ok(ui(row).block.hidden);
  click(ui(row).toggle);
  assert.deepEqual(s.sent.at(-1),{type:'bubbleTranslate',token:3,text:'edited',serviceId:'mmoexp'});
  s.session.id='2';
  assert.equal(s.bubbles.dispatch({type:'bubbleCheck',token:3}).ok,false);
  s.sync();
  assert.deepEqual(s.sent.at(-1),{type:'bubbleCancel',token:3});
  assert.equal(s.result(3,'旧会话结果'),false);
  assert.ok(ui(row).block.hidden);
  assert.notEqual(ui(row).answer.textContent,'旧会话结果');
});

test('连接服务不自动翻译，失败可手动重试，原文变化或撤销授权时拒收旧译文',t=>{
  const s=setup(t);
  const row=s.add('Where is my order?'), a=ui(row);
  const b=ui(s.add('It says “In transit”.'));
  click(a.toggle);
  assert.match(a.answer.textContent,/连接 MMOEXP/);
  assert.ok(a.retry.hidden);
  s.service('s1');
  assert.ok(a.block.hidden && !a.answer.textContent);
  assert.equal(s.sent.length,0);
  click(a.toggle);
  assert.deepEqual(s.sent,[{type:'bubbleTranslate',token:1,text:row.node.innerText,serviceId:'s1'}]);
  assert.ok(s.bubbles.dispatch({type:'bubbleCheck',token:1}).ok);
  row.node.innerText='corrected';
  assert.equal(s.result(1,'旧原文的译文'),false);
  s.sync();
  assert.deepEqual(s.sent.at(-1),{type:'bubbleCancel',token:1});
  click(b.toggle);
  assert.ok(s.result(2,undefined,'模拟失败'));
  assert.equal(b.answer.textContent,'模拟失败');
  assert.equal(b.retry.hidden,false);
  click(b.retry);
  click(b.retry);
  assert.deepEqual(s.sent.slice(-2).map(msg=>msg.token),[2,3]);
  assert.ok(s.result(3,'API 结果'));
  assert.equal(b.answer.textContent,'API 结果');
  assert.ok(b.retry.hidden);
  click(ui(row).toggle);
  s.service(null);
  assert.ok(b.block.hidden && !b.answer.textContent);
  assert.deepEqual(s.sent.at(-1),{type:'bubbleCancel',token:4});
  assert.equal(s.result(4,'旧服务的译文'),false);
  s.service('s2');
  click(b.toggle);
  assert.deepEqual(s.sent.at(-1),{type:'bubbleTranslate',token:5,text:'It says “In transit”.',serviceId:'s2'});
  s.bubbles.clear();
  assert.deepEqual(s.sent.at(-1),{type:'bubbleCancel',token:5});
});

'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../extension/live.js'), 'utf8');

// 只提供读接口，按员工端的选择器返回虚构节点。
function element(children = {}, flags = []) {
  return {
    visibility:'visible', getClientRects:()=>[{}],
    matches:selector=>flags.includes(selector),
    closest(selector) { return selector.split(',').some(this.matches) ? this : null; },
    querySelectorAll:selector=>children[selector] || [],
    querySelector(selector) { return selector.split(',').flatMap(s=>this.querySelectorAll(s))[0]; }
  };
}
function message(text, flags) {
  return element({'.msg-bubble':[Object.assign(element(), {innerText:text})]}, flags);
}
function setup(sessionId, url='https://desk.example/chat', fields, bubbles) {
  const cards = [element()], rows = [message(' Where is my order? ')];
  const transcriptRows = [], details = [];
  cards[0].idValue = sessionId;
  cards[0].getAttribute = function(name) { return name === 'data-id' ? this.idValue : null; };
  const lists = [element({
    '.m-ct-message .msg-text.msg-left, .m-ct-message .msg-richtext.msg-left':rows,
    '.m-ct-message .msg-text, .m-ct-message .msg-richtext':transcriptRows
  })], empty = [];
  const roots = [element({
    '.m-chat-session .m-session-card.z-crt':cards,
    '.m-chat-pannel .m-chat-pannel-list':lists,
    '.m-chat-empty':empty
  })];
  const window = new EventTarget(), location = new URL(url);
  window.navigation = new EventTarget();
  const document = Object.assign(new EventTarget(), element({
    '.m-kefu-chat':roots, '.m-chat-helper .m-session-info-detail .ant-row':details
  }), {body:{}});
  let changed, timer;
  const snapshots = [];
  const scope = {window, document, location, FSBubbles:bubbles, getComputedStyle:el=>el,
    setTimeout(fn) { timer = fn; return 1; }, clearTimeout() { timer = null; },
    MutationObserver:class {
      constructor(fn) { changed = fn; }
      observe() {}
      disconnect() { changed = null; }
    }
  };
  if (fields) {
    scope.FSFields = {create:()=>fields};
    cards[0].isConnected = lists[0].isConnected = true;
  }
  vm.runInNewContext(source,scope);
  const desk = scope.FSLive.connect({url:location.origin + location.pathname,embedded:!!fields},
    msg=>snapshots.push(JSON.parse(JSON.stringify(msg))));
  return {cards, rows, lists, roots, empty, window, document, location, desk, snapshots,
    transcriptRows, details, transcript(version = snapshots.at(-1).version) {
      return JSON.parse(JSON.stringify(desk.dispatch({type:'transcript',version})));
    },
    reference(version = snapshots.at(-1).version) {
      return JSON.parse(JSON.stringify(desk.dispatch({type:'reference',version})));
    },
    last:()=>snapshots.at(-1), changed:()=>changed?.(), disconnected:()=>!changed && !timer,
    hidden(value){ document.hidden = value; document.dispatchEvent(new Event('visibilitychange')); },
    scan(){ changed?.(); timer?.(); }};
}

test('页内表单按会话启用，只处理新来信，切换时立即拒绝延迟的回复和资料请求',()=>{
  const writes = [], form = {};
  const s = setup('101','https://demo.servehub.aiconn.com/chat/',{
    profile:()=>form,
    fillProfile(ctx){writes.push([ctx.id,ctx.text]);return {fields:['邮箱']};},
    fillReply(ctx,text){writes.push([ctx.id,text]);return {ok:true};}
  });
  assert.equal(s.last().data.profile.enabled,false);
  assert.equal(s.last().data.canFill,true);
  const enable = ()=>s.desk.dispatch({type:'autoProfile',enabled:true,version:s.last().version});
  assert.ok(enable().enabled);
  s.scan();
  s.rows.push(message('robin@example.test'));
  s.scan();
  assert.deepEqual(s.last().data.profile,{enabled:true,fields:['邮箱']});
  assert.deepEqual(writes,[['101','Where is my order?'],['101','robin@example.test']]);
  const version = s.last().version;
  s.cards[0].idValue = '102';
  s.rows.push(message('second@example.test'));
  assert.ok(s.desk.dispatch({type:'fillReply',text:'stale',version}).error);
  assert.ok(s.desk.dispatch({type:'autoProfile',enabled:true,version}).error);
  assert.equal(s.last().data.profile.enabled,false);
  assert.equal(writes.length,2);
  assert.ok(s.desk.dispatch({type:'fillReply',text:'current',version:s.last().version}).ok);
  assert.deepEqual(writes.at(-1),['102','current']);
  assert.ok(enable().enabled);
  s.hidden(true);
  let reads = 0;
  const latest = message('');
  Object.defineProperty(latest.querySelector('.msg-bubble'),'innerText',{
    get(){ reads++; return 'latest@example.test'; }
  });
  s.rows.push(message('hidden@example.test'),latest);
  s.scan();
  assert.equal(reads,0);
  assert.equal(writes.length,4);
  s.hidden(false);
  assert.equal(s.last().data.profile.enabled,true);
  assert.deepEqual(writes.slice(4),[['102','latest@example.test']]);
  s.hidden(true);
  s.hidden(false);
  assert.equal(s.last().data.profile.enabled,true);
  assert.equal(writes.length,5);
  s.desk.close();
});

function autoProfileDesk() {
  const writes = [], form = {mail:'',visible:true};
  const s = setup('101','https://demo.servehub.aiconn.com/chat/',{
    profile:()=>form.visible ? form : null,
    fillProfile(ctx){
      writes.push(ctx.text);
      form.mail = ctx.text;
      return {fields:['邮箱']};
    }
  });
  s.rows[0] = transcriptRow('left','first@example.test',{id:'1'});
  s.scan();
  const toggle = enabled=>s.desk.dispatch({type:'autoProfile',enabled,version:s.last().version});
  assert.equal(toggle(true).enabled,true);
  assert.equal(form.mail,'first@example.test');
  form.mail = ''; // 客服手动清空，切回时不能重填。
  return Object.assign(s,{form,writes,toggle});
}

test('切回同一会话或重新打开客户资料时不重填相同编号的消息，只补处理暂停期间的新来信',()=>{
  const s = autoProfileDesk();
  s.hidden(true);
  s.rows[0] = transcriptRow('left','first@example.test',{id:'1'});
  s.hidden(false);
  assert.equal(s.last().data.profile.enabled,true);
  assert.equal(s.form.mail,'');
  s.form.visible = false;
  s.details.push(detail('101'));
  s.scan();
  s.rows.push(transcriptRow('left','second@example.test',{id:'2'}));
  s.scan();
  assert.equal(s.last().data.profile.enabled,true);
  assert.equal(s.form.mail,'');
  s.details.pop();
  s.form.visible = true;
  s.scan();
  assert.equal(s.last().data.profile.enabled,true);
  assert.equal(s.form.mail,'second@example.test');
  s.rows.pop();
  s.scan();
  assert.deepEqual(s.writes,['first@example.test','second@example.test']);
  s.desk.close();
});

test('切换到其他软件期间暂停写入，窗口重新获得焦点后仅处理一次新来信',()=>{
  const s = autoProfileDesk();
  s.document.hasFocus = ()=>false;
  s.window.dispatchEvent(new Event('blur'));
  s.rows.push(message('second@example.test'));
  s.scan();
  assert.equal(s.last().data.profile.enabled,true);
  assert.equal(s.form.mail,'');
  s.document.hasFocus = ()=>true;
  s.window.dispatchEvent(new Event('focus'));
  s.window.dispatchEvent(new Event('focus'));
  assert.equal(s.last().data.profile.enabled,true);
  assert.deepEqual(s.writes,['first@example.test','second@example.test']);
  s.desk.close();
});

test('后台更换会话、会话编号冲突或手动关闭后，切回时不恢复自动填写',()=>{
  for (const reason of ['changed','conflict','disabled']) {
    const s = autoProfileDesk();
    if (reason === 'disabled') assert.equal(s.toggle(false).enabled,false);
    s.hidden(true);
    if (reason === 'changed') s.cards[0].idValue = '102';
    if (reason === 'conflict') s.details.push(detail('102'));
    s.rows.push(message('second@example.test'));
    s.hidden(false);
    s.details.length = 0;
    s.scan();
    assert.equal(s.last().data.profile.enabled,false,reason);
    assert.deepEqual(s.writes,['first@example.test'],reason);
    s.desk.close();
  }
});

test('未嵌入、缺少会话编号或非员工工作台时不暴露任何填写能力',()=>{
  for (const s of [setup('101','https://demo.servehub.aiconn.com/chat/'),
    setup(undefined,'https://demo.servehub.aiconn.com/chat/',{}),setup('101','https://desk.example/chat',{})]) {
    assert.equal(s.last().data.profile,undefined);
    assert.equal(s.last().data.canFill,undefined);
    for (const type of ['fillReply','autoProfile'])
      assert.ok(s.desk.dispatch({type,text:'reply',enabled:true,version:s.last().version}).error);
    s.desk.close();
  }
});

test('没有会话、无唯一工作台、选中项或消息列表时清除正文',()=>{
  for (const group of ['empty','roots','cards','lists']) {
    const s = setup();
    s[group].push(element());
    s.scan();
    assert.deepEqual(s.last().data,{status:group==='empty'?'empty':'unknown',text:''});
    s[group].length = 0;
    s.scan();
    assert.equal(s.last().data.text,group==='empty'?'Where is my order?':'');
  }
});

test('只读取最新可见客户文字，跳过隐藏、撤回和私密消息',()=>{
  const s = setup();
  s.rows.push(message(' Hello! '), message('secret',['.z-private']), message('withdrawn',['.z-withdraw']),
    Object.assign(message('hidden'),{parentElement:{opacity:'0'}}));
  s.scan();
  assert.deepEqual(s.last(), {type:'snapshot',version:2,data:{status:'ready',text:'Hello!'}});
  s.document.hidden = true;
  s.document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(s.last().data,{status:'hidden',text:''});
});

test('消息方向冲突、气泡不唯一或含有引用时暂停，不回退到更早的来信',()=>{
  for (const row of [message('conflict',['.msg-right']),
    element({'.msg-bubble':[element(),element()]}),
    element({'.msg-bubble':[Object.assign(element({'.msg-quote':[element()]}),{innerText:'quote'})]})]) {
    const s = setup();
    s.rows.push(row);
    s.scan();
    assert.deepEqual(s.last().data,{status:'waiting',text:''});
  }
});

test('切换会话时拒绝复用旧正文及旧版本，只允许当前版本的 check',()=>{
  const s = setup();
  const check = version=>s.desk.dispatch({type:'check',version});
  const old = s.last().version;
  assert.equal(check(old).ok,true);
  for (const type of ['fill','readDraft','captions']) assert(s.desk.dispatch({type,version:old}).error);
  s.cards[0] = element();
  assert(check(old).error);
  assert.deepEqual(s.last().data,{status:'waiting',text:''});
  s.rows[0].querySelector('.msg-bubble').innerText = 'こんにちは';
  s.scan();
  assert.deepEqual(s.last().data,{status:'ready',text:'こんにちは'});
  assert(check(old).error);
  assert(check(s.last().version).ok);
});

test('路由改变或退出页面时断开，手动关闭也取消尚未执行的扫描',()=>{
  for (const event of ['hashchange','popstate','pagehide','close']) {
    const s = setup();
    s.changed();
    if (event === 'hashchange') s.location.hash = '#settings';
    if (event === 'popstate') s.location.search = '?view=other';
    if (event === 'close') s.desk.close();
    else {
      s.window.dispatchEvent(new Event(event));
      assert.equal(s.last().data,null);
    }
    assert(s.disconnected());
    const count = s.snapshots.length;
    s.scan();
    assert(s.desk.dispatch({type:'check',version:s.last().version}).error);
    assert.equal(s.snapshots.length,count);
  }
});

test('海外同一租户 /chat 查询串与尾斜线改变保持连接，离开聊天路径即断开',()=>{
  const base='https://test.servehub.aiconn.com';
  for (const other of [base+'/login',base+'/chat/archive',base+'/chat//',base+'/chat#settings',
      'https://other.servehub.aiconn.com/chat','https://user@test.servehub.aiconn.com/chat']) {
    const s=setup('100',base+'/chat/?open=1');
    s.location.href=base+'/chat?open=2';
    s.window.navigation.dispatchEvent(new Event('currententrychange'));
    s.location.search='?open=3';
    s.window.dispatchEvent(new Event('popstate'));
    assert.equal(s.snapshots.length,1);
    assert.equal(s.last().data.status,'ready');
    s.location.href=other;
    s.window.navigation.dispatchEvent(new Event('currententrychange'));
    assert.equal(s.last().data,null);
    assert(s.disconnected());
  }
});

test('同一会话卡片重绘、工作台短暂移除再挂载都能恢复，旧版本已失效',()=>{
  const s=setup('100');
  const old=s.last().version;
  s.cards[0]=Object.assign(element(),{getAttribute:()=> '100'});
  s.scan();
  assert.deepEqual(s.last().data,{status:'ready',text:'Where is my order?',resumed:true});
  assert(s.desk.dispatch({type:'check',version:old}).error);
  const root=s.roots.pop();
  s.scan();
  assert.deepEqual(s.last().data,{status:'unknown',text:''});
  s.roots.push(root);
  s.scan();
  assert.deepEqual(s.last().data,{status:'ready',text:'Where is my order?'});
});

test('隐藏时不读取后台文字，返回只恢复相同会话的草稿，阻止隐藏版本的命令',()=>{
  const s=setup('100');
  const node=s.rows[0].querySelector('.msg-bubble');
  let reads=0, text=' Where is my order? ';
  Object.defineProperty(node,'innerText',{get(){ reads++; return text; }});
  for (let i=0;i<2;i++) {
    const last=s.last().version;
    s.hidden(true);
    assert.deepEqual(s.last().data,{status:'hidden',text:''});
    assert(s.desk.dispatch({type:'check',version:s.last().version}).error);
    const count=reads;
    s.scan();
    assert.equal(reads,count);
    s.hidden(false);
    assert(s.desk.dispatch({type:'check',version:last}).error);
    assert.deepEqual(s.last().data,{status:'ready',text:text.trim(),resumed:true});
  }
  s.hidden(true);
  text='New question';
  s.hidden(false);
  assert.deepEqual(s.last().data,{status:'ready',text,sameSession:true});
  s.hidden(true);
  s.cards[0].idValue='101';
  s.hidden(false);
  assert.deepEqual(s.last().data,{status:'waiting',text:''});
  text='Another visitor';
  s.scan();
  assert.deepEqual(s.last().data,{status:'ready',text});
  const unidentified=setup();
  unidentified.hidden(true);
  unidentified.hidden(false);
  assert.deepEqual(unidentified.last().data,{status:'ready',text:'Where is my order?'});
});

test('标签隐藏期间来信撤回，回到此前已见过的无编号气泡也不能恢复旧建议',()=>{
  const s=setup('103');
  s.rows.push(message('Second message'));
  s.scan();
  s.hidden(true);
  s.rows.pop();
  s.hidden(false);
  assert.deepEqual(s.last().data,{status:'ready',text:'Where is my order?',sameSession:true});
});

function staffMessage(parts, extra = {}) {
  const menu = Object.assign(element(),{innerText:'复制 引用'});
  const side = Object.assign(element(),{innerText:'更多'});
  const bubble = element({
    '.msg-text-content':parts,
    ':scope > p > .msg-text-content':parts,
    '.msg-left-right':[side],
    '.msg-action':[menu],
    ...extra
  });
  bubble.innerText = [...parts,side,menu].map(node=>node.innerText).join('\n');
  return element({'.msg-bubble':[bubble]});
}

test('海外员工端只取段落内的客户正文，排除同级操作菜单',()=>{
  const s = setup();
  const text = Object.assign(element(),{innerText:'  Has it shipped? '});
  s.rows.push(staffMessage([text]));
  s.scan();
  assert.deepEqual(s.last().data,{status:'ready',text:'Has it shipped?'});
});

test('海外员工端气泡含菜单但正文缺失、隐藏、重复、位置异常或带引用时暂停',()=>{
  const text = Object.assign(element(),{innerText:'Has it shipped?'});
  const hidden = Object.assign(element(),{innerText:'hidden',visibility:'hidden'});
  for (const row of [
    staffMessage([]),
    staffMessage([hidden]),
    staffMessage([text,Object.assign(element(),{innerText:'second'})]),
    staffMessage([text],{':scope > p > .msg-text-content':[]}),
    staffMessage([text],{'.msg-quote':[element()]})
  ]) {
    const s = setup();
    s.rows.push(row);
    s.scan();
    assert.deepEqual(s.last().data,{status:'waiting',text:''});
  }
});

function transcriptRow(side, text, {id, time, rich = false, flags = [], children = {}} = {}) {
  const node = Object.assign(element(children), {innerText:text});
  const bubble = rich ? Object.assign(element({':scope > .m-cnt':[node], '.msg-action':[element()]}),
    {innerText:text + ' 复制 引用'}) : node;
  const row = element({'.msg-bubble':[bubble]}, [
    '.msg-' + side, rich ? '.msg-richtext' : '.msg-text', ...flags
  ]);
  const host = element({'.msg-text, .msg-richtext':[row],
    '.msg-footer .time':time ? [Object.assign(element(),{innerText:time})] : []});
  host.getAttribute = name=>name === 'data-message-id' ? id : null;
  const closest = row.closest.bind(row);
  row.closest = selector=>selector === '.m-ct-message' ? host : closest(selector);
  return row;
}

test('翻译入口只挂到当前客户的文字行，加载旧记录时同步，不预读正文或更新面板',()=>{
  let current, options, controls, clears = 0;
  const s = setup('101','https://desk.servehub.aiconn.com/chat/',null,{create(opts){
    options=opts;
    return {
      sync(ctx,rows) {
        current=ctx;
        controls=rows ? Array.from(rows,opts.inspectRow).filter(Boolean) : [];
      },
      clear(){ clears++; },
      dispatch(cmd){ return {ok:cmd.token===12}; }
    };
  }});
  const list=s.lists[0];
  list.contains=row=>s.transcriptRows.includes(row);
  const latest=transcriptRow('left','Where is my order?',{id:'last'});
  s.rows.splice(0,1,latest);
  s.transcriptRows.push(latest);
  s.scan();
  assert.equal(controls.length,1);
  const old=transcriptRow('left','',{id:'early',rich:true});
  const node=old.querySelector('.msg-bubble').querySelectorAll(':scope > .m-cnt')[0];
  let reads=0;
  Object.defineProperty(node,'innerText',{get(){reads++;return 'older message';}});
  const version=s.last().version;
  s.transcriptRows.unshift(old,transcriptRow('right','staff'),transcriptRow('left','private',{flags:['.z-private']}),
    transcriptRow('left','gone',{flags:['.z-withdraw']}),transcriptRow('left','image',{children:{img:[element()]}}));
  s.rows.unshift(old);
  s.scan();
  assert.equal(s.last().version,version);
  assert.deepEqual(controls.map(item=>item.key),['early','last']);
  assert.equal(options.valid(current.id,list,old),true);
  assert.equal(reads,0);
  assert.equal(s.desk.dispatch({type:'bubbleCheck',token:12}).ok,true);
  s.cards[0].idValue='102';
  assert.equal(options.valid(current.id,list,old),false);
  s.scan();
  assert.equal(controls.length,0);
  s.desk.close();
  assert.equal(clears,1);
});

function detail(id, label = '会话 ID：') {
  const firstElementChild = {innerText:label};
  return Object.assign(element(), {firstElementChild,children:[firstElementChild,{innerText:id}]});
}

test('会话记录按页面顺序保留双向文字与富文本，只按消息 ID 去重并提取时间',()=>{
  const s = setup();
  s.transcriptRows.push(
    transcriptRow('left','  Where is my order?  ',{id:'1',time:'昨天 9:08'}),
    transcriptRow('right','旧副本',{id:'2'}),
    transcriptRow('right','已发货',{id:'2',rich:true,time:'已读 09:09:03'}),
    transcriptRow('left','谢谢',{id:'3',rich:true}),
    transcriptRow('right','不客气',{id:'4'}),
    transcriptRow('left','谢谢',{id:'5'})
  );
  assert.deepEqual(s.transcript(), {
    ok:true, session:{id:'',verified:false,conflict:false},
    messages:[
      {from:'visitor',text:'Where is my order?',time:'9:08'},
      {from:'staff',text:'已发货',time:'09:09:03'},
      {from:'visitor',text:'谢谢',time:''},
      {from:'staff',text:'不客气',time:''},
      {from:'visitor',text:'谢谢',time:''}
    ]
  });
});

test('会话记录跳过私密、撤回、隐藏、引用和方向冲突项，富文本也不能泄露嵌套私密内容',()=>{
  const s = setup();
  s.transcriptRows.push(
    transcriptRow('left','Where is my order?'),
    transcriptRow('right','内部备注',{flags:['.z-private']}),
    transcriptRow('left','撤回内容',{flags:['.z-withdraw']}),
    Object.assign(transcriptRow('right','隐藏内容'),{visibility:'hidden'}),
    transcriptRow('right','引用',{children:{'.msg-quote':[element()]}}),
    transcriptRow('left','富文本中的备注',{rich:true,children:{'.z-private':[element()]}}),
    transcriptRow('left','方向冲突',{flags:['.msg-right']}),
    transcriptRow('right','方向冲突',{flags:['.msg-wrap.left']})
  );
  assert.deepEqual(s.transcript().messages,[{from:'visitor',text:'Where is my order?',time:''}]);
  const visibleVersion = s.last().version;
  s.document.hidden = true;
  assert(s.transcript(visibleVersion).error);
  assert.equal(s.last().data.status,'hidden');
  assert(s.transcript().error);
});

test('长会话 ID 保持字符串精度，只有唯一可见的同号会话标签才通过核验',()=>{
  const id = '978956789123456789';
  const s = setup(id);
  s.details.push(detail('123','客户 ID'),Object.assign(detail('456'),{visibility:'hidden'}));
  assert.deepEqual(s.transcript().session,{id,verified:false,conflict:false});
  s.details.push(detail('  '+id+'  '));
  assert.deepEqual(s.transcript().session,{id,verified:true,conflict:false});
  for (const labels of [[detail('978956789123456788')],[detail(id),detail(id)]]) {
    s.details.splice(0,s.details.length,...labels);
    const rejected = s.transcript();
    assert.match(rejected.error,/会话 ID/);
    assert(!('messages' in rejected));
  }
});

test('同一选中节点切换 data-id 立即作废旧版本，旧气泡替换前禁止读取会话',()=>{
  const s = setup('101');
  s.details.push(detail('101'));
  s.transcriptRows.push(transcriptRow('left','Where is my order?'));
  const old = s.last().version;
  assert.equal(s.transcript(old).session.verified,true);
  s.cards[0].idValue = '102';
  assert(s.transcript(old).error);
  assert(s.desk.dispatch({type:'check',version:old}).error);
  assert.deepEqual(s.last().data,{status:'waiting',text:''});
  assert(s.transcript().error);
  s.rows[0].querySelector('.msg-bubble').innerText = '新会话';
  s.transcriptRows[0] = transcriptRow('left','新会话');
  s.scan();
  assert.match(s.transcript().error,/会话 ID/);
  s.details[0] = detail('102');
  assert(s.transcript(old).error);
  assert.deepEqual(s.transcript(),{ok:true,session:{id:'102',verified:true,conflict:false},
    messages:[{from:'visitor',text:'新会话',time:''}]});
});

test('同一会话可识别新的访客富文本并提示更新，切换时不误报新消息',()=>{
  const s = setup('100');
  assert.equal(s.last().data.updated,undefined);
  s.rows.push(transcriptRow('left','第二条来信',{rich:true}));
  s.scan();
  assert.equal(s.last().data.text,'第二条来信');
  assert.equal(s.last().data.updated,true);
  s.cards[0].idValue = '101';
  s.rows.splice(0,s.rows.length,message('另一位访客'));
  s.scan();
  assert.equal(s.last().data.updated,undefined);
});

function conversation(id='900000000000000001') {
  const s = setup(id);
  s.rows.length = 0;
  s.add = (side, text, options) => {
    const row = transcriptRow(side,text,options);
    s.transcriptRows.push(row);
    if (side === 'left') s.rows.push(row);
    return row;
  };
  return s;
}

test('不同客户的相同文字可复用节点，必须等旧消息编号也变化后才恢复',()=>{
  const s=conversation('101');
  let mid='old-message';
  const row=s.add('left','Same phrase',{id:mid});
  row.closest('.m-ct-message').getAttribute=()=>mid;
  s.scan();
  const old=s.last().version;
  s.cards[0].idValue='102';
  s.scan();
  assert.deepEqual(s.last().data,{status:'waiting',text:''});
  assert(s.reference(old).error);
  mid='new-message';
  s.scan();
  assert.deepEqual(s.last().data,{status:'ready',text:'Same phrase'});
  assert(s.reference().ok);
  s.cards[0].idValue='103';
  s.rows[0]=s.transcriptRows[0]=transcriptRow('left','Same phrase',{id:mid});
  s.scan();
  assert.deepEqual(s.last().data,{status:'waiting',text:''});
  assert(s.transcript().error);
  s.rows[0]=s.transcriptRows[0]=transcriptRow('left','Third visitor',{id:'third-message'});
  s.scan();
  assert.deepEqual(s.last().data,{status:'ready',text:'Third visitor'});
});

test('换客户时新来信已到但旧气泡仍可见，暂停聊天记录和 MMOEXP 参考，旧行移除后恢复',()=>{
  for (const kind of ['原节点','无编号','丢失编号','重绘副本','客服回复副本','较早的来信副本']) {
    const s = conversation('101');
    const old = 'Where is my order?', question = '模拟结算如何录入优惠码？';
    const prior = s.add('left',old,{id:kind==='无编号' ? '' : 'prior'});
    if (kind==='客服回复副本') s.add('right','模拟客服在核单',{id:'reply'});
    if (kind==='较早的来信副本') s.add('left','Please help',{id:'last'});
    s.scan();
    const before = s.last().version;
    s.hidden(true);
    s.cards[0].idValue = '102';
    s.rows.length=s.transcriptRows.length=0;
    if (kind==='原节点' || kind==='无编号' || kind==='丢失编号') {
      if (kind==='丢失编号') prior.closest('.m-ct-message').getAttribute=()=>'';
      s.rows.push(prior);
      s.transcriptRows.push(prior);
    } else if (kind==='客服回复副本') s.add('right','模拟客服在核单',{id:'reply'});
    else s.add('left',old,{id:'prior'});
    const current = s.add('left',question,{id:'current'});
    s.hidden(false);
    assert.equal(s.last().data.status,'waiting',kind);
    assert.ok(s.reference().error,kind);
    assert.ok(s.transcript().error,kind);
    assert.ok(s.reference(before).error,kind);
    s.rows.splice(0,s.rows.length,current);
    s.transcriptRows.splice(0,s.transcriptRows.length,current);
    s.scan();
    assert.equal(s.last().data.text,question,kind);
    assert.deepEqual(s.reference().messages,[{from:'visitor',text:question,time:''}],kind);
    assert.deepEqual(s.transcript().messages,s.reference().messages,kind);
    s.desk.close();
  }
});

test('复用无编号的同一来信节点时先暂停，确认正文已更新后恢复',()=>{
  const s = conversation('101');
  const row = s.add('left','Where is my order?');
  s.scan();
  s.cards[0].idValue = '102';
  s.scan();
  assert.ok(s.reference().error);
  row.querySelector('.msg-bubble').innerText = '模拟结算如何录入优惠码？';
  s.scan();
  assert.deepEqual(s.reference().messages.map(x=>x.text),['模拟结算如何录入优惠码？']);
  s.desk.close();
});

test('同会话消息重绘、不同会话相同文字、已隐藏的旧气泡都不影响合法上下文',()=>{
  const s = conversation('101');
  const old = s.add('left','同一句话',{id:'prior'});
  s.scan();
  const current = s.add('left','模拟结算如何录入优惠码？',{id:'current'});
  s.rows[0]=s.transcriptRows[0]=transcriptRow('left','同一句话',{id:'prior'});
  s.scan();
  assert.deepEqual(s.reference().messages.map(x=>x.text),['同一句话','模拟结算如何录入优惠码？']);
  s.cards[0].idValue = '102';
  old.visibility = current.visibility = 'hidden';
  s.rows[0]=s.transcriptRows[0]=old;
  s.add('left','同一句话',{id:'new'});
  s.scan();
  assert.deepEqual(s.reference().messages.map(x=>x.text),['同一句话']);
  old.visibility = 'visible';
  s.scan();
  assert.ok(s.transcript().error);
  old.visibility = 'hidden';
  s.scan();
  assert.deepEqual(s.transcript().messages.map(x=>x.text),['同一句话']);
  s.desk.close();
});

test('业务参考按需取最近 8 条并校验最新来信，不返回会话号或消息 ID，原记录仍为 50 条',()=>{
  const s = conversation();
  for (let i=0; i<51; i++) s.add('left','消息'+i,{id:'private-'+i});
  s.add('right','客服说明',{time:'昨日 10:20',rich:true});
  s.add('right','不应读取',{flags:['.z-private']});
  s.add('left','最后一条',{time:'10:22:33',id:'visitor-msg-id'});
  s.scan();
  const transcript=s.transcript();
  assert.equal(transcript.messages.length,50);
  assert.equal(transcript.messages[0].text,'消息3');
  const view=s.reference();
  assert.deepEqual(view,{ok:true,answered:false,messages:transcript.messages.slice(-8)});
  assert.deepEqual(view.messages.at(-2),{from:'staff',text:'客服说明',time:'10:20'});
  assert.deepEqual(view.messages.at(-1),{from:'visitor',text:'最后一条',time:'10:22:33'});
  assert(!JSON.stringify(view).includes('private-'));
  assert(!JSON.stringify(view).includes('visitor-msg-id'));
});

test('相同文字和编号的另一条记录也不能替代当前节点，最近 8 条中缺少当前来信时拒绝业务参考',()=>{
  const s=conversation();
  const selected=s.add('left','同样文字',{id:'msg1'});
  s.scan();
  s.transcriptRows[0]=transcriptRow('left','同样文字',{id:'msg1'});
  assert.deepEqual(Object.keys(s.reference()),['error']);
  s.transcriptRows[0]=selected;
  for (let i=0;i<8;i++) s.add('right','回复'+i);
  s.scan();
  assert.equal(s.last().data.answered,true);
  assert.deepEqual(Object.keys(s.reference()),['error']);
});

test('卡片编号缺失、会话冲突、切换、隐藏或关闭后不返回业务参考，冲突时 check 失败且撤销先前版本',()=>{
  const s=conversation('');
  s.add('left','一条来信',{id:'11'});
  s.scan();
  assert.deepEqual(Object.keys(s.reference()),['error']);
  s.cards[0].idValue='101';
  s.rows.length=s.transcriptRows.length=0;
  s.add('left','新的来信',{id:'12'});
  s.scan();
  const first=s.last().version;
  assert(s.reference().ok);
  s.details.push(detail('102'));
  assert.match(s.desk.dispatch({type:'check',version:first}).error,/会话 ID/);
  assert.deepEqual(s.last().data,{status:'waiting',text:''});
  assert.deepEqual(Object.keys(s.reference()),['error']);
  s.details[0]=detail('101');
  assert(s.reference(first).error);
  assert(s.reference().ok);
  const second=s.last().version;
  s.cards[0].idValue='102';
  s.details[0]=detail('102');
  assert(s.reference(second).error);
  assert(s.reference().error);
  s.document.hidden=true;
  assert(s.reference().error);
  s.desk.close();
  assert(s.reference().error);
});

test('同一来信气泡原文不变但编号发生变化时，旧建议失效且不会泄露编号',()=>{
  const s=conversation();
  const row=s.add('left','好的',{id:'first-id'});
  s.scan();
  const old=s.last().version;
  row.closest('.m-ct-message').getAttribute=()=> 'second-id';
  assert(s.reference(old).error);
  assert.equal(s.last().version,old+1);
  assert.deepEqual(s.last().data,{status:'ready',text:'好的',updated:true});
  assert.equal(s.reference().messages.at(-1).text,'好的');
  // 仅重新绘制同一编号和同一正文不提示来信更新。
  s.rows[0]=s.transcriptRows[0]=transcriptRow('left','好的',{id:'second-id'});
  s.scan();
  assert.equal(s.last().data.updated,undefined);
});

test('已回复状态立即作废旧请求，扫描时不读取历史与客服正文，收到下一条来信时恢复',()=>{
  const s=conversation();
  let reads=0;
  function watch(row,text) {
    Object.defineProperty(row.querySelector('.msg-bubble'),'innerText',{get(){ reads++; return text; }});
  }
  watch(s.add('left','旧消息'),'旧消息');
  s.add('left','还要多久？',{id:'latest'});
  s.add('right','私密',{flags:['.z-private']});
  s.add('right','撤回',{flags:['.z-withdraw']});
  s.add('right','错误方向',{flags:['.msg-left']});
  s.add('right','隐藏').visibility='hidden';
  s.scan();
  assert.equal(s.last().data.answered,undefined);
  const previous=s.last().version;
  watch(s.add('right','稍等',{id:'response'}),'稍等');
  assert(s.desk.dispatch({type:'check',version:previous}).error);
  assert.deepEqual(s.last().data,{status:'ready',text:'还要多久？',answered:true});
  assert.equal(reads,0);
  assert.deepEqual(s.reference(),{ok:true,answered:true,messages:[
    {from:'visitor',text:'旧消息',time:''},{from:'visitor',text:'还要多久？',time:''},
    {from:'staff',text:'稍等',time:''}
  ]});
  assert.equal(reads,2);
  const priorReply=s.last().version;
  s.add('right','补充说明',{rich:true});
  s.scan();
  assert.equal(s.last().version,priorReply+1);
  assert.equal(s.last().data.answered,true);
  assert.equal(s.last().data.updated,undefined);
  s.add('left','谢谢',{id:'next'});
  s.scan();
  assert.deepEqual(s.last().data,{status:'ready',text:'谢谢',updated:true});
  assert.equal(s.reference().answered,false);
});

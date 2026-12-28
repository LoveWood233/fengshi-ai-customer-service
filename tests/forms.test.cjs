'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const sources = ['order-rules','contact','forms'].map(name=>
  require('node:fs').readFileSync(require.resolve('../extension/'+name+'.js'),'utf8'));

// 只模拟海外工作台客户资料与 Quill 的必要接口。使用真实提取器，不连接工作台。
function setup(offline = false) {
  const inputs = [], events = [], commands = [];
  const selection = {removeAllRanges(){},addRange(range){this.anchorNode = range.start;}};
  const document = {
    activeElement:null, getSelection:()=>selection,
    createRange:()=>({selectNodeContents(node){this.start = node;},collapse(){}}),
    execCommand(...args) { commands.push(args); this.activeElement.textContent = args[2]; return true; }
  };
  class Control {
    constructor(tagName) {
      Object.assign(this,{tagName,isConnected:true,type:'text',dataset:{},maxLength:-1,raw:''});
    }
    get value() { return this.raw; }
    set value(value) { this.raw = value; }
    closest(selector) {
      if (selector === '.ant-form-item') return {querySelector:()=>this.label};
      return selector.split(',').includes(this.ancestor) ? this : null;
    }
    dispatchEvent(event) { events.push([this.id,event.type,event.bubbles]); this.onInput?.(); }
    focus() { document.activeElement = this; this.onFocus?.(); }
  }
  const form = {
    dataset:{fsProfileSession:'A'},
    closest:selector=>selector.split(',').includes(form.ancestor) ? form : null,
    querySelectorAll:selector=>selector === 'input,textarea' ? inputs : [],
    contains:node=>inputs.includes(node)
  };
  function field(id,title,props={}) {
    const node = Object.assign(new Control(id === 'notes' ? 'TEXTAREA' : 'INPUT'),
      {id,label:{htmlFor:id,textContent:title},dataset:{fsContact:id}},props);
    inputs.push(node);
    return node;
  }
  const editor = Object.assign(new Control(offline ? 'TEXTAREA' : 'DIV'),{
    id:'draft',dataset:{fsReplySession:'A'},textContent:'',firstElementChild:{},
    classList:{contains:name=>name === 'ql-blank'},
    contains:node=>node === editor.firstElementChild,
    querySelector:selector=>selector.includes('img') && editor.image
  });
  const root = {
    [offline ? '[data-fs-profile-session]' :
      '.m-chat-helper .m-customer-profile .m-userInfo-personalInfo form.ant-form']:form,
    [offline ? 'textarea[data-fs-reply]' :
      '.m-chat-pannel .m-chat-edotor-pannel .editwrap .quill .ql-editor[contenteditable="true"]']:editor
  };
  const context = {id:'A',root,status:'ready',text:
    'Mobile: +44 7700 900123\nPhone: +44 20 7946 0123\nMail: robin@example.test\nOrder ID: FS-20261224-001'};
  const sandbox = vm.createContext({document,HTMLInputElement:Control,HTMLTextAreaElement:Control,Event});
  for (const source of sources) vm.runInContext(source,sandbox);
  const visible = node=>node && !node.hidden;
  const api = sandbox.FSFields.create({
    offline,visible,valid:c=>!document.hidden && c.id === 'A',
    one:(parent,selector)=>visible(parent[selector]) ? parent[selector] : null
  });
  return {document,events,commands,form,field,context,editor,
    fill:()=>api.fillProfile(context,form),reply:text=>api.fillReply(context,text)};
}

test('海外客户资料只认对应标签，电话和订单号没有专栏时合并到空白访客备注',()=>{
  const s = setup();
  const mobile = s.field('mobile','Mobile Phone Number',{type:'tel'});
  const email = s.field('email',' Mail: ',{type:'email'});
  const notes = s.field('notes','Visitor notes');
  const other = [s.field('name','Name'),s.field('address','Address'),s.field('ticket','Mail',{ancestor:'.m-CreateForm'})];
  assert.equal(s.fill().reason,'');
  assert.equal(mobile.value,'+447700900123');
  assert.equal(email.value,'robin@example.test');
  assert.equal(notes.value,'电话：+442079460123\n订单号：FS-20261224-001');
  assert(other.every(node=>node.value === ''));
  assert.deepEqual(s.events.map(e=>e[0]).sort(),['email','mobile','notes']);
  for (const [,type,bubbles] of s.events) assert(type === 'input' && bubbles);
});

test('已有专栏优先，有值或同名冲突时不改写也不绕道备注',()=>{
  const s = setup();
  const phone = s.field('phone','Landline number');
  const order = s.field('order','Order No.',{value:'ORIGINAL'});
  const notes = s.field('notes','访客备注');
  s.field('other','订单编号');
  assert.deepEqual([...s.fill().fields],['电话']);
  assert.equal(phone.value,'+442079460123');
  assert.equal(order.value,'ORIGINAL');
  assert.equal(notes.value,'');
  assert.deepEqual(s.events,[['phone','input',true]]);
});

test('保留已有备注、已有手机和正在编辑的邮箱，跳过隐藏、错配、只读和过短的控件',()=>{
  for (const props of [{hidden:true},{readOnly:true},{disabled:true},{maxLength:2},
    {label:{textContent:'Phone',htmlFor:'other'}}]) {
    const s = setup();
    s.field('phone','Phone',props);
    const notes = s.field('notes','Visitor notes',{value:'已核对'});
    const mobile = s.field('mobile','Mobile Phone Number',{value:'原值'});
    s.document.activeElement = s.field('email','Mail');
    assert.equal(s.fill().fields.length,0);
    assert.equal(notes.value,'已核对');
    assert.equal(mobile.value,'原值');
    assert.deepEqual(s.events,[]);
  }
});

test('禁止写入工单、隐藏资料和非当前会话，写入中途切换也停止',()=>{
  for (const props of [{ancestor:'.m-CreateForm'},{hidden:true}]) {
    const s = setup();
    s.field('mobile','Mobile');
    Object.assign(s.form,props);
    assert.equal(s.fill().fields.length,0);
    assert.deepEqual(s.events,[]);
  }
  const s = setup();
  for (const [id,title] of [['mobile','Mobile'],['email','Mail'],['notes','Visitor notes']]) {
    s.field(id,title,{onInput(){s.context.id = 'B';}});
  }
  assert.equal(s.fill().fields.length,1);
  assert.equal(s.fill().fields.length,0);
  assert(s.reply('Hello').error);
  assert.equal(s.events.length,1);
  assert.deepEqual(s.commands,[]);
});

test('仅向空 Quill 输入框插入一次纯文本，不覆盖草稿或附件，聚焦后再次核对会话',()=>{
  const s = setup();
  assert(s.reply('  <b>Hi</b>\r\nRobin  ').ok);
  assert(s.reply('Overwrite').error);
  assert.deepEqual(s.commands,[['insertText',false,'<b>Hi</b>\nRobin']]);
  for (const props of [{image:true},{ancestor:'.m-chat-helper'},{hidden:true},{onFocus(){this.isConnected=false;}}]) {
    const t = setup();
    Object.assign(t.editor,props);
    assert(t.reply('Hello').error);
    assert.deepEqual(t.commands,[]);
  }
  const t = setup();
  t.editor.onFocus = ()=>{t.document.hidden = true;};
  assert(t.reply('Hello').error);
  assert.deepEqual(t.commands,[]);
});

test('离线资料和回复框必须属于当前会话，保留已有草稿',()=>{
  const s = setup(true);
  const email = s.field('email','');
  s.form.dataset.fsProfileSession = s.editor.dataset.fsReplySession = 'B';
  assert.equal(s.fill().fields.length,0);
  assert(s.reply('Hello').error);
  assert.deepEqual(s.events,[]);
  s.form.dataset.fsProfileSession = s.editor.dataset.fsReplySession = 'A';
  assert.equal(s.fill().fields.length,1);
  assert.equal(email.value,'robin@example.test');
  assert(s.reply('Hello').ok);
  assert(s.reply('Overwrite').error);
  assert.equal(s.editor.value,'Hello');
  assert.deepEqual(s.events,[['email','input',true],['draft','input',true]]);
});

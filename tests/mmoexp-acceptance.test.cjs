'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const vm = require('node:vm');
const source = file=>require('node:fs').readFileSync(require.resolve('../extension/'+file),'utf8');
const rules = source('mmoexp.js');
const catalog = JSON.parse(rules.split('const catalog = ')[1].split('];')[0]+']');
const scope = vm.createContext({});
vm.runInContext(rules,scope);
vm.runInContext(source('business.js'),scope);
const {lookup} = scope.FSMmoexp;
const visitor = text=>({from:'visitor',text});
const staff = text=>({from:'staff',text});
const coupon = '模拟结算如何录入优惠码？';
const after = (...previous)=>lookup(coupon,[...previous.map(visitor),visitor(coupon)]);

test('所有 43 种登记问法都受未结订单、安全问题及已有客服回复约束',()=>{
  for (const row of catalog) {
    for (const text of [row.question,...row.aliases]) {
      const message = visitor(text);
      const pending = lookup(text,[visitor('I am still waiting'),staff('正在查单'),message]);
      assert.equal(pending.route,'order',text);
      assert.equal(pending.matches[0].id,row.id);
      assert.match(pending.warning,/前文/);
      const unsafe = lookup(text,[visitor('My account was hacked'),message]);
      assert.equal(unsafe.route,'human',text);
      assert.equal(unsafe.matches.length,0);
      const answered = lookup(text,[message,staff('已回复')]);
      assert.equal(answered.route,'none',text);
      assert.equal(answered.matches.length,0);
    }
  }
});

test('查找订单号、询问支付方式和购买入门不掩盖同句的异常、实单编号或缺件',()=>{
  for (const [text,id] of [
    ['Where is my order number?','R25'],['我在哪里找我的订单号？','R25'],
    ['What are my payment options?','C16'],['How can I order items?','E03']
  ]) {
    const result = lookup(text);
    assert.equal(result.route,'reference',text);
    assert.equal(result.matches[0].id,id);
    assert.equal(result.matches[0].exact,false);
  }
  for (const text of [
    "My order hasn't arrived. Where can I find my order number?",
    "Where can I find my order ID? I'm still waiting.",
    '我的订单没收到，在哪里找我的订单号？',
    "I placed an order yesterday but I didn't receive my items.",
    'I received my order but some coins are missing.'
  ]) {
    assert.equal(lookup(text).route,'order',text);
    assert.equal(after(text).route,'order',text);
  }
  for (const text of ['Order: FS-20261224-001','订单号：FS-20261224-001','Order ID: ABC123']) {
    assert.equal(lookup(text).topic,'订单线索',text);
    assert.equal(after(text).route,'order',text);
    assert.doesNotMatch(JSON.stringify(lookup(text)),/FS-20261224|ABC123/);
  }
  assert.equal(lookup('Can I order FC25?').route,'none');
});

test('确认收货只消除已解决的进度，保留同时提出的退款和安全问题',()=>{
  const waiting = 'Where is my order?';
  assert.equal(after(waiting,'I received my order').route,'reference');
  assert.equal(after(waiting,'已经收到了').route,'reference');
  for (const text of ['已经收到了，但是要退款','I received it but I want a refund']) {
    assert.equal(after(waiting,text).topic,'退款与售后',text);
  }
  assert.equal(after(waiting,'I received it but my account was hacked.').topic,'安全核查');
  assert.equal(after('My account was hacked','I received my order').topic,'安全核查');
});

test('区分保密咨询、已泄露线索及优惠码失效',()=>{
  assert.equal(lookup('Should I send my password?').route,'reference');
  for (const text of ['I sent my password to a stranger','I sent my OTP by email',
    'I already gave them my password','我发送了验证码','Discount code 123456 is invalid. OTP: 123456']) {
    assert.equal(lookup(text).topic,'安全核查',text);
    assert.equal(lookup(text).matches.length,0);
    assert.equal(after(text).route,'human');
  }
  for (const text of ['My coupon code is invalid.', 'Discount code 123456 is not working.',
    'This promo code expired.', '折扣码已经失效了']) {
    assert.equal(lookup(text).topic,'支付核查',text);
    assert.equal(after(text).route,'order',text);
  }
});

// 只模拟业务卡使用的元素操作，直接执行扩展内的检索、展示和草稿回调。
async function card(text,previous=[]) {
  function el(tag,className='',value='') {
    return {tag,className,textContent:value,children:[],setAttribute(){},
      append(...items){this.children.push(...items);},
      replaceChildren(...items){this.children=items;},
      all(){return [this,...this.children.flatMap(item=>typeof item==='string'?[]:item.all())];}
    };
  }
  const brief = el('section'), edits = [];
  const button = (name,onclick,className)=>Object.assign(el('button',className,name),{onclick});
  scope.FSBusiness.create({
    el,button,icon:()=>el('svg'),brief,library:el('section'),text,enabled:()=>true,current:()=>true,
    read:async ()=>({ok:true,messages:[...previous.map(visitor),visitor(text)]}),
    edit:(...args)=>edits.push(args),limitGeneric(){}
  });
  await new Promise(resolve=>setImmediate(resolve));
  return {edits,find:cls=>brief.all().find(node=>node.className===cls)};
}

test('业务卡展示中文参考来源和草稿题号，核单及安全提示不直接提供草稿',async ()=>{
  const row = catalog.find(r=>r.id==='C02');
  for (const [question,mark] of [[coupon,/登记问法/],['Can I stack two promo codes?',/相关问题/]]) {
    const {edits,find} = await card(question);
    assert.equal(find('faq-id').textContent,row.id);
    assert.match(find('faq-mark').children.at(-1),mark);
    assert.equal(find('answer').textContent,row.answer);
    assert.equal(edits.length,0);
    find('primary').onclick();
    assert.deepEqual(edits,[[row.answer,row.id]]);
  }
  for (const text of ['I sent my OTP by email','I received it but I want a refund']) {
    const {edits,find} = await card(coupon,[text]);
    assert.ok(find('guard-copy'));
    assert.equal(find('answer'),undefined);
    assert.equal(find('primary'),undefined);
    assert.equal(edits.length,0);
  }
});

'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../extension/mmoexp.js'),'utf8');

// 空环境中运行，禁止依赖页面、模型、网络或浏览器存储。
const scope = vm.createContext({});
vm.runInContext(source,scope);
const {lookup,search} = scope.FSMmoexp;
const visitor = text=>({from:'visitor',text,time:'09:00'});
const staff = text=>({from:'staff',text,time:'09:01'});
const ids = rows=>Array.from(rows,r=>r.id);

test('离线会话的标准问句和模拟来信都命中同一条已登记问答，工作台不内置答案',()=>{
  const offline=require('node:fs').readFileSync(require.resolve('../extension_demo/offline.js'),'utf8');
  const samples=JSON.parse(offline.split('const faqSamples = ')[1].split('];')[0]+']');
  assert.deepEqual(samples.map(row=>row[0]),['C02','C01','C16','C25','R25','A03']);
  assert.equal(new Set(samples.map(row=>row[1])).size,samples.length);
  for (const [id,,,,question,alias] of samples) {
    const first=lookup(question,[visitor(question)]);
    const next=lookup(alias,[visitor(question),visitor(alias)]);
    assert.notEqual(alias,question);
    for(const result of [first,next]) {
      assert.equal(result.route,'reference');
      assert.deepEqual(ids(result.matches),[id]);
      const match=result.matches[0];
      assert(match.exact);
      assert.equal(match.question,question);
      assert(match.answer && !offline.includes(match.answer));
    }
  }
});

test('演示目录包含 17 条中文参考和 26 个登记别名，所有登记问法逐字返回原文',()=>{
  const expected = 'A03 A15 C01 C02 C13 C16 C21 C25 C26 E03 R19 R20 R25 T03 T10 T12 T19'.split(' ');
  const data=JSON.parse(source.split('const catalog = ')[1].split('];')[0]+']');
  assert.deepEqual(ids(data),expected);
  assert.deepEqual(ids(search('')),expected);
  const forms = new Set();
  for (const row of data) {
    for (const text of [row.question,...row.aliases]) {
      forms.add(text);
      const result=lookup(text,[visitor(text)]);
      assert.equal(result.route,'reference',text);
      assert.match(result.warning,/人工核对/);
      assert.deepEqual(ids(result.matches),[row.id]);
      const first=result.matches[0];
      assert(first.exact);
      assert.equal(first.question,row.question);
      assert.equal(first.answer,row.answer);
      assert(first.when && first.guard);
      assert.equal(first.when,row.when);
      assert.equal(first.guard,row.guard);
    }
  }
  assert.equal(forms.size,43);
});

test('中文问法按 NFKC、大小写、空白及句尾标点匹配，保留有意义的间隔',()=>{
  for (const text of ['１００ｋ   对应多少点数！？','  100k\t对应多少点数。','100K 对应多少点数?']) {
    const m=lookup(text).matches[0];
    assert(m.exact);
    assert.equal(m.id,'C25');
  }
  for(const [text,id] of [['100K对应多少点数？','C25'],['优惠码填哪儿？','C02']]) {
    const m=lookup(text).matches[0];
    assert.equal(m.id,id);
    assert(!m.exact);
  }
  assert.deepEqual(ids(lookup('示例订单的单号在哪里查看？').matches),['R25']);
});

test('英语、日语和越南语只能命中参考，不能成为中文整句直答',()=>{
  for (const [id,text] of [
    ['C02','Where can I enter a coupon code?'],['C02','クーポンはどこで使えますか？'],
    ['C02','Tôi nhập mã giảm giá ở đâu?'],['C01','How can I buy coins?'],
    ['C01','コインを購入したい'],['C01','Tôi muốn mua vàng'],
    ['C16','Can I pay with a credit card?'],['C21','How to sell my gold?'],
    ['C13','Can I buy coins and avoid a ban?'],['C25','What does 100K mean?'],
    ['C26','FC Points with or without membership?'],['A03','Should I give you my password?'],
    ['A15','Is the transfer market accessible?'],['E03','How do I purchase items?'],
    ['R19','Can I chat in Japanese?'],['R20','How do I find my Monopoly GO User ID?'],
    ['R25','Where can I find my order number?'],['T03','Is the estimated time guaranteed?'],
    ['T10','If I get banned, will I get a refund?'],['T12','How long between orders?'],
    ['T19','An email asks for my credentials. Is it safe?']
  ]) {
    const r=lookup(text);
    assert.equal(r.route,'reference',text);
    assert.equal(r.matches[0].id,id,text);
    assert(!r.matches[0].exact);
    assert.match(r.warning,/人工核对/);
  }
});

test('限制自动匹配和手动检索，返回的内容不可改写快照',()=>{
  for (const q of ['Help me', 'How are you?', 'code', 'items', 'VIP', 'How long does it take?', '50m 金币', '???', '我有个问题', 'こんにちは', null,{}]) {
    const v=lookup(q);
    assert.equal(v.route,'none',String(q));
    assert.equal(v.matches.length,0);
  }
  assert.deepEqual(ids(search('c02')),['C02']);
  assert(ids(search('refund')).includes('T10'));
  assert(ids(search('订单号')).includes('R25'));
  assert.equal(search('???').length,0);
  assert.equal(search('CS-02').length,0);
  assert.equal(lookup('优惠码、付款方式、出售、买游戏币、验证码').matches.length,3);
  const item=search('C02')[0];
  const original=item.answer;
  item.answer='changed';
  assert.equal(lookup('模拟结算如何录入优惠码？').matches[0].answer,original);
});

test('保留上文订单提示，客服已有回复时暂停，访客确认解决后恢复参考',()=>{
  const text='模拟结算如何录入优惠码？';
  assert.match(lookup(text).warning,/上下文有限/);
  const conversation=[visitor('我的订单还没到'),staff('我来核实'),visitor(text)];
  const r=lookup(text,conversation);
  assert.equal(r.route,'order');
  assert.match(r.warning,/前文/);
  assert.equal(r.matches[0].id,'C02');
  assert.equal(lookup(text,[staff('Checking your payment'),visitor(text)]).route,'order');
  assert.equal(lookup(text,[visitor(text),staff('已解答')]).matches.length,0);
  const closed=[...conversation,visitor('订单已解决'),visitor(text)];
  assert.equal(lookup(text,closed).route,'reference');
  assert.equal(lookup(text,[visitor('100K 对应多少点数？'),visitor(text)]).route,'reference');
  assert.equal(lookup(text,[visitor('hello'),visitor(text)]).route,'reference');
});

test('核单、售后、人工和敏感信息提示均无执行承诺，不回显访客原话或凭据',()=>{
  for (const q of ['Where is my order?', 'I have not received my package yet.', 'Can I get a refund?',
    'I paid but have no confirmation', 'Please cancel my order', 'ORDER #12345', '已扣款还能用优惠码吗？',
    '我想退款', '请帮我催单', '注文した商品がまだ届きません。','Tôi vẫn chưa nhận được hàng.']) {
    const result=lookup(q);
    assert.equal(result.route,'order',q);
    assert.match(result.warning,/核实/);
    assert.doesNotMatch(result.warning,/已退款|已催单|已办理|已完成/);
  }
  for (const q of ['Need a human agent','Talk to a real person','I got banned, refund me','转人工',
    'My account was hacked','验证码是 123456','My password is EXAMPLE-ONLY','OTP: 123456']) {
    const result=lookup(q);
    assert.equal(result.route,'human',q);
    assert.equal(result.matches.length,0);
    assert.doesNotMatch(JSON.stringify(result),/EXAMPLE-ONLY|123456|已经转接/);
  }
  assert.equal(lookup('模拟结算如何录入优惠码？',[visitor('OTP: 123456'),visitor('模拟结算如何录入优惠码？')]).route,'human');
});

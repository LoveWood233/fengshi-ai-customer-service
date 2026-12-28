'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../extension/contact.js'),'utf8');
const context = vm.createContext({});
vm.runInContext(require('node:fs').readFileSync(require.resolve('../extension/order-rules.js'),'utf8'),context);
vm.runInContext(source,context);
const extract = text=>({...context.FSContact.extract(text)});

test('单条中英文访客消息同时提取手机号、固定电话、邮箱和订单号',()=>{
  const expected={mobile:'+447700900123',phone:'+442079460123',email:'robin@example.test',order:'FS-20261224-001'};
  for (const text of [
    'Mobile: +44 7700 900123\nPhone: +44 20 7946 0123\nEmail: robin@example.test\nOrder ID: FS-20261224-001',
    '手机：+44 7700 900123\n固定电话：+44 20 7946 0123\n邮箱：robin@example.test\n订单号：FS-20261224-001'
  ]) assert.deepEqual(extract(text),expected);
  assert.deepEqual(extract('手机号是 +86 138 0013 8000，座机：(010) 5555-0199；邮箱：test+gift@shop.example.org。订单号 123456789'),
    {mobile:'+8613800138000',phone:'01055550199',email:'test+gift@shop.example.org',order:'123456789'});
});

test('支持国际号码、全角字符及标注的订单格式，保留原始大小写',()=>{
  assert.deepEqual(extract('My mobile phone number is +1 (202) 555-0101.'),{mobile:'+12025550101'});
  assert.deepEqual(extract('Call me at +1-202-555-0101.'),{phone:'+12025550101'});
  assert.deepEqual(extract('１３８００１３８０００'),{mobile:'13800138000'});
  assert.deepEqual(extract('Robin+test@EXAMPLE.test.'),{email:'Robin+test@EXAMPLE.test'});
  for (const label of ['订单号为','订单编号','Order no.','order_id=','Order number is #','Order #','注文番号：','Mã đơn hàng:'])
    assert.deepEqual(extract(label+'abZ-1234'),{order:'abZ-1234'},label);
  assert.deepEqual(extract('I have not received my order #987654321 yet.'),{order:'987654321'});
});

test('与手机号外形相似的订单号和邮箱绝不重复作为电话',()=>{
  assert.deepEqual(extract('订单号：13800138000，邮箱：13900001111@example.org'),
    {order:'13800138000',email:'13900001111@example.org'});
  assert.deepEqual(extract('Mobile: +1 202 555 0100. Phone: +1 202 555 0100.'),{mobile:'+12025550100'});
});

test('冲突、纠正和否定不覆盖，单个字段冲突不影响独立候选',()=>{
  assert.deepEqual(extract('邮箱 a@example.test 或 b@example.test，订单号 AB-1234'),{order:'AB-1234'});
  assert.deepEqual(extract('Mobile: +44 7700 900123; mobile +44 7700 900124'),{});
  assert.deepEqual(extract('Order ID: A1234, Order ID: B4567'),{});
  assert.deepEqual(extract('Order number: 123456 or 987654'),{});
  assert.deepEqual(extract('订单号是 ORD-10001 或者 ID-10002'),{});
  assert.deepEqual(extract('13800138000，13900139000'),{});
  assert.deepEqual(extract('Order #A1234. Order #A1234.'),{order:'A1234'});
  for(const text of ['不是 13800138000','请勿使用 a@example.org','订单号错了，改成：AB-1234',
    'That is not my email: test@example.test','My old mobile: +44 7700 900123',
    'Email is not robin@example.test','Order number is not 13800138000'])
    assert.deepEqual(extract(text),{},text);
});

test('排除追踪号、凭据、金额、账号、日期和地址中的数字及链接参数',()=>{
  for(const text of ['Tracking number: 13800138000', '账号：13800138000', '验证码 13800138000',
    '账户邮箱 a@example.org','Account: a@example.org','Login email: a@example.org',
    'card number: 13800138000', 'OTP: 13800138000', 'ticket: 13800138000',
    'Order tracking number: 13800138000','Order total: 13800138000',
    'tracking: ZZ-13800138000', 'Price: 13800138000 USD', 'Order 10000 USD',
    'Order: 2026-01-12','Tel: 2026-01-12','Order: 123.45', '13800138000 元',
    'https://example.org/?email=a@example.org&order_id=1234',
    'bad..name@example.org','x@-invalid.test','test@site.example.org@domain.example.org',
    'name@example','此处没有联系信息',null,12,{},'long'.repeat(501)])
    assert.deepEqual(extract(text),{},String(text).slice(0,70));
});

test('同一页面的相邻调用之间不保留候选，长标点噪声无结果',()=>{
  assert.deepEqual(extract('a@example.org'),{email:'a@example.org'});
  assert.deepEqual(extract(''),{});
  for(const c of ['.',' ', '-','1','@'])assert.deepEqual(extract(c.repeat(2000)),{});
});

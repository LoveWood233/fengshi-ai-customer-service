'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
function setup() {
  const scope = vm.createContext({fetch:()=>assert.fail('订单页不能联网')});
  function inject() {
    for (const file of ['core','order-rules','order-samples','order-data']) {
      vm.runInContext(fs.readFileSync(require.resolve('../extension/'+file+'.js'),'utf8'),scope);
    }
  }
  inject();
  const ids = new Map([['robin','1'],['mia','2'],['alex','3'],['yichen','4'],['linh','5']]);
  const select = (sample,text='',id=ids.get(sample) || '99')=>
    scope.FSOrderData.forSession({offline:true,id,sample,text});
  return {api:scope.FSOrderData,fixtures:scope.FSOrderSamples,select,inject};
}
const robin = (fixtures)=>fixtures.forCustomer('robin').orders.find(x=>x.reference.id===601);

test('资料来自已核对的订单行，分页只统计已加载状态，悬停和置顶复用同一资料',()=>{
  const {select}=setup();
  const view=select('robin'), profile=view.member;
  assert.equal(profile.email,'robin@example.test');
  assert.equal(profile.uid,'980006');
  assert.equal(profile.phoneTail,'0123');
  assert.equal(profile.site,'MMOEXP');
  assert.equal(profile.pending,4);
  assert.equal(profile.completed,2);
  assert.doesNotMatch(JSON.stringify(view),/7700|telephone|payer_email|fengxian/);
  assert.equal(select('robin',view.orders.at(-1).orderNo).member,profile);
  const page=select('alex');
  assert.equal(page.total,10);
  assert.equal(page.member.completed,5);
  assert.equal(page.member.pending,0);
  assert.doesNotMatch(JSON.stringify(page.member),/REDACTED/);
});

test('会员风险等级只接受同一 UID 的明确评级，缺失或异常时保持未评级',()=>{
  const {select,api}=setup();
  assert.equal(select('robin').member.riskLevel,'medium');
  assert.equal(select('mia').member.riskLevel,'low');
  assert.equal(select('komori').member.riskLevel,'high');
  assert.equal(select('alex').member.riskLevel,'unrated');
  const row={uid:123,fengxian:{risk:{uid:{value:123,stat:{risk_sum:99}}}},risk_data:{level:'high'}};
  const project=rating=>api.memberProfile([row],[{status:91}],rating);
  for (const rating of [undefined,null,{}, {uid:123,level:0},{uid:123,level:'unknown'},
    {uid:123,level:'[hidden]'},{uid:124,level:'high'},{level:'medium'}]) {
    assert.equal(project(rating).riskLevel,'unrated');
  }
  const profile=project({uid:'123',level:'low',note:'sensitive'});
  assert.equal(profile.riskLevel,'low');
  assert.doesNotMatch(JSON.stringify(profile),/risk_sum|risk_data|fengxian|sensitive/);
});

test('不拼接多个会员、付款邮箱或敏感字段，缺少一致资料时省略相应字段',()=>{
  const {api}=setup();
  const row={uid:123,email:'Test@example.invalid',telephone:'+1 555 0102',first_name:'[REDACTED]',
    country_code:'US',site_id:1,gid:2,payer_email:'private@example.test',lastip:'private',remark:'private'};
  const orders=[{status:101},{status:31}];
  const profile=changes=>api.memberProfile([row,{...row,...changes}],orders);
  assert.equal(profile({email:'other@example.test'}),null);
  for (const uid of [124,'',0,'0',undefined,null]) {
    const other={...row,uid};
    const result=api.memberProfile([row,other],orders,{uid:123,level:'high'});
    assert.equal(result.email,'test@example.invalid');
    assert.equal(result.uid,'');
    assert.equal(result.riskLevel,'unrated');
    assert.equal(result.pending,1);
    assert.equal(result.completed,1);
    assert.equal(api.memberProfile([other],[orders[0]]).completed,1);
  }
  const member=profile({uid:'123',email:'test@example.invalid',telephone:'',country_code:'GB'});
  assert.equal(member.email,'test@example.invalid');
  assert.equal(member.site,'站点 1');
  assert.equal(member.games,'游戏 2');
  assert.equal(member.name+member.phoneTail+member.country,'');
  assert.equal(profile({country_code:' us '}).country,'US');
  assert.doesNotMatch(JSON.stringify(member),/private|555|REDACTED/);
  assert.equal(api.memberProfile([{...row,email:''}],[orders[0]]).email,'');
});

test('同页按完整会话编号缓存已整理的订单，切换、重新注入和后续来信不重新读取',()=>{
  const {fixtures,select,inject}=setup();
  const reads=[],lookup=fixtures.forCustomer;
  const a='900000000000000001', b='900000000000000002';
  fixtures.forCustomer=key=>{reads.push(key);return lookup(key);};
  const first=select('robin','',a);
  const order=first.orders.at(-1);
  assert.equal(select('robin',order.orderNo,a).orders[0],order);
  assert.equal(select('robin','',b).match,undefined);
  assert.equal(select('mia').name,'Mia Chen');
  inject();
  assert.equal(select('robin','any update?',a).orders[0],order);
  assert.equal(select('robin','D000000000000000999',a).orders,first.orders);
  assert.equal(select('mia','',a),null);
  assert.equal(select('robin','',Number(a)),null);
  assert.equal(select('robin','',''),null);
  assert.deepEqual(reads,['robin','robin','mia']);
  const refreshed=setup();
  assert.notEqual(refreshed.select('robin','',a).orders,first.orders);
});

test('空结果和读取失败不会在切换时自动重试，异常不泄露原文',()=>{
  const {fixtures,select,inject}=setup();
  const reads=[];
  fixtures.forCustomer=key=>{
    reads.push(key);
    if (key==='error') throw Error('unsafe-private-data');
    return null;
  };
  for (let i=0; i<3; i++) {
    assert.match(select('empty','','17').note,/暂无模拟订单/);
    const failed=select('error','','18');
    assert.equal(failed.orders.length,0);
    assert.match(failed.note,/加载失败.*重试/);
    assert.doesNotMatch(failed.note,/unsafe-private-data/);
    inject();
  }
  assert.deepEqual(reads,['empty','error']);
});

test('乐乐的两笔验证通过订单使用独立发货信息，首单发货量不等于商品数量',()=>{
  const {select}=setup();
  const {orders}=select('lele','','900000000000001004');
  assert.equal(orders.length,2);
  assert.ok(orders.every(o=>o.status===21));
  assert.equal(orders[0].items.length,2);
  assert.equal(orders[0].shipping.state,'remaining');
  assert.equal(orders[0].shipping.quantity,1);
  assert.equal(orders[1].shipping.state,'unshipped');
  assert.equal(orders[1].shipping.quantity,undefined);
});

test('线上不读取样本，离线仅显示本访客的订单，单号只能重排已绑定的列表',()=>{
  const {api,fixtures,select}=setup();
  const {orders} = select('robin','Please help');
  assert.equal(orders.map(o=>o.status).join(','),'33,31,91,86,101,101');
  assert.equal(orders[2].problemKind,'account');
  assert.equal(orders[4].events.some(e=>e.label==='问题订单'),true);
  assert.equal(orders[4].problemKind,undefined);
  assert.ok(!JSON.stringify(orders).includes('add_info'));
  assert.equal(select('robin',orders[1].orderNo+'9').match,undefined);
  assert.equal(select('robin',orders.at(-1).orderNo).orders[0].status,101);
  assert.match(select('robin',orders.map(o=>o.orderNo).join(' ')).note,/多笔/);
  const mia=select('mia',orders[0].orderNo);
  assert.equal(mia.orders.length,1);
  assert.match(mia.note,/未匹配/);
  assert.ok(!JSON.stringify(mia).includes(orders[0].orderNo));
  assert.equal(select('__proto__').orders.length,0);
  fixtures.forCustomer=()=>assert.fail('生产环境不应访问样本目录');
  assert.equal(api.forSession({offline:false,id:'1',sample:'robin'}),null);
  assert.equal(api.forSession({offline:'true',id:'1',sample:'robin'}),null);
});

test('业务码、订单号和内部编号必须同时通过，禁止回显敏感或无绑定的内容',()=>{
  const {api,fixtures}=setup();
  for (const change of [p=>p.code=401,p=>p.code='1',p=>p.data.list.id++,p=>p.data.list.order_no='D000000000000000602',p=>p.data.list=[]]) {
    const item=robin(fixtures);
    change(item.payload);
    assert.equal(api.project(item),null);
  }
  const input=robin(fixtures);
  const data=input.payload.data, privateText='unsafe-text';
  data.list.note=data.list.add_info=data.list.paytype=data.internal_note=data.game_area=data.server_id=privateText;
  data.risk_data={ip:privateText};
  data.progressConfig[4].title=privateText;
  data.remark=[{content:privateText},{order_id:999,content:privateText}];
  data.orderlog=[
    {order_id:601,order_status:33,content:privateText,admin_id:88888,timestamp:1798200000},
    {order_no:input.reference.orderNo,order_id:602,order_status:101,timestamp:1798200000},
    {order_id:602,order_status:81,timestamp:1798200000},
    {order_status:82,timestamp:1798200000}
  ];
  const detail=api.project(input);
  assert.equal(detail.events.length,1);
  assert.equal(detail.events[0].label,'部分发货');
  assert.equal(detail.operations.length,1);
  assert.equal(detail.operations[0].detail,undefined);
  assert.equal(detail.remarks,1);
  assert.equal(detail.stage,'');
  assert.doesNotMatch(JSON.stringify(detail),/unsafe-text|88888/);
});

test('状态、配置和事件独立，币种与实付不从总额、未完成的退款申请或默认值推断',()=>{
  const {api,fixtures,select}=setup();
  const [shipment,,,partial]=select('robin').orders;
  assert.equal(shipment.stage,'分批交付中');
  assert.equal(shipment.events.length,4);
  assert.equal(shipment.events[0].at,'2026-12-26 09:42:00');
  assert.equal(partial.refund,'USD 9.00');
  assert.equal(partial.paid,'USD 36.00');
  assert.equal(select('yichen').orders[0].reason,'无货');
  assert.equal(select('linh').orders[0].label,'发货完成');
  const sample=fixtures.forCustomer('komori').orders[0];
  const row=sample.payload.data.list;
  row.return_money='4500';
  assert.equal(api.project(sample).refund,'');
  assert.equal(api.project(sample).paid,'JPY 4,500');
  row.status=0;row.amount='100.00';row.pay_money=null;
  assert.equal(api.project(sample).label,'未支付');
  assert.equal(api.project(sample).paid,'');
  assert.equal(api.project(sample).stage,'');
  row.status='999';row.pay_money='EUR 17.00';row.lasttime='2026-02-31 10:00:00';
  assert.equal(api.project(sample).label,'状态待核对');
  assert.equal(api.project(sample).paid,'');
  assert.equal(api.project(sample).updated,'');
});

test('未完成优先于更新更晚的已完成单，明确点名时仍然置顶，切换或外单会清除',()=>{
  const {api,select}=setup();
  const {orders}=select('robin');
  const ids = items=>items.map(o=>o.orderNo.slice(-3)).join(',');
  assert.equal(ids(orders),'601,604,605,602,606,603');
  const old = orders.at(-1).orderNo;
  const pinned = select('robin','请查 '+old.toLowerCase()+'。');
  assert.equal(ids(pinned.orders),'603,601,604,605,602,606');
  assert.equal(pinned.match,old);
  assert.equal(select('robin','Any news?').match,old);
  assert.equal(select('robin',orders[4].orderNo).match,orders[4].orderNo);
  assert.equal(select('mia','Any news?').match,undefined);
  assert.equal(select('robin','D000000000000000101').match,undefined);
  assert.equal(select('robin',old+' '+orders[2].orderNo).match,undefined);
  const mixed = [81,82,83,101,191,34,0,31,86,80].map(status=>({status}));
  assert.equal(api.sortOrders(mixed).map(o=>o.status).join(','),'34,0,31,86,80,81,82,83,101,191');
});

test('按邮箱的列表与单笔详情分开，脱敏字段、外部文本和未返回项不进入订单摘要',()=>{
  const {api,fixtures,select}=setup();
  const {listing}=fixtures.forCustomer('alex');
  const row=listing.data.list[0];
  Object.assign(row,{status_id:'unsafe',email:'unsafe',note:'unsafe',fengxian:{risk:'unsafe'},
    game:{title:'unsafe'},content:'unsafe',paytype_display:'unsafe',remark:'unsafe',add_info:'unsafe'});
  const page=api.projectList(listing);
  assert.equal(page.orders.length,5);
  assert.equal(page.total,10);
  assert.ok(page.orders.every(o=>o.listOnly && !o.events && !o.paid && o.status===101));
  assert.doesNotMatch(JSON.stringify(page),/unsafe|hidden|19\.50/);
  const matched=select('alex',page.orders[4].orderNo);
  assert.equal(matched.orders[0].orderNo,page.orders[4].orderNo);
  assert.equal(matched.orders.length,5);
  assert.match(select('alex','D000000000000000999').note,/已加载/);
  listing.data.list.push(row,{...row,id:1001},{...row,order_no:'D000000000000001111'},null);
  assert.equal(api.projectList(listing).orders.length,5);
  assert.equal(api.projectList({...listing,code:401}).orders.length,0);
  assert.equal(api.projectList({code:1,data:{list:row}}).orders.length,0);
  row.pay_money_format2=['USD','7.20'];
  assert.equal(api.projectList(listing).orders[0].paid,'USD 7.20');
  row.currency_code='JPY';
  assert.equal(api.projectList(listing).orders[0].paid,'');
});

test('单笔详情使用实际区服、已筛选商品、支付状态与区间进度，同秒按日志编号倒序',()=>{
  const {select,api,fixtures}=setup();
  const order = select('robin','D000000000000000603').orders[0];
  assert.equal(order.area,'欧洲区 · PS5');
  assert.equal(order.stage,'已完成');
  assert.equal(order.product,'FC 26');
  assert.equal(order.items[0].quantity,2);
  assert.equal(order.paymentLabel,'已支付');
  assert.equal(order.otherLogs,3);
  assert.equal(order.operations.length,8);
  assert.equal(order.operations.slice(0,3).map(e=>e.label).join(','),'已完成,发货完成,其他操作');
  assert.equal(order.operations[2].detail,'复核两份金币包的交付记录。');
  assert.equal(order.operations[2].id,undefined);
  assert.equal(order.events.map(e=>e.label).join(','),'已完成,发货完成,发货中,验证通过,已支付');
  assert.equal(order.events[0].at,order.events[1].at);
  assert.equal(order.events[0].id,undefined);
  const input = fixtures.forCustomer('robin').orders.find(o=>o.reference.id===603);
  const data = input.payload.data;
  data.orderlog.reverse();
  data.list.paytype_display='paypal';
  data.list.content='<script>should-never-appear</script>';
  data.list.server_name='Asia - West';
  const detail = api.project(input);
  assert.equal(detail.channel,'PayPal');
  assert.equal(detail.events[0].label,'已完成');
  assert.equal(detail.area,'Asia - West');
  assert.ok(!JSON.stringify(detail).includes('should-never-appear'));
  data.list.status=31;
  data.list.payment_status='Pending';
  assert.equal(api.project(input).stage,'');
  assert.equal(api.project(input).paymentLabel,'待核对');
  assert.equal(api.project(input).paid,'');
});

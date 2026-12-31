'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

const email='buyer@example.test', id='900000000000000001';
const first='D123456789012345671', second='D123456789012345672', third='D123456789012345673';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const order=(orderNo,status=31)=>({orderNo,status});

async function setup() {
  const requests=[],ports=[];
  let sequence=0;
  function connect({name}) {
    assert.equal(name,'fs-order-lookup');
    const port={
      onMessage:{addListener:fn=>port.reply=fn},
      onDisconnect:{addListener:fn=>port.lost=fn},
      postMessage:msg=>requests.push({...msg}),
      disconnect(){}
    };
    ports.push(port);
    return port;
  }
  const scope=vm.createContext({
    chrome:{storage:{local:{get:async()=>({})},onChanged:{addListener(){}}},runtime:{connect}},
    crypto:{randomUUID:()=>uuid(++sequence)},queueMicrotask,TextEncoder,
    fetch:()=>assert.fail('不应请求网络')
  });
  for (const file of ['core','order-rules','order-samples','order-data'])
    vm.runInContext(readFileSync(require.resolve('../extension/'+file+'.js'),'utf8'),scope);
  await scope.FSOrderRules.ready;
  const api=scope.FSOrderData;
  const live=(options={})=>api.forLiveSession({id,visitor:{email,uid:'v1'},lookup:{verified:true},text:'',...options});
  const refresh=(options={})=>live({...options,refresh:true});
  const reply=(index,orders,address=email)=>ports[index].reply({done:true,view:{
    verified:true,orders,total:orders.length,member:{email:address}
  }});
  return {api,live,refresh,reply,requests,ports,samples:scope.FSOrderSamples};
}

test('邮箱已核验时即使没有来信也自动查单，同页切回仍使用各自的缓存',async()=>{
  const {live,requests,reply}=await setup();
  assert.ok(live().pending);
  assert.ok(live().pending);
  assert.deepEqual(requests,[{email,session:uuid(1),preferred:''}]);
  reply(0,[order(first)]);
  const another={id:'900000000000000002',visitor:{email:'other@example.test'}};
  assert.ok(live(another).pending);
  reply(1,[order(second)],another.visitor.email);
  assert.equal(live({text:'Any updates?'}).orders[0].orderNo,first);
  assert.equal(live(another).orders[0].orderNo,second);
  assert.equal(requests.length,2);
  assert.notEqual(requests[0].session,requests[1].session);
});

test('刷新不会替代邮箱确认，身份冲突、未加载完和重复点击时不再发送请求',async()=>{
  const {live,refresh,requests,reply}=await setup();
  const candidate={visitor:{uid:'v1'},lookup:{candidate:email}};
  assert.equal(live(candidate).candidate,email);
  refresh(candidate);
  assert.equal(requests.length,0);
  assert.ok(live({...candidate,confirmed:true}).pending);
  refresh(candidate);
  assert.equal(requests.length,1);
  reply(0,[order(first)]);
  for (const changes of [
    {lookup:{stale:true}},{lookup:{reason:'loading'}},{lookup:{conflict:true}},
    {visitor:{email:'different@example.test'}},{visitor:{email,uid:'v2'}}
  ]) refresh(changes);
  assert.equal(requests.length,1);
  assert.ok(refresh(candidate).refreshing);
  refresh(candidate);
  assert.equal(requests.length,2);
  assert.equal(requests[1].email,email);
});

test('手动刷新保留已置顶订单，核验成功后日志与推荐改用新会话和新的原始订单位置',async()=>{
  const {api,live,refresh,requests,reply}=await setup();
  live();
  reply(0,[order(first),order(second)]);
  const pinned=live({text:'Please check '+second});
  assert.equal(pinned.orders[0].orderNo,second);
  assert.equal(api.orderIndex(id,second),2);
  assert.equal(api.binding(id,pinned,false).session,requests[0].session);
  const loading=refresh();
  assert.ok(loading.pending && loading.refreshing);
  assert.equal(loading.match,second);
  assert.equal(loading.verified,false);
  assert.equal(api.orderIndex(id,second),-1);
  assert.deepEqual(requests[1],{email,session:uuid(2),preferred:second});
  reply(1,[order(third),order(first),order(second,101)]);
  const updated=live();
  assert.equal(updated.orders[0].orderNo,second);
  assert.equal(updated.orders[0].status,101);
  assert.equal(updated.match,second);
  assert.ok(updated.refreshedAt>0);
  assert.equal(api.orderIndex(id,second),3);
  assert.deepEqual({...api.binding(id,updated,false)},{context:'linked',session:requests[1].session});
  assert.equal(requests.length,2);
  refresh();
  reply(2,[order(first)]);
  assert.equal(live().match,undefined);
  assert.equal(api.orderIndex(id,second),-1);
});

test('空查询可刷新，未匹配邮箱和断线均不能引用新订单，失败只在手动重试后重新查询',async()=>{
  const {api,live,refresh,ports,requests,reply}=await setup();
  live();
  reply(0,[]);
  assert.equal(live().orders.length,0);
  refresh();
  reply(1,[order(first)],'wrong@example.test');
  assert.equal(live().orders.length,0);
  assert.notEqual(live().verified,true);
  assert.equal(api.orderIndex(id,first),-1);
  assert.equal(requests.length,2);
  refresh();
  ports[2].lost();
  assert.ok(live().failed);
  assert.equal(requests.length,3);
  refresh();
  reply(3,[order(second)]);
  // 失效端口上的旧响应不能覆盖重试结果。
  reply(2,[order(first)]);
  assert.equal(live().orders[0].orderNo,second);
  assert.equal(api.binding(id,live(),false).session,requests[3].session);
  assert.equal(new Set(requests.map(msg=>msg.session)).size,4);
});

test('离线刷新只重新读取当前访客样本，不连接后台或清除其他访客缓存',async()=>{
  const {api,samples,requests}=await setup();
  const reads=[],read=samples.forCustomer;
  samples.forCustomer=key=>{reads.push(key);return read(key);};
  const robin={offline:true,sample:'robin',id,text:''};
  const mia={offline:true,sample:'mia',id:'900000000000000002',text:''};
  const no=api.forSession(robin).orders.at(-1).orderNo;
  const original=api.forSession(mia);
  api.forSession({...robin,text:no});
  assert.equal(api.forSession({...robin,sample:'mia',refresh:true}),null);
  const updated=api.forSession({...robin,refresh:true});
  assert.equal(updated.match,no);
  assert.equal(updated.orders[0].orderNo,no);
  assert.ok(updated.refreshedAt>0);
  assert.equal(api.forSession(mia).orders,original.orders);
  assert.deepEqual(reads,['robin','mia','robin']);
  assert.deepEqual(requests,[]);
});

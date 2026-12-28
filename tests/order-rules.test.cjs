'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {webcrypto}=require('node:crypto');
const vm=require('node:vm');
const row=(pattern,enabled=true)=>({pattern,enabled});
const d='D123456789012345678', r='R123456789012345678', t='T1234567890123456789', custom='FS-20261224-001';
const configured=[row('^(?:D|R)\\d{18}$'),row('\\bT[0-9]{19}\\b'),row('FS-\\d{8}-\\d{3}'),row('R\\d+')];
const plain=value=>JSON.parse(JSON.stringify(value));

function setup(local={get:async()=>({}),set:async()=>{}}) {
  const listeners=[],requests=[],ports=[];
  function connect(){
    const port={onMessage:{addListener:fn=>port.reply=fn},onDisconnect:{addListener(){}},
      postMessage:value=>requests.push(plain(value)),disconnect(){}};
    ports.push(port);
    return port;
  }
  const scope=vm.createContext({chrome:{storage:{local,onChanged:{addListener:fn=>listeners.push(fn)}},
    runtime:{connect}},crypto:webcrypto,queueMicrotask,TextEncoder});
  function load(name) {
    vm.runInContext(readFileSync(require.resolve('../extension/'+name+'.js'),'utf8'),scope);
  }
  ['order-rules','order-data','contact','feedback'].forEach(load);
  const live=(text,id='103')=>scope.FSOrderData.forLiveSession({
    id,text,visitor:{email:'sample@example.test'},lookup:{verified:true}
  });
  return {scope,load,listeners,requests,ports,live,rules:scope.FSOrderRules,extract:text=>plain(scope.FSContact.extract(text))};
}
test('默认只启用 D，按完整编号识别，支持首尾锚点、字符类、简单分组及多个规则并集',async()=>{
  const {rules}=setup();
  await rules.ready;
  const msg=[d,r,t,custom,custom.toLowerCase()].join(', ');
  assert.deepEqual(plain(rules.find(msg)),[d]);
  const matcher=rules.compile(configured);
  assert.deepEqual(plain(matcher.find(msg)),[d,r,t,custom]);
  assert.deepEqual(plain(matcher.find('订单号：'+custom+'，还有 #'+d+'。')),[custom,d]);
  assert.deepEqual(plain(matcher.find(['A'+d,d+'9',d+'_x',custom+'-extra','X'+custom].join(' '))),[]);
  assert.deepEqual(plain(rules.compile([row('/^tx[_-][a-z0-9]{2,4}$/i')]).find('Tx_9a TX-9a42')),['Tx_9a','TX-9a42']);
  assert.deepEqual(plain(rules.compile([row('AB[0-9]+'),row('AB[0-9]{2}')]).find('AB13 ab13')),['AB13']);
  assert.deepEqual(plain(rules.compile([row('AB[0-9]+',false)]).find('AB13')),[]);
});

test('非法表达式、超限、空匹配和保存失败均不覆盖旧规则，正文与预览不入存储',async()=>{
  const writes=[];
  const {rules}=setup({get:async()=>({}),set:async data=>{writes.push(data);if(writes.length>1)throw Error('fail');}});
  for(const bad of ['', '([0-9]+)+', 'A{99}', 'B[9-0]', 'D*', 'D$BAD', 'D(?=1)', '(?:R|)', 'a'.repeat(129)])
    await assert.rejects(rules.save([row('A123'),row(bad)]),/第 2 条/);
  await assert.rejects(rules.save(Array(13).fill(row('X001'))),/12/);
  assert.equal(writes.length,0);
  await rules.save([{...row('FS-\\d{8}-\\d{3}'),sample:custom}]);
  assert(!JSON.stringify(writes).includes(custom));
  assert.equal(rules.find(custom).length,1);
  await assert.rejects(rules.save(rules.defaults()),/存储/);
  assert.equal(rules.find(custom).length,1);
  const copy=rules.get();copy[0].enabled=false;
  assert.equal(rules.find(custom).length,1);
});

test('迟到的启动读不会覆盖其他页刚保存的配置，重注入不重复监听',async()=>{
  let release,key;
  const {rules,listeners,load}=setup({get:k=>{key=k;return new Promise(resolve=>release=resolve)}});
  assert.equal(rules.loaded,false);
  load('order-rules');
  assert.equal(listeners.length,1);
  let changes=0;const stop=rules.subscribe(()=>changes++);
  listeners[0]({[key]:{newValue:configured}},'local');
  release({[key]:rules.defaults()});
  await rules.ready;
  assert.equal(rules.find(custom)[0],custom);
  listeners[0]({[key]:{newValue:configured}},'local');
  listeners[0]({[key]:{newValue:[]}},'session');
  assert.equal(changes,1);
  stop();
  listeners[0]({[key]:{newValue:undefined}},'local');
  assert.equal(changes,1);
  assert.deepEqual(plain(rules.get()),plain(rules.defaults()));
});

test('自定义裸号可填入，配置冲突、纠正、邮箱、链接、凭据和电话不误填',async()=>{
  const {rules,extract,scope}=setup();
  await rules.save([...configured,row('\\d{4,16}')]);
  assert.deepEqual(extract(custom),{order:custom});
  assert.deepEqual(extract('邮箱 qa@example.test，'+custom+'。'),{email:'qa@example.test',order:custom});
  assert.deepEqual(extract('Order: '+custom+' '+custom.toLowerCase()),{order:custom});
  assert.deepEqual(extract('Order ID: '+r+' and '+t),{});
  assert.deepEqual(extract('wrong number, '+r),{});
  assert.deepEqual(extract('13800138000'),{mobile:'13800138000'});
  for(const msg of ['https://example.test/?id='+r,'www.example.test/'+r,custom+'@example.test',
    'OTP: '+custom,'security code '+t,'ticket: '+r,'123456','tracking number '+d,'Price 123456789 USD']){
    assert.equal(extract(msg).order,undefined,msg);
    assert.equal(rules.find(msg).length,0,msg);
  }
  assert.equal(rules.find('order ID: 123456')[0],'123456');
  assert.equal(scope.FSFeedback.payload({feedback_id:webcrypto.randomUUID(),text:'check '+custom}),null);
  assert.equal(rules.redact('check '+custom),'check [订单号]');
  await rules.save(rules.defaults());
  assert.equal(extract('Order ID: '+r).order,undefined);
  assert.equal(extract('Order ID: '+custom).order,custom);
});

test('已核验邮箱才查单，首次发送唯一首选，后续多单清除焦点，配置变化不自动重查',async()=>{
  const {rules,live,requests,ports,scope}=setup();
  await rules.save(configured);
  scope.FSOrderData.forLiveSession({id:'103',visitor:{},text:r,lookup:{candidate:'sample@example.test'}});
  assert.equal(requests.length,0);
  assert(live('check '+custom.toLowerCase()).pending);
  assert.equal(requests[0].preferred,custom);
  assert.deepEqual(Object.keys(requests[0]).sort(),['email','preferred','session']);
  const reply={view:{verified:true,source:'datacenter',total:2,
    member:{email:'sample@example.test'},orders:[{orderNo:r},{orderNo:custom.toLowerCase()}]},done:true};
  ports[0].reply(reply);
  assert.equal(live('How long?').orders[0].orderNo,custom.toLowerCase());
  assert.equal(live(custom).match,custom.toLowerCase());
  assert.equal(live(r).match,r);
  assert.match(live(custom+' '+r).note,/多笔/);
  assert.equal(live('How long?').match,undefined);
  assert.equal(live(t).match,undefined);
  assert.equal(live(r).match,r);
  await rules.save(rules.defaults());
  assert.equal(live('How long?').match,undefined);
  assert.equal(requests.length,1);
  await rules.save(configured);
  live(t+' '+custom,'104');
  assert.equal(requests[1].preferred,'');
  assert.notEqual(requests[0].session,requests[1].session);
  assert.equal(live(r,'105').match,undefined);
  assert.equal(requests[2].preferred,r);
  ports[2].reply({view:{orders:[{orderNo:r}],member:{email:'different@example.test'}},done:true});
  assert.equal(live(r,'105').orders.length,0);
});

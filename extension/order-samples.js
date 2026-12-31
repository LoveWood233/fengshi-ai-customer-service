// 离线演练专用。目录表模拟服务端已核验的归属；单号不可跨访客查询。
// 时间、金额、进度编号、商品和区服均为虚构，不能用于推断线上进度配置。
(() => {
  'use strict';
  if (globalThis.FSOrderSamples) return;
  const customers = new Map([
    ['robin', ['Robin', [
      {id:603, product:'FC 26 · 100K 金币', area:'欧洲区', server:'PS5', channel:'PayPal',
        paid:'14.50', progress:10, items:[{name:'金币包 (50K)',quantity:2,amount:'$14.50'}],
        events:[['12-10 10:01',0,'created'],['12-10 10:05',11],['12-10 10:08',21],['12-10 10:09',0,'server'],
          ['12-10 10:18',31],['12-11 09:15',0,'verified'],['12-11 09:15',34],['12-11 09:15',101]]},
      {id:601, product:'FC 26 · 500K 金币', area:'欧洲区', server:'PS5', channel:'Visa',
        paid:'58.90', progress:4, remarks:2, shipping:{state:'remaining',quantity:1},
        items:[{name:'PS5 金币包 (250K)',quantity:2,amount:'$59.90'}],
        events:[['12-26 08:05',11],['12-26 08:22',21],['12-26 08:31',31],['12-26 09:42',33,'partial']]},
      {id:606, product:'FC 26 · 200K 金币', area:'欧洲区', server:'PS5', channel:'Visa',
        paid:'26.50', progress:6, events:[['12-26 11:00',11],['12-26 11:08',91,'wrongServer'],
          ['12-26 11:20',31,'serverConfirmed'],['12-26 11:32',34],['12-27 10:15',101]]},
      {id:604, product:'流放之路 2 · 神圣石', area:'亚洲服', server:'标准区', channel:'Mastercard',
        paid:'18.00', progress:3, items:[{name:'神圣石',quantity:5,amount:'$15.00'},{name:'混沌石',quantity:20,amount:'$3.00'}],
        events:[['12-25 12:35',11],['12-25 13:10',21],['12-25 14:08',31,'assigned'],
          ['12-25 15:16',31,'waiting'],['12-25 16:18',31,'resumed']]},
      {id:605, product:'FC 26 · 50K 金币', area:'欧洲区', server:'PS5', channel:'Visa',
        paid:'7.80', remarks:1, verify:1, events:[['12-24 15:02',11],['12-24 16:30',91,'checkFailed']]},
      {id:602, product:'暗黑破坏神 IV · 赛季金币', area:'美洲区', server:'赛季服', channel:'PayPal',
        paid:'36.00', refund:'9.00', progress:8, remarks:1, events:[['12-22 18:40',11],['12-22 19:05',33],['12-23 10:05',80],['12-24 14:10',86]]}
    ]]],
    ['lele', ['乐乐', [
      {id:801, product:'流放之路 2 · 物品组合', area:'亚洲服', server:'标准区', channel:'Visa',
        paid:'12.50', shipping:{state:'remaining',quantity:1},
        items:[{name:'神圣石',quantity:5,amount:'$10.00'},{name:'混沌石',quantity:20,amount:'$2.50'}],
        events:[['12-26 08:32',11],['12-26 08:40',21]]},
      {id:802, product:'流放之路 2 · 通货包', area:'欧洲服', server:'赛季区', channel:'Visa',
        paid:'8.00', shipping:{state:'unshipped'}, items:[{name:'通货包',quantity:4,amount:'$8.00'}],
        events:[['12-25 10:00',11],['12-25 10:10',21]]}
    ]]],
    ['mia', ['Mia Chen', [
      {id:101, product:'阅读台灯 · 暖白色', channel:'Visa', paid:'29.95', progress:3,
        events:[['12-19 14:12',11],['12-23 11:32',31]]}
    ]]],
    ['komori', ['小森', [
      {id:201, product:'帆布手提包 · 米色', channel:'Visa', currency:'JPY', paid:'4500', progress:7, remarks:1,
        events:[['12-20 10:30',11],['12-25 18:30',34],['12-26 12:05',80]]}
    ]]],
    ['linh', ['Linh', [
      {id:301, product:'组合书架 · 三层', currency:'VND', paid:'690000', progress:5,
        events:[['12-17 08:30',11],['12-19 11:30',31],['12-26 08:05',34]]}
    ]]],
    ['yichen', ['亦辰', [
      {id:501, product:'流放之路 2 · 神圣石', area:'亚洲服', server:'标准区', channel:'Mastercard',
        paid:'24.80', refund:'24.80', progress:8, events:[['12-18 13:40',11],['12-18 14:15',80],['12-18 14:34',81]]}
    ]]]
  ]);
  const progressConfig = {
    3:{title:'配送中',status:31}, 4:{title:'分批交付中',status:33},
    5:{title:'发货结束',status:34}, 6:{title:'订单完结',status:101},
    7:{title:'退款审核中',status:80}, 8:{title:'退款已记录',status:[81,86]},
    10:{title:'已完成',status:[100,109]}
  };
  const seconds = value => Date.parse('2026-' + value.replace(' ','T') + ':00+08:00') / 1000;

  // 复现按邮箱查询的分页形态。用户标识、保留域名邮箱及订单均为虚构。
  function examplePage() {
    const list = Array.from({length:5},(_,i)=>{
      const id = 701+i, date = '2026-12-'+(23-i);
      return {
        id,order_no:'D'+String(id).padStart(18,'0'),status:101,
        uid:980005,email:'demo_coupon@example.invalid',site_id:42,gid:701,
        first_name:'[hidden]',telephone:'[hidden]',country_code:'[hidden]',
        paytime:date+' 10:00:00',lasttime:date+' 18:20:00',
        timestamp:seconds(date.slice(5)+' 09:50'),currency:'1',
        currency_code:'[hidden]',pay_money_format2:['[hidden]','[hidden]'],
        pay_money:'[hidden]',game:{title:'[hidden]'},amount:'19.50'
      };
    });
    return {name:'Alex',listing:{code:1,data:{list,total:10}}};
  }

  const members = {
    robin:{uid:980006,email:'robin@example.test',country_code:'GB',first_name:'Robin',
      site_id:42,site:{full_title:'MMOEXP'},telephone:'+44 7700 900123'},
    lele:{uid:981004,email:'demo_c25@example.invalid',country_code:'CN',first_name:'乐乐'},
    mia:{uid:980001,email:'demo_en@example.invalid',country_code:'US',first_name:'Mia',last_name:'Chen'},
    komori:{uid:980002,email:'demo_ja@example.invalid',country_code:'JP'},
    linh:{uid:980003,email:'demo_vi@example.invalid',country_code:'VN'},
    yichen:{uid:981005,email:'demo_r25@example.invalid',country_code:'CN',
      site_id:42,site:{full_title:'MMOEXP'}}
  };
  // 资料卡演练用的独立虚构会员评级。未提供评级的样本保持未评级。
  const assessments = new Map([
    ['robin',{uid:980006,level:'medium'}],
    ['mia',{uid:980001,level:'low'}],
    ['komori',{uid:980002,level:'high'}]
  ]);
  function build(item,key) {
    const {id,product,area,server,paid,channel,currency='USD',events,progress} = item;
    const orderNo = 'D' + String(id).padStart(18,'0');
    const [last,status] = events.at(-1);
    // reference 属于独立的模拟订单列表，payload 只模拟 getOrderDetails 的单笔子集。
    const reference = {orderNo,id,product,items:item.items,productArea:server,shipping:item.shipping};
    const paymentTime = events.find(([,code])=>code===11)?.[0];
    const list = {
      ...members[key],game:area ? {title:product.split(' · ')[0]} : undefined,
      order_no:orderNo,id,status,progress,currency,pay_money:paid,paytype:channel,
      ...(item.verify ? {add_info:{verify_stauts:item.verify}} : {}),
      timestamp:seconds(events[0][0])-120,game_name:item.items ? product.split(' · ')[0] : undefined,
      paytime:paymentTime ? '2026-' + paymentTime + ':00' : '',lasttime:'2026-' + last + ':00',
      pay_status:paymentTime ? 1 : 0,payment_status:paymentTime ? 'Completed' : '',
      return_money:item.refund,amount:currency === 'USD' ? paid : undefined
    };
    const data = {
      list,server_id:area ? 2 : undefined,progressConfig,
      game_area:area ? [{id:1,title:'其他区服'},{id:2,title:area+' · '+server}] : [],
      orderlog:events.map(([time,code,demoAction],i)=>({
        id:i+1,order_no:orderNo,order_status:code,timestamp:seconds(time),demoAction
      })).reverse(),
      remark:Array.from({length:item.remarks || 0},()=>({order_id:id}))
    };
    return {reference,payload:{code:1,data}};
  }
  globalThis.FSOrderSamples = {
    forCustomer(key) {
      if (key === 'alex') return examplePage();
      const entry = customers.get(key);
      if (!entry) return null;
      return {name:entry[0],orders:entry[1].map(item=>build(item,key)),assessment:assessments.get(key)};
    }
  };
})();

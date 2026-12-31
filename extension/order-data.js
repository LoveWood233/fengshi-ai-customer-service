// 线上订单由 MMOEXP 核验并投影，本地仅处理演示数据和当前页缓存。工作台隔离环境随页面销毁，同页重连时沿用会话缓存。
(() => {
  'use strict';
  if (globalThis.FSOrderData) return;
  const sessions = new Map();
  const liveSessions = new Map(), listeners = new Set(), scopes = new Map();
  function scope(id) {
    if (!scopes.has(id)) scopes.set(id,crypto.randomUUID());
    return scopes.get(id);
  }
  function binding(id,view,offline,chatOnly=false) {
    if (offline) return {session:scope(id),context:'offline'};
    if (view?.conflict) return {error:'客户身份信息不一致，请重新核对当前会话。'};
    // 查单失败、核对中或尚未关联的会话只能使用单独的无订单会话。
    if (chatOnly || !view?.verified) return {session:scope('chat:'+id),context:'unlinked'};
    return {session:scope(id),context:'linked'};
  }
  const labels = {
    0:'未支付',11:'已支付',12:'待处理',21:'验证通过',22:'验证未通过',
    31:'发货中',32:'待联系买家',33:'部分发货',34:'发货完成',
    41:'投诉',42:'投诉已追回',43:'投诉未追回',51:'投诉升级',52:'升级投诉已追回',53:'升级投诉未追回',
    61:'拒付',62:'拒付已追回',63:'拒付未追回',71:'调查中',72:'PayPal 调查',73:'买家调查',
    74:'调查已追回',75:'调查未追回',80:'申请退款',81:'已退款',82:'已退款',83:'已退款',
    84:'退款驳回',86:'部分退款',91:'问题订单',101:'已完成',111:'需人工核验',112:'欺诈报告',191:'已删除'
  };
  const reasons = {81:'无货',82:'验证未通过',83:'其他原因'};
  const stages = new Set(['未支付','已支付','验证','发货','投诉','投诉升级','Charge Back','调查',
    '退款','问题订单','已完成','删除订单','配送中','分批交付中','发货结束','订单完结','退款审核中','退款已记录']);
  // 发货完成和部分退款仍可能有后续事项。未知码不当成已完成。
  const closedStatuses = new Set([81,82,83,101,191]);
  // 已核验的订单列表按结构校验。停用某条来信规则不能隐藏客户已存在的订单。
  const rules = FSOrderRules;
  rules.subscribe(()=>{
    for (const cache of [sessions,liveSessions]) for (const entry of cache.values()) {
      entry.match = entry.pendingMatch = undefined;
    }
  });
  const advice = {
    0:'先核对支付记录，避免重复付款。',22:'请通过官方验证流程复核，勿索取密码或验证码。',
    31:'核对最新配送记录后再答复到达时间。',32:'请确认买家可配合交付的时间。',
    33:'核对已交付和剩余数量，再确认下一批进度。',34:'发货已完成，仍需向买家核对收货情况。',
    80:'退款申请待处理，暂不能确认退款成功。',84:'请核对驳回原因后再回复买家。',
    86:'请核对退款范围，到账情况以支付渠道为准。'
  };
  function code(value) {
    return /^(0|[1-9]\d{0,5})$/.test(typeof value === 'string' || typeof value === 'number' ? value : '') ?
      Number(value) : null;
  }
  function money(value,currency) {
    // 保留十进制字符串，不从总额推算网关扣款、汇率或退款。
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return '';
    if (typeof value === 'string' && value.startsWith(currency+' ')) value = value.slice(4);
    if (!['string','number'].includes(typeof value) || !/^\d{1,18}(\.\d{1,8})?$/.test(value)) return '';
    const [whole,part] = String(value).split('.');
    return currency+' '+whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(part ? '.'+part : '');
  }
  function payment(row) {
    const pair = row.pay_money_format2;
    const formatted = Array.isArray(pair) && pair.length === 2 ? money(pair[1],pair[0]) : '';
    const iso = [row.currency_code,row.currency].find(v=>typeof v === 'string' && /^[A-Z]{3}$/.test(v));
    const prefix = typeof row.pay_money === 'string' && /^([A-Z]{3}) /.exec(row.pay_money)?.[1];
    const currency = iso || prefix || formatted.slice(0,3);
    const raw = money(row.pay_money,currency);
    if ((prefix && prefix !== currency) || (formatted && !formatted.startsWith(currency+' '))) return {};
    return {currency,paid:formatted || raw};
  }
  function date(value) {
    // 接口里的事件戳为秒，paytime / lasttime 在样本中为东八区时间字符串。
    if (typeof value === 'string' && /^20\d\d-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) {
      const stamp = Date.parse(value.replace(' ','T')+'+08:00');
      return Number.isFinite(stamp) && date(stamp/1000) === value ? value : '';
    }
    if (!/^\d{10}$/.test(typeof value === 'number' || typeof value === 'string' ? value : '')) return '';
    return new Date((Number(value)+28800)*1000).toISOString().slice(0,19).replace('T',' ');
  }
  function bound(row,ref,allowParent=false) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
    let linked = false;
    for (const key of ['order_no','orderNo','oid','order_id','orderId']) {
      if (!Object.hasOwn(row,key)) continue;
      if (row[key] !== (['order_id','orderId'].includes(key) ? ref.id : ref.orderNo)) return false;
      linked = true;
    }
    return linked || allowParent;
  }
  function paymentLabel(row,status) {
    const flag = code(row.pay_status), result = String(row.payment_status || '').trim().toLowerCase();
    if (flag === 1 && result === 'completed' && status !== 0) return '已支付';
    if (status === 0 && flag !== 1 && result !== 'completed') return '未支付';
    return flag !== null || result || status === 0 ? '待核对' : '';
  }
  function summaryFields(row) {
    const status = code(row.status);
    const {paid,currency} = payment(row);
    const confirmed = [81,82,83,86].includes(status);
    const channels = ['Visa','PayPal','Mastercard'];
    const channel = [row.paytype_display,row.paytype].map(value=>
      channels.find(c=>c.toLowerCase()===String(value || '').trim().toLowerCase())).find(Boolean);
    const paymentState = paymentLabel(row,status);
    // 仅离线样本。现场由服务端提取枚举，面板不接收登录资料。
    const problemKind = status===91 && ({1:'account',2:'backup'})[code(row.add_info?.verify_stauts)];
    return {
      orderNo:row.order_no,status,label:labels[status] || '状态待核对',
      ...(problemKind ? {problemKind} : {}),
      tone:[34,101].includes(status) ? 'done' : [11,12,21,31,33].includes(status) ? 'active' : 'review',
      paid:paymentState && paymentState !== '已支付' ? '' : paid || '',
      channel:channel || '',paymentLabel:paymentState,
      refundRecorded:confirmed,refund:confirmed ? money(row.return_money,currency) : '',
      reason:reasons[status] || '',paidAt:date(row.paytime),updated:date(row.lasttime),created:date(row.timestamp)
    };
  }
  function displayLabel(v) {
    return typeof v === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} .·&'()+-]{0,63}$/u.test(v.trim()) &&
      !/^(?:hidden|removed|redacted|masked|null|unknown|undefined|n\/a)$/i.test(v.trim()) ? v.trim() : '';
  }
  const demoActions = new Map([
    ['created','创建订单，等待核对支付记录。'],['server','核对交付区服和平台。'],
    ['verified','复核两份金币包的交付记录。'],['partial','首批已交付 1 份，另 1 份待交付。'],
    ['assigned','分配交付任务。'],['waiting','等待买家确认交易地点。'],['resumed','已确认交易地点，继续交付。'],
    ['checkFailed','自动验证未通过，交付暂停。'],['wrongServer','买家选择的区服与交付角色不一致。'],
    ['serverConfirmed','已重新确认区服，恢复交付。']
  ]);
  function project({reference:ref,payload}) {
    const data = payload?.data, row = data?.list;
    if (payload?.code !== 1 || !row || Array.isArray(row) || !ref ||
        typeof ref.orderNo !== 'string' || !rules.valid(ref.orderNo) ||
        !Number.isSafeInteger(ref.id) || ref.id <= 0 ||
        row.order_no !== ref.orderNo || row.id !== ref.id) return null;
    const summary = summaryFields(row);
    const {status} = summary, progress = code(row.progress);
    const step = progress == null ? null : data.progressConfig?.[progress];
    // 中台配置的两个边界是闭区间，部分演示数据为单个状态码。
    const bounds = [step?.status].flat().map(code);
    const matches = status !== null && (bounds.length === 2 && !bounds.includes(null) ?
      bounds[0] <= status && status <= bounds[1] : bounds.includes(status));
    const stage = matches && stages.has(step.title) ? step.title : '';
    const records = [];
    if (Array.isArray(data.orderlog)) for (const event of data.orderlog) {
      if (!bound(event,ref)) continue;
      const at = date(event.timestamp), value = code(event.order_status);
      if (!at) continue;
      // 仅演练数据。保留零码操作的时间，不把操作员、原文或备注传进订单快照。
      records.push({at,label:(value && labels[value]) || '其他操作',
        detail:demoActions.get(event.demoAction),id:Number.isSafeInteger(event.id) ? event.id : 0});
    }
    records.sort((a,b)=>b.at.localeCompare(a.at) || b.id-a.id);
    const operations = records.map(({at,label,detail})=>({at,label,detail}));
    const events = operations.filter(event=>event.label!=='其他操作').map(({at,label})=>({at,label}));
    const otherLogs = operations.length-events.length;
    // 演示目录只提供服务端已筛选的商品，浏览器不解析中台 HTML。
    const items = Array.isArray(ref.items) ? ref.items.filter(item=>displayLabel(item?.name) &&
      Number.isSafeInteger(item.quantity) && item.quantity > 0).map(({name,quantity})=>({name,quantity})) : [];
    // 真实详情中 game_area 是区服字典，不能将第一个候选区服当成实际选项。
    const selected = Array.isArray(data.game_area) && Number.isSafeInteger(data.server_id) && data.server_id > 0 ?
      data.game_area.filter(x=>x?.id === data.server_id) : [];
    const area = displayLabel(row.server_name) || (selected.length===1 ? displayLabel(selected[0].title) : '');
    const content = items.length && items.length===ref.items.length &&
      ref.items.every(item=>typeof item.amount==='string' && /^\$\d{1,9}\.\d{2}$/.test(item.amount)) ?
      {game:displayLabel(row.game_name),area:displayLabel(ref.productArea),
        items:items.map((item,i)=>({...item,amount:ref.items[i].amount}))} : null;
    // 模拟服务端独立查得的发货量，与商品数量、主状态无关。
    const shipping = ref.shipping && FSCore.shipping(ref.shipping);
    return {
      ...summary,product:displayLabel(row.game_name) || ref.product,items,content,otherLogs,
      ...(shipping ? {shipping} : {}),
      area,stage,events,operations,
      hint:advice[status] || (summary.refundRecorded ? '请核对原支付渠道的到账记录。' : ''),
      remarks:Array.isArray(data.remark) ? data.remark.filter(x=>bound(x,ref,true)).length : null
    };
  }

  // orderByEmail 的 list 为数组。名单仅限当前已授权访客的一页，不能据邮箱推断归属。
  // 仅提取预览所需的标量。不要把列表行当成含日志、备注、进度配置的单笔详情。
  function projectList(payload) {
    const rows = payload?.data?.list;
    if (payload?.code !== 1 || !Array.isArray(rows)) return {orders:[],total:0};
    const orders = [], numbers = new Set(), ids = new Set();
    for (const row of rows) {
      if (!row || typeof row.order_no !== 'string' || !rules.valid(row.order_no) ||
          !Number.isSafeInteger(row.id) || row.id <= 0 || numbers.has(row.order_no.toUpperCase()) || ids.has(row.id)) continue;
      const summary = summaryFields(row);
      numbers.add(row.order_no.toUpperCase());
      ids.add(row.id);
      summary.listOnly = true;
      summary.product = summary.created ? summary.created.slice(0,16)+' 下单' : '订单摘要';
      orders.push(summary);
    }
    const total = Number(payload.data.total);
    return {orders,total:Number.isSafeInteger(total) && total >= orders.length ? total : orders.length};
  }

  function sortOrders(orders) {
    const recent = o=>o.updated || o.paidAt || o.created || '';
    const rank = o=>closedStatuses.has(o.status) ? 1 : 0;
    return [...orders].sort((a,b)=>rank(a)-rank(b) || recent(b).localeCompare(recent(a)));
  }

  // 会员 UID 只用于资料和独立评级展示，缺少一致 UID 不影响按邮箱返回订单及其概况。
  function memberProfile(rows,orders,assessment) {
    if (!rows.length || rows.length !== orders.length) return null;
    const id = v=>((typeof v === 'string' || Number.isSafeInteger(v)) &&
      /^[1-9]\d{0,23}$/.test(v)) ? String(v) : '';
    const label = displayLabel;
    function same(read) {
      const values = new Set(rows.map(read));
      return values.size === 1 ? values.values().next().value : '';
    }
    const uid = same(row=>id(row.uid));
    const riskLevel = uid && id(assessment?.uid) === uid && ['low','medium','high'].includes(assessment.level)
      ? assessment.level : 'unrated';
    const emails = new Set(rows.map(row=>typeof row.email === 'string' ? row.email.trim().toLowerCase() : '')
      .filter(v=>v.length<=254 && /^[\w.+%-]+@[\w.-]+\.[a-z]{2,}$/i.test(v)));
    if (emails.size > 1) return null;
    const siteId = same(row=>id(row.site_id)), gameId = same(row=>id(row.gid));
    const telephone = same(row=>typeof row.telephone === 'string' && /^\+?[\d ()-]{7,25}$/.test(row.telephone) ?
      row.telephone.replace(/\D/g,'') : '');
    const games = [...new Set(rows.map(row=>label(row.game?.title)).filter(Boolean))];
    return {
      uid,riskLevel,email:emails.values().next().value || '',
      name:same(row=>[label(row.first_name),label(row.last_name)].filter(Boolean).join(' ')),
      phoneTail:telephone.length >= 7 ? telephone.slice(-4) : '',
      country:same(row=>{
        const region=label(row.country_code).toUpperCase();
        return /^[A-Z]{2}$/.test(region) ? region : '';
      }),
      site:same(row=>label(row.site?.full_title)) || (siteId ? '站点 '+siteId : ''),
      games:games.slice(0,3).join('、') || (gameId ? '游戏 '+gameId : ''),
      completed:orders.filter(o=>o.status===101).length,
      pending:orders.filter(o=>!closedStatuses.has(o.status)).length,
      updated:orders.map(o=>o.updated).sort().at(-1) || ''
    };
  }

  function prepare(sample) {
    const customer = FSOrderSamples.forCustomer(sample);
    if (!customer) return {orders:[],note:'暂无模拟订单。可切换到 Robin 查看多笔订单。'};
    const {orders,total} = customer.listing ? projectList(customer.listing) :
      {orders:customer.orders.map(project).filter(Boolean),total:customer.orders.length};
    if (!orders.length) return {orders:[],note:'订单信息未通过核对，暂不展示。'};
    const allowed = new Set(orders.map(o=>o.orderNo));
    const rows = customer.listing ? customer.listing.data.list.filter(row=>allowed.has(row?.order_no)) :
      customer.orders.filter(item=>allowed.has(item.reference.orderNo)).map(item=>item.payload.data.list);
    return {name:customer.name,orders:sortOrders(orders),total,member:memberProfile(rows,orders,customer.assessment)};
  }

  // 会话编号只作本页索引。缓存仅保留处理过的订单、提示和本会话的选中单号。
  // 每次快照仍核对最新来信，置顶不改变缓存的基础顺序，也不保存消息正文。
  function forSession({offline,id,sample,text,refresh=false}) {
    if (offline !== true || typeof id !== 'string' || !/^[1-9]\d{0,29}$/.test(id)) return null;
    let entry = sessions.get(id);
    if (entry && entry.sample !== sample) return null;
    if (!entry || refresh) {
      let base;
      try { base = prepare(sample); }
      catch { base = {orders:[],failed:true,note:'模拟订单加载失败，请重试。'}; }
      if (refresh && !base.failed) base.refreshedAt = Date.now();
      entry = {sample,base,match:entry?.match};
      sessions.set(id,entry);
    }
    return present(entry,text);
  }
  function references(text) {
    return new Set(rules.find(text).map(value=>value.toUpperCase()));
  }
  function present(entry,text) {
    const {orders,total} = entry.base;
    const refs = references(text);
    if (!orders.length) {
      if (entry.base.pending && refs.size) entry.pendingMatch = refs.size === 1 ? [...refs][0] : null;
      if (!entry.base.pending && refs.size) return {...entry.base,note:
        (refs.size > 1 ? '来信提到多笔订单，请逐单核对。' : '已识别来信单号。')+(entry.base.note || '暂无可核对的订单。')};
      return entry.base;
    }
    if (!refs.size && entry.pendingMatch) refs.add(entry.pendingMatch);
    entry.pendingMatch = null;
    if (refs.size) {
      const requested = refs.size === 1 ? refs.values().next().value : null;
      entry.match = orders.find(o=>rules.valid(o.orderNo) && o.orderNo.toUpperCase() === requested)?.orderNo;
    }
    let note = '';
    if (refs.size > 1) note = '来信提到多笔订单，请逐单核对。';
    else if (refs.size && !entry.match) note = total > orders.length ?
      '已加载的订单中未匹配到该单号，请核对其他页面。' : '来信单号未匹配当前访客，请核对归属。';
    const first = entry.match ? orders.findIndex(o=>o.orderNo === entry.match) : -1;
    if (first < 0) entry.match = undefined;
    const visible = first > 0 ? [orders[first],...orders.slice(0,first),...orders.slice(first+1)] : orders;
    return {...entry.base,orders:visible,match:entry.match,note};
  }
  function subscribe(fn) {
    listeners.add(fn);
    return ()=>listeners.delete(fn);
  }
  function request(entry,id,preferred,refresh=false) {
    let port, finished = false;
    // 服务端会按 session 复用查询（包括失败）。人工刷新单独分配一次查询标识，
    // 仅在核验成功后将后续的订单日志、推荐上下文绑定到这次查询。
    const session = refresh ? crypto.randomUUID() : scope(id);
    function update(view,done) {
      if (finished || liveSessions.get(id)!==entry) return;
      finished = done;
      entry.base = {...view,source:'datacenter'};
      if (refresh && done && view.verified === true && !view.failed) {
        scopes.set(id,session);
        entry.base.refreshedAt = Date.now();
      }
      if (!done) entry.base.pending = true;
      if (done) port?.disconnect();
      for (const fn of listeners) fn(id);
    }
    function lost() {
      if (finished) return;
      update({orders:[],failed:true,note:'查单连接中断，请点击刷新重试。'},true);
    }
    try {
      port = chrome.runtime.connect({name:'fs-order-lookup'});
      port.onDisconnect.addListener(()=>{ void chrome.runtime.lastError; lost(); });
      port.onMessage.addListener(({view,done})=>{
        if (!Array.isArray(view?.orders) || (view.orders.length && view.member?.email !== entry.email))
          return lost();
        update(view,done === true);
      });
      port.postMessage({email:entry.email,preferred:preferred || '',session});
    } catch { queueMicrotask(lost); }
  }
  function hasLookup(id) { return liveSessions.has(id); }
  function forLiveSession({id,visitor,text,lookup,confirmed,checking,refresh=false}) {
    const note = message=>({source:'datacenter',orders:[],note:message});
    if (typeof id !== 'string' || !/^[1-9]\d{0,29}$/.test(id) || !visitor) return null;
    const email = (lookup.candidate || visitor.email)?.toLowerCase();
    let entry = liveSessions.get(id);
    if (lookup.conflict || (entry && ((visitor.uid && entry.uid && visitor.uid !== entry.uid) ||
        (email && entry.email !== email)))) return {...note('当前会话的身份信息不一致，请核对后刷新工作台。'),conflict:true};
    if (refresh && (!entry || entry.base.pending || lookup.stale || lookup.reason==='loading')) return null;
    if (!entry && lookup.stale) return note('客户资料与当前会话不一致，已暂停查单。请核对访客姓名和邮箱。');
    if (!entry && lookup.reason==='loading' && !lookup.verified)
      return {...note('正在等待七鱼客户资料加载完成…'),pending:true};
    if (!entry && (!email || /\.invalid$/i.test(email) || (!lookup.verified && !lookup.candidate)))
      return note('暂未确认当前会话的下单邮箱，请打开七鱼客户资料核对。');
    if (!entry && lookup.candidate && !confirmed) {
      if (checking) return {...note('正在核对当前会话、访客姓名和邮箱…'),pending:true,checkingEmail:lookup.candidate};
      const reason={
        edited:'姓名或邮箱正在编辑或已修改，请核对后查单。',
        ambiguous:'访客姓名无法唯一匹配，请核对下单邮箱。',
        missing:'缺少可比对的访客姓名，请核对下单邮箱。',
        repeat:'其他会话也使用过这个姓名和邮箱，请核对后查单。'
      }[lookup.reason];
      return {...note(reason || '请确认客户资料中的邮箱属于当前访客。'),candidate:lookup.candidate};
    }
    if (!entry || refresh) {
      // 刷新复用已经核对的邮箱。等待时保留原列表的位置，暂停引用旧订单。
      const base = refresh ? {...entry.base,pending:true,refreshing:true,verified:false,
        failed:false,issue:undefined,note:entry.base.orders.length ? '' : '正在刷新订单…'} :
        {source:'datacenter',orders:[],pending:true,note:'正在查询客户订单…'};
      entry = {email:entry?.email || email,uid:entry?.uid || visitor.uid,match:entry?.match,base};
      liveSessions.set(id,entry);
      const refs = references(text);
      const preferred = refs.size === 1 ? [...refs][0] : !refs.size ? entry.match || '' : '';
      // 演示专用前缀不能用于向现场服务指定订单。
      request(entry,id,preferred.startsWith('D000000') ? '' : preferred,refresh);
    }
    entry.uid ||= visitor.uid;
    // 坐席确认后，加载中或查无订单时也保留当前会话的查询邮箱。
    return {...present(entry,text),lookupEmail:entry.email};
  }
  // 仅返回当前会话查单原始快照中的位置。列表的置顶、折叠和排序不改变这个位置。
  function orderIndex(id,number) {
    const view = liveSessions.get(id)?.base;
    if (!view?.verified) return -1;
    const index = view.orders.findIndex(order=>order.orderNo?.toUpperCase() === number);
    return index < 0 ? -1 : index+1;
  }
  globalThis.FSOrderData = {forSession,forLiveSession,hasLookup,binding,orderIndex,subscribe,project,projectList,sortOrders,memberProfile,displayLabel};
})();

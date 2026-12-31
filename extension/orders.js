// 面板只渲染本次会话的订单。坐席按需查看的日志不写入订单快照。
(() => {
  'use strict';
  const pageLimit = 3;
  // 只接收后端从 content 提取的结构化明细。旧版 items 中没有商品行金额。
  function purchase(order) {
    const value=order.content;
    const label=s=>typeof s==='string' && s.length<=80 && !/[<>\u0000-\u001f]/.test(s) ? s.trim() : '';
    const line=item=>label(item?.name) && Number.isSafeInteger(item.quantity) && item.quantity>0;
    const priced=Array.isArray(value?.items) && value.items.length>0 && value.items.length<=20 &&
        value.items.every(item=>line(item) && typeof item.amount==='string' &&
          /^(?:[A-Z]{3}|[$¥€£]) ?[0-9][0-9.,]{0,23}$/.test(item.amount));
    const items=priced ? value.items : Array.isArray(order.items) ? order.items.filter(line) : [];
    const game=priced ? label(value.game) : '', platform=priced ? label(value.area) : '';
    // 单笔详情的实际区服优先。列表只有摘要时，使用已核对的购买明细标题。
    const product=label(order.product);
    const name=game && (!product || product==='订单摘要' || /^\d{4}-\d\d-\d\d \d\d:\d\d 下单$/.test(product))
      ? game : product || '订单摘要';
    const area=label(order.area) || platform;
    const shown=new Set([name,area,...area.split(' · ')]);
    const heading=[game,platform].filter(part=>part && !shown.has(part)).join(' · ');
    return {items,priced,name,area,heading};
  }

  function orderHeading(order,{name,area},el,expandable=false) {
    const row=el('span','order-heading');
    const identity=el('span','order-identity');
    identity.append(el('strong','order-product',name));
    if (area) {
      const server=el('span','order-area',area);
      server.title='游戏区服 · '+area;
      server.dir='auto';
      identity.append(server);
    }
    row.append(identity,el('span','order-badge '+order.tone,order.label));
    if (expandable) row.append(el('span','order-arrow'));
    return row;
  }

  function purchaseDetails({items,heading,priced},el) {
    const goods=el('div','order-goods');
    const title=el('div','order-goods-title','购买明细');
    if (priced) title.append(el('span','','行金额'));
    goods.append(title);
    if (heading) goods.append(el('div','order-goods-context',heading));
    for (const item of items) {
      const line=el('div','order-line');
      const name=el('span','',item.name);
      name.dir='auto';
      line.append(name,el('strong','','× '+item.quantity));
      if (priced) line.append(el('b','order-line-amount',item.amount));
      goods.append(line);
    }
    return goods;
  }

  function orderNumber(orderNo,el) {
    const group = el('span','order-number'), value = el('span','order-id',orderNo);
    const copy = el('button','order-copy'), note = el('span','order-copy-status');
    copy.type = 'button';
    copy.title = '复制订单号';
    copy.setAttribute('aria-label',copy.title);
    note.setAttribute('role','status');
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path = document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    path.setAttribute('d','M9 9h11v12H9zM5 15H3V3h11v2');
    svg.append(path);
    copy.append(svg);
    let timer;
    copy.onclick = async event=>{
      event.preventDefault();
      event.stopPropagation();
      if (!value.getClientRects().length) return;
      const focused = document.activeElement;
      let message;
      try {
        await navigator.clipboard.writeText(orderNo);
        message = '已复制订单号';
      } catch {
        // 剪贴板被浏览器限制时只选中当前面板里的原号，避免迟到的回调抢走其他输入焦点。
        if (focused !== document.activeElement || !value.getClientRects().length) return;
        const selection = document.getSelection();
        selection?.selectAllChildren(value);
        message = selection?.toString() === orderNo ?
          '已选中订单号，请按 Ctrl+C 或 ⌘C 复制。' : '请手动选中订单号并复制。';
      }
      if (!value.isConnected) return;
      clearTimeout(timer);
      note.textContent = message;
      timer = setTimeout(()=>{ note.textContent = ''; },3000);
    };
    group.append(value,copy,note);
    return group;
  }

  function showShipping(summary,shipping,el) {
    if (!shipping) {
      summary.querySelector('.order-shipping')?.remove();
      return;
    }
    const strip = summary.querySelector('.order-shipping') || el('span','order-shipping');
    const remaining = shipping.state==='remaining';
    strip.classList.toggle('has-remaining',remaining);
    strip.replaceChildren(el('span','','发货信息'),el('strong','',
      remaining ? '剩余发货量 '+shipping.quantity : '尚未发货'));
    if (!strip.parentNode) summary.append(strip);
  }

  function fieldsFor(o,el,full=false) {
    const fields = el('dl','order-fields');
    function field(label,value,cls='') {
      if (value) fields.append(el('dt','',label),el('dd',cls,value));
    }
    const time = value=>full ? value : value?.slice(0,16);
    if (o.stage !== o.label) field('当前阶段',o.stage);
    if (o.refundRecorded) field('退款记录',o.refund || '金额待核对','order-refund');
    field('退款原因',o.reason);
    field('支付信息',[o.channel,o.paymentLabel].filter(Boolean).join(' · '));
    if (o.created && (full || !o.product?.startsWith(o.created.slice(0,16)))) field('下单时间',time(o.created));
    if (o.status !== 0 && o.paymentLabel !== '待核对') field('付款时间',time(o.paidAt));
    if (full || o.listOnly) field('最近更新',time(o.updated));
    if (full && o.remarks) field('订单备注',o.remarks+' 条（内容已隐藏）');
    return fields;
  }

  function statusEvents(o) {
    // 兼容旧版服务。零码在已付款订单也会出现，不能将这类日志解释为付款状态。
    const events = (o.events || []).filter(e=>e.label !== '未支付' && e.label !== '状态待核对');
    if (o.otherLogs == null) {
      events.sort((a,b)=>b.at.localeCompare(a.at) || Number(b.label===o.label)-Number(a.label===o.label));
    }
    return {events,other:(o.otherLogs || 0) + (o.events || []).length - events.length};
  }

  function timeline(info,o,el,canReadLogs) {
    const top = el('div','order-activity');
    top.append(el('b','','订单动态'),el('span','',o.updated ? o.updated.slice(0,16)+' 更新 · 北京时间' : '北京时间'));
    info.append(top);
    const {events,other} = statusEvents(o);
    const groups = [];
    for (const event of events) {
      const prev = groups.at(-1);
      if (prev?.label === event.label) prev.count++;
      else groups.push({...event,count:1});
    }
    const history = el('ol','order-timeline');
    const crossYear = events.some(e=>e.at.slice(0,4)!==events[0].at.slice(0,4));
    function render(all) {
      history.replaceChildren();
      for (const event of all ? events : groups.slice(0,3)) {
        const row = el('li'), time = el('time','',event.at.slice(crossYear ? 0 : 5,16));
        time.dateTime = event.at.replace(' ','T')+'+08:00';
        time.title = event.at+' 北京时间';
        row.append(time,el('span','',event.label));
        if (event.count > 1) row.append(el('small','order-repeat',event.count+' 条'));
        history.append(row);
      }
    }
    if (events.length) {
      render(false);
      info.append(history);
    } else info.append(el('p','muted','暂无可核对的状态记录'));
    if (events.length > Math.min(3,groups.length)) {
      const more = el('button','order-more','查看全部 '+events.length+' 条状态记录');
      more.type = 'button';
      more.setAttribute('aria-expanded','false');
      more.onclick = ()=>{
        const all = more.getAttribute('aria-expanded') !== 'true';
        render(all);
        more.setAttribute('aria-expanded',String(all));
        more.textContent = all ? '收起状态记录' : '查看全部 '+events.length+' 条状态记录';
      };
      info.append(more);
    }
    const notes = [other ? '其他操作 '+other+' 条' : '',o.remarks ? '备注 '+o.remarks+' 条' : ''].filter(Boolean);
    if (notes.length) info.append(el('span','order-notes',notes.join(' · ')+
      (canReadLogs ? (o.remarks ? '（仅显示条数）' : '') : ' · 内容已隐藏')));
  }

  // 主状态决定是否仍为问题单。旧服务的时间线只有中文标签，完整日志按状态码核对。
  function problemInfo(o,offline,logs) {
    const current = o.status===91;
    const verification = current && o.problemKind==='account' ? '账号或密码验证失败' :
      current && o.problemKind==='backup' ? '备用码验证失败' : '';
    const record = logs?.find(item=>item.status===91);
    const sample = offline && o.operations?.find(item=>item.label==='问题订单');
    const event = o.events?.find(item=>item.label==='问题订单');
    if (!current && !record && !sample && !event) return null;
    return {current,verification,at:(record || sample || event)?.at,
      content:record?.content || sample?.detail, note:record?.problemNote};
  }

  function problemPreview(summary,problem,el) {
    if (!problem) return;
    const {current,verification,at} = problem;
    const preview = summary.querySelector('.order-problem-preview') || el('span','order-problem-preview');
    preview.classList.toggle('current',current);
    preview.textContent = [current ? verification || '问题原因待核对' : '历史问题',at?.slice(0,16)]
      .filter(Boolean).join(' · ');
    if (!preview.isConnected) summary.append(preview);
  }

  function problemDetail(box,problem,el) {
    box.replaceChildren();
    box.hidden = !problem;
    if (!problem) return;
    const {current,verification,at,content,note} = problem;
    box.classList.toggle('current',current);
    box.append(el('h3','',current ? '问题详情' : '历史问题'));
    if (verification) box.append(el('strong','',verification));
    if (at) box.append(el('p','order-problem-time','最近问题记录 · '+at+' 北京时间'));
    if (note) box.append(el('p','order-problem-note',note));
    if (content && content!==note) {
      const text = el('p','order-problem-content',content);
      text.dir = 'auto';
      box.append(text);
    }
    if (!verification && !content && !note)
      box.append(el('p','','暂无可核对的问题说明，请在中台核对。'));
    if (verification)
      box.append(el('p','order-problem-tip','请引导客户在订单页重新验证，勿在聊天中索取密码或验证码。'));
  }

  function logEntry(entry,el) {
    const row = el('li'), heading = el('div','order-log-heading');
    const code = entry.status == null ? '' : '（'+entry.status+'）';
    const time = el('time','',entry.at || '时间未知');
    if (entry.at) time.dateTime = entry.at.replace(' ','T')+'+08:00';
    heading.append(el('b','',entry.label+code),time);
    const meta = ['操作人 ID '+(entry.adminId || '未记录')];
    if (entry.id) meta.push('日志 ID '+entry.id);
    const content = el('p','order-log-content',entry.content || '无操作正文');
    content.dir = 'auto';
    row.append(heading,el('div','order-log-meta',meta.join(' · ')),content);
    if (entry.status===91 && entry.problemNote)
      row.append(el('p','order-problem-note',entry.problemNote));
    return row;
  }

  function orderLogs(info,card,orderNo,el,loadLogs,onLogs,fallback) {
    const toggle = el('button','primary order-logs-toggle');
    const status = el('p','order-logs-status');
    const list = el('ol','order-logs');
    toggle.type = 'button';
    status.setAttribute('role','status');
    list.setAttribute('aria-label','订单操作日志');
    let active;
    function clear() {
      active?.abort();
      active = null;
      list.replaceChildren();
      status.textContent = '';
      toggle.textContent = '查看完整日志';
      toggle.setAttribute('aria-expanded','false');
      if (fallback) fallback.hidden = false;
    }
    const visible = ()=>card.isConnected && card.open && !card.closest('[hidden]');
    async function read() {
      if (active || !visible()) return clear();
      const task = active = new AbortController();
      if (fallback) toggle.hidden = true;
      toggle.setAttribute('aria-expanded','true');
      toggle.textContent = '收起完整日志';
      status.textContent = '正在加载操作日志…';
      let result;
      try { result = await loadLogs(orderNo,task.signal); } catch { /* 不展示请求异常正文 */ }
      if (task.signal.aborted) return;
      if (!visible()) return clear();
      if (result?.error || result?.orderNo !== orderNo || !Array.isArray(result.logs)) {
        clear();
        status.textContent = result?.error || '无法核对订单日志，请重试。';
        toggle.textContent = '重新加载日志';
        toggle.hidden = false;
        return;
      }
      const {logs} = result;
      onLogs(result);
      if (fallback) fallback.hidden = logs.length > 0;
      status.textContent = logs.length ? '共 '+logs.length+' 条 · 北京时间 · 仅供内部查看' : '暂无操作日志';
      for (const item of logs) list.append(logEntry(item,el));
    }
    toggle.onclick = read;
    clear();
    info.append(toggle,status,list);
    if (fallback) read();
    return clear;
  }

  // 普通查单已有的时间线始终可用。不能用备注或猜测的状态补齐缺少的日志。
  function localHistory(o,el,offline,remote) {
    const box = el('div','order-detail-history');
    const {events,other} = statusEvents(o);
    const simulated = offline && Array.isArray(o.operations);
    const records = simulated ? o.operations : events;
    if (records.length) {
      const type = simulated ? '模拟记录' : '状态记录';
      box.append(el('p','muted',type+' '+records.length+' 条 · 北京时间 · 最新在前'));
      const list = el('ol','order-timeline');
      for (const record of records) {
        const row = el('li'), time = el('time','',record.at);
        time.dateTime = record.at.replace(' ','T')+'+08:00';
        row.append(time,el('span','',record.label));
        if (simulated && record.detail) row.append(el('p','order-demo-action',record.detail));
        list.append(row);
      }
      box.append(list);
    } else if (!remote) {
      box.append(el('p','muted',o.listOnly ? '当前仅有订单摘要，未提供操作日志。' : '暂无操作日志'));
    }
    if (!simulated && other) box.append(el('p','muted','另有 '+other+' 条操作，摘要未提供明细。'));
    return box;
  }

  function showDetail(root,o,goods,price,el,offline,loadLogs,updatePreview,shipping) {
    const sheet = el('dialog','order-detail-dialog');
    sheet.setAttribute('aria-label','订单详情');
    const head = el('div','order-detail-head');
    const close = el('button','order-detail-close','关闭');
    close.type = 'button';
    close.setAttribute('aria-label','关闭订单详情');
    head.append(el('h2','','订单详情'),close);
    const body = el('div','order-detail-body');
    const summary = el('div','order-detail-summary');
    summary.append(orderHeading(o,goods,el),
      orderNumber(o.orderNo,el),el('b','order-detail-price',price));
    showShipping(summary,shipping,el);
    const problem = el('section','order-problem');
    problem.setAttribute('aria-live','polite');
    problemDetail(problem,problemInfo(o,offline),el);
    body.append(summary,problem);
    const activity = el('section','order-detail-activity');
    const history = localHistory(o,el,offline,!!loadLogs);
    activity.append(el('h2','','操作日志'));
    body.append(activity);
    if (goods.items.length) body.append(purchaseDetails(goods,el));
    const fields = fieldsFor(o,el,true);
    if (fields.childElementCount) body.append(el('h2','','订单信息 · 北京时间'),fields);
    if (o.hint) body.append(el('p','order-guidance '+o.tone,o.hint));
    sheet.append(head,body);
    root.append(sheet);
    let clear;
    function dismiss() {
      clear?.();
      if (sheet.open) sheet.close();
      sheet.remove();
    }
    close.onclick = dismiss;
    sheet.oncancel = event=>{ event.preventDefault(); dismiss(); };
    sheet.showModal();
    if (loadLogs) clear = orderLogs(activity,sheet,o.orderNo,el,loadLogs,result=>{
      const updated = updatePreview(result);
      problemDetail(problem,updated.problem,el);
      showShipping(summary,updated.shipping,el);
    },history);
    activity.append(history);
    return dismiss;
  }

  function create({offline,view,el,icon,confirmEmail,reviewIssue,loadLogs,refresh,expanded=false}) {
    const live = !offline && view?.source === 'datacenter';
    const canReadLogs = live && view.verified === true && !view.conflict && typeof loadLogs === 'function';
    const cleanups = [];
    let closeDetail;
    const clearLogs = ()=>{
      closeDetail?.();
      closeDetail = null;
      cleanups.forEach(clear=>clear());
    };
    const state = offline || live ? view || {orders:[],note:'暂时无法核对当前会话的订单。'} :
      {orders:[],note:'真实查单需要启用现场版并选中有效会话。'};
    const root = el('section','fs-orders');
    root.setAttribute('aria-label','客户订单');
    const title = el('div','order-title');
    title.append(el('h2','',state.name ? state.name+' 的订单' : '客户订单'),
      el('span','order-source',offline ? '模拟数据' : live ? '数据中台 · 只读' : '未接入'));
    root.append(title);
    if (refresh && (live || offline)) {
      const button = el('button','order-refresh',state.pending ? '加载中' : '刷新');
      button.type = 'button';
      button.setAttribute('aria-label','刷新订单');
      if (icon) button.prepend(icon('refresh'));
      button.disabled = !!state.pending || !!state.conflict || (!offline && !state.lookupEmail);
      button.title = state.pending ? '正在加载订单' : button.disabled ? '请先核对当前客户的邮箱' :
        offline ? '重新加载当前会话的模拟订单' : '重新查询当前客户的订单';
      const status = el('p','order-refresh-status');
      status.setAttribute('role','status');
      if (state.refreshing) status.textContent = '正在刷新，当前仍显示上次查询结果。';
      else if (state.refreshedAt) status.textContent = '已刷新 · '+
        new Date(state.refreshedAt).toLocaleTimeString('zh-CN',{hour12:false});
      button.onclick = async ()=>{
        if (button.disabled || !root.isConnected || root.hidden) return;
        button.disabled = true;
        status.textContent = '正在刷新订单…';
        let result;
        try { result = await refresh(); } catch { /* 工作台已断开 */ }
        if (!root.isConnected || result?.ok) return;
        status.textContent = result?.error || '刷新失败，请重新核对当前会话。';
        button.disabled = false;
      };
      title.append(button);
      root.append(status);
    }
    if (!state.orders.length) {
      const message = el('p','order-empty',state.note);
      message.setAttribute('role','status');
      root.append(message);
      if (live && reviewIssue && state.issue?.action==='orders' && state.issue.status===409) {
        const review=el('button','primary order-review','查看诊断');
        review.type='button';
        review.setAttribute('aria-haspopup','dialog');
        review.onclick=()=>reviewIssue(state.issue);
        root.append(review);
      }
      if (live && state.candidate && confirmEmail) {
        const address = el('strong','order-email',state.candidate);
        const confirm = el('button','solid','确认邮箱并查单');
        confirm.type = 'button';
        confirm.onclick = async ()=>{
          confirm.disabled = true;
          try { if (await confirmEmail()) return; } catch { /* 工作台已重建 */ }
          message.textContent = '会话或邮箱发生变化，请重新核对。';
        };
        root.append(address,confirm);
      }
      return {root,count:0,clearLogs};
    }
    const count = state.orders.length;
    const summaryLine = el('div','order-list-meta');
    if (state.total > count) {
      summaryLine.append(el('p','order-sort','已加载 '+count+' / '+state.total+' 单 · 仅对已加载订单排序'));
    } else if (count > 1 && !state.note) {
      summaryLine.append(el('p','order-sort',state.match ? '其余订单按未完成优先、最近更新排序' : '未完成优先 · 同组按最近更新排序'));
    }
    root.append(summaryLine);
    if (state.note) root.append(el('p','order-hint',state.note));
    if (state.detailNote) root.append(el('p','order-sort',state.detailNote));
    const extra = [];
    for (const [index,o] of state.orders.entries()) {
      const entry = el('div','order-entry');
      const card = el('details','order-card'), summary = el('summary');
      card.dataset.order = o.orderNo;
      card.setAttribute('name','customer-orders');
      card.open = index === 0 && !state.note;
      if (index >= pageLimit) {
        card.hidden = true;
        extra.push(card);
      }
      if (state.match === o.orderNo) {
        card.classList.add('is-pinned');
        summary.append(el('span','order-pin','来信指定 · 已置顶'));
      }
      const price = o.status === 0 && o.paymentLabel !== '待核对' ? '' : o.paid ? '实付 '+o.paid : '实付待核';
      const goods = purchase(o), items = goods.items;
      summary.append(orderHeading(o,goods,el,true),
        orderNumber(o.orderNo,el),el('span','order-price',price));
      if (items.length) {
        const first = items[0];
        summary.append(el('span','order-preview',first.name+' × '+first.quantity+
          (items.length > 1 ? ' 等 '+items.length+' 种' : '')));
      }
      // 详情按单核对后同步到本卡片。只保留发货数量、问题类型和时间，不把正文写入快照。
      let shipping = o.shipping ? FSCore.shipping(o.shipping) : null;
      const updatePreview = result=>{
        // 老版服务没有此字段。新版明确返回空值时撤下已过期的剩余量。
        if (result && Object.hasOwn(result,'shipping')) shipping = FSCore.shipping(result.shipping);
        showShipping(summary,shipping,el);
        const problem = problemInfo(o,offline,result?.logs);
        problemPreview(summary,problem,el);
        return {problem,shipping};
      };
      updatePreview();
      const info = el('div','order-body');
      if (items.length) info.append(purchaseDetails(goods,el));
      const fields = fieldsFor(o,el);
      if (fields.childElementCount) info.append(fields);
      if (o.listOnly) info.append(el('p','muted','列表摘要 · 北京时间，未加载单笔详情'));
      else {
        if (o.hint) info.append(el('p','order-guidance '+o.tone,o.hint));
        timeline(info,o,el,canReadLogs);
      }
      const clear = canReadLogs ? orderLogs(info,card,o.orderNo,el,loadLogs,updatePreview) : null;
      if (clear) cleanups.push(clear);
      card.ontoggle = () => {
        if (!card.open) return clear?.();
        for (const other of root.querySelectorAll('.order-card[open]')) {
          if (other !== card) other.open = false;
        }
      };
      card.append(summary,info);
      const footer = el('div','order-entry-actions');
      const detail = el('button','primary order-detail-button','订单详情');
      detail.type = 'button';
      detail.setAttribute('aria-haspopup','dialog');
      detail.title = '查看订单 '+o.orderNo+' 的详情和操作日志';
      detail.onclick = ()=>{
        if (!entry.isConnected || entry.closest('[hidden]')) return;
        clearLogs();
        closeDetail = showDetail(root,o,goods,price,el,offline,canReadLogs ? loadLogs : null,updatePreview,shipping);
      };
      const count = (o.events?.length || 0) + (o.otherLogs || 0);
      const brief = o.listOnly ? '订单摘要' : count ? '操作记录 '+count+' 条' : '暂无操作记录';
      footer.append(el('span','muted',brief),detail);
      entry.append(card,footer);
      root.append(entry);
    }
    if (extra.length) {
      const toggle = el('button','order-toggle');
      toggle.type = 'button';
      function reveal(open) {
        for (const card of extra) {
          if (!open) card.open = false;
          card.hidden = !open;
          card.parentElement.hidden = !open;
        }
        toggle.setAttribute('aria-expanded',String(open));
        toggle.textContent = open ? '收起其余订单' : '展开其余 '+extra.length+' 单';
      }
      toggle.onclick = ()=>reveal(toggle.getAttribute('aria-expanded') !== 'true');
      reveal(expanded);
      summaryLine.append(toggle);
    }
    return {root,count:state.total,match:state.match,clearLogs};
  }
  globalThis.FSOrders = {create};
})();

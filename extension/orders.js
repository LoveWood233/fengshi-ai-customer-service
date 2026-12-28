// 面板只渲染工作台提供的本次会话视图，不查询或持久化订单。
(() => {
  'use strict';
  const pageLimit = 3;
  function timeline(info,o,el) {
    const top = el('div','order-activity');
    top.append(el('b','','订单动态'),el('span','',o.updated ? o.updated.slice(0,16)+' 更新 · 北京时间' : '北京时间'));
    info.append(top);
    // 兼容旧版服务。零码在已付款订单也会出现，不能将这类日志解释为付款状态。
    const events = (o.events || []).filter(e=>e.label !== '未支付' && e.label !== '状态待核对');
    const other = (o.otherLogs || 0) + (o.events || []).length - events.length;
    if (o.otherLogs == null) {
      events.sort((a,b)=>b.at.localeCompare(a.at) || Number(b.label===o.label)-Number(a.label===o.label));
    }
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
    if (notes.length) info.append(el('span','order-notes',notes.join(' · ')+' · 内容已隐藏'));
  }

  function create({offline,view,el,confirmEmail,expanded=false}) {
    const live = !offline && view?.source === 'datacenter';
    const state = offline || live ? view || {orders:[],note:'暂时无法核对当前会话的订单。'} :
      {orders:[],note:'真实查单需要启用现场版并选中有效会话。'};
    const root = el('section','fs-orders');
    root.setAttribute('aria-label','客户订单');
    const title = el('div','order-title');
    title.append(el('h2','',state.name ? state.name+' 的订单' : '客户订单'),
      el('span','order-source',offline ? '模拟数据' : live ? '数据中台 · 只读' : '未接入'));
    root.append(title);
    if (!state.orders.length) {
      const message = el('p','order-empty',state.note);
      message.setAttribute('role','status');
      root.append(message);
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
      return {root,count:0};
    }
    const count = state.orders.length;
    if (state.total > count) {
      root.append(el('p','order-sort','已加载 '+count+' / '+state.total+' 单 · 仅对已加载订单排序'));
    } else if (count > 1 && !state.note) {
      root.append(el('p','order-sort',state.match ? '其余订单按未完成优先、最近更新排序' : '未完成优先 · 同组按最近更新排序'));
    }
    if (state.note) root.append(el('p','order-hint',state.note));
    if (state.detailNote) root.append(el('p','order-sort',state.detailNote));
    const extra = [];
    for (const [index,o] of state.orders.entries()) {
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
      card.ontoggle = () => {
        if (card.open) for (const other of root.querySelectorAll('.order-card[open]')) {
          if (other !== card) other.open = false;
        }
      };
      const price = o.status === 0 && o.paymentLabel !== '待核对' ? '' : o.paid ? '实付 '+o.paid : '实付待核';
      summary.append(el('strong','order-product',o.product),
        el('span','order-badge '+o.tone,o.label),el('span','order-arrow'),
        el('span','order-id',o.orderNo),el('span','order-price',price));
      const items = o.items || [];
      if (items.length) {
        const first = items[0];
        summary.append(el('span','order-preview',first.name+' × '+first.quantity+
          (items.length > 1 ? ' 等 '+items.length+' 种' : '')));
      }
      const info = el('div','order-body');
      if (items.length) {
        const goods = el('div','order-goods');
        goods.append(el('div','order-goods-title','购买明细'));
        for (const item of items) {
          const line = el('div','order-line');
          line.append(el('span','',item.name),el('strong','','× '+item.quantity));
          goods.append(line);
        }
        info.append(goods);
      }
      const fields = el('dl','order-fields');
      function field(label,value,cls='') {
        if (value) fields.append(el('dt','',label),el('dd',cls,value));
      }
      field('游戏区服',o.area);
      if (o.stage !== o.label) field('当前阶段',o.stage);
      if (o.refundRecorded) field('退款记录',o.refund || '金额待核对','order-refund');
      field('退款原因',o.reason);
      field('支付信息',[o.channel,o.paymentLabel].filter(Boolean).join(' · '));
      if (o.created && !o.product.startsWith(o.created.slice(0,16))) field('下单时间',o.created.slice(0,16));
      if (o.status !== 0 && o.paymentLabel !== '待核对') field('付款时间',o.paidAt?.slice(0,16));
      if (o.listOnly) field('最近更新',o.updated?.slice(0,16));
      if (fields.childElementCount) info.append(fields);
      if (o.listOnly) info.append(el('p','muted','列表摘要 · 北京时间，未加载单笔详情'));
      else {
        if (o.hint) info.append(el('p','order-guidance '+o.tone,o.hint));
        timeline(info,o,el);
      }
      card.append(summary,info);
      root.append(card);
    }
    if (extra.length) {
      const toggle = el('button','order-toggle');
      toggle.type = 'button';
      function reveal(open) {
        for (const card of extra) {
          if (!open) card.open = false;
          card.hidden = !open;
        }
        toggle.setAttribute('aria-expanded',String(open));
        toggle.textContent = open ? '收起其余订单' : '展开其余 '+extra.length+' 单';
      }
      toggle.onclick = ()=>reveal(toggle.getAttribute('aria-expanded') !== 'true');
      reveal(expanded);
      title.append(toggle);
    }
    return {root,count:state.total,match:state.match};
  }
  globalThis.FSOrders = {create};
})();

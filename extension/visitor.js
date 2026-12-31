// 顶部身份栏只消费当前快照。悬停、键盘展开和收起都不发请求。
(() => {
  'use strict';
  const countries = new Intl.DisplayNames(['zh-Hans'],{type:'region',fallback:'none'});
  const ratings = new Map([['low','低风险'],['medium','中风险'],['high','高风险']]);
  function mount({host,person,offline,view,el,button,signal,showOrders,watchLeave}) {
    if (!person) return;
    const live = !offline && view?.source === 'datacenter';
    const orders = offline || live ? view : null;
    const source = orders?.member;
    const conflict = !!(person.email && source?.email && person.email.toLowerCase() !== source.email.toLowerCase());
    const member = conflict ? null : source;
    const level = ratings.has(member?.riskLevel) ? member.riskLevel : 'unrated';
    const rating = ratings.get(level) || '未评级';
    const ratingClass = 'visitor-risk risk-'+level;
    const name = person.name || member?.name || orders?.name;
    const candidate = live && orders.candidate;
    const checking = live && orders.checkingEmail;
    const review = checking ? '邮箱核对中' : candidate ? '邮箱待核对' : '';
    const email = checking || candidate || person.email || member?.email || orders?.lookupEmail;
    const label = email || name || (person.uid && '访客 '+person.uid) ||
      (person.suffix ? '会话尾号 '+person.suffix : '当前访客');
    const initial = Array.from(name || email || '访')[0].toUpperCase();
    const trigger = button('',toggle,'visitor-trigger');
    trigger.setAttribute('aria-controls','visitor-profile');
    trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-label',label+(review ? '，'+review : '')+'，风险评估'+rating+'，查看访客资料');
    const avatar = el('span','visitor-avatar',initial);
    avatar.setAttribute('aria-hidden','true');
    const identity = el('span','visitor-identity');
    const subtitle = el('span','visitor-caption');
    subtitle.append(el('span','',email && name ? name : '丰实七鱼客服助手'),
      review ? el('span','visitor-mode pending',review) :
        el('span','visitor-mode',offline ? '离线样本' : '七鱼访客'),el('span',ratingClass,rating));
    identity.append(el('strong','',label),subtitle);
    const arrow = el('span','visitor-arrow');
    arrow.setAttribute('aria-hidden','true');
    trigger.append(avatar,identity,arrow);

    const panel = el('section','visitor-popover');
    panel.id = 'visitor-profile';
    panel.hidden = true;
    panel.setAttribute('aria-label','访客详情');
    panel.tabIndex = -1;
    function heading(title,badge) {
      const head = el('div','visitor-heading');
      head.append(el('h2','',title));
      if (badge) head.append(el('span','',badge));
      panel.append(head);
    }
    function fields(entries) {
      const list = el('dl','visitor-fields');
      for (const [key,value,cls] of entries) {
        if (!value) continue;
        const cell = el('dd',cls,value);
        cell.dir = 'auto';
        list.append(el('dt','',key),cell);
      }
      if (list.children.length) panel.append(list);
    }
    heading(name || '当前访客',person.language);
    fields([
      ['风险评估',rating,ratingClass],
      [review || person.email ? '七鱼邮箱' : member?.email ? '订单邮箱' : '查询邮箱',email],
      ['访客 ID',person.uid],
      ['会话尾号',!person.uid && person.suffix],
    ]);
    heading('数据中台',offline ? '模拟资料' : live ? '只读查询' : '未接入');
    if (!member) {
      const reason = conflict ? '七鱼邮箱与订单邮箱不同，请先核对客户身份。' :
        live ? orders.note || '暂无可核对的会员资料。' :
        offline ? '当前会话暂无可核对的会员资料。' : '真实查单需要启用现场版并选中有效会话。';
      panel.append(el('p','visitor-note',reason));
      if (candidate && showOrders) panel.append(button('去订单页核对邮箱',()=>{
        close();
        showOrders();
      },'visitor-orders'));
    } else {
      fields([
        ['会员 UID',member.uid],
        ['订单姓名',member.name !== name && member.name],
        ['电话尾号',member.phoneTail && '•••• '+member.phoneTail],
        ['国家 / 地区',member.country && countries.of(member.country)],
        ['站点',member.site?.replace(/^站点 (\d+)$/,'编号 $1')],
        ['涉及游戏',member.games?.replace(/^游戏 (\d+)$/,'编号 $1')]
      ]);
      const loaded = orders.orders.length;
      const scope = live ? '按下单邮箱统计' : '';
      heading('订单概况',[scope,loaded < orders.total ? '已加载 '+loaded+' / '+orders.total+' 单' : '']
        .filter(Boolean).join(' · '));
      const metrics = el('div','visitor-metrics');
      for (const [title,value] of [['订单总数',orders.total],['待跟进',member.pending],['已完成',member.completed]]) {
        const cell = el('div');
        cell.append(el('span','',title),el('b','',String(value)));
        metrics.append(cell);
      }
      panel.append(metrics);
      if (loaded < orders.total) panel.append(el('p','visitor-note','待跟进和已完成仅统计已加载的订单。'));
      const bottom = el('div','visitor-bottom');
      bottom.append(el('span','',member.updated ? '最近更新 '+member.updated.slice(0,16)+'（北京时间）' : ''));
      if (showOrders) bottom.append(button('查看订单',()=>{
        close();
        showOrders();
      },'visitor-orders'));
      panel.append(bottom);
    }
    host.append(trigger,panel);

    let timer, fixed = false;
    function open() {
      clearTimeout(timer);
      if (signal.aborted) return;
      if (panel.hidden) watchLeave?.();
      panel.hidden = false;
      trigger.setAttribute('aria-expanded','true');
    }
    function close() {
      clearTimeout(timer);
      fixed = false;
      panel.hidden = true;
      trigger.setAttribute('aria-expanded','false');
    }
    function toggle() {
      if (fixed) return close();
      fixed = true;
      open();
    }
    const listen = (node,event,fn)=>node.addEventListener(event,fn,{signal});
    function leave() {
      clearTimeout(timer);
      if (!fixed) timer = setTimeout(close,140);
    }
    // 切换会话重建节点时浏览器会按上一帧的鼠标位置触发进入事件。
    // 仅当前访客标识上的实际移动才展开，进入详情区域时保留浮层。
    listen(host,'mouseenter',()=>clearTimeout(timer));
    listen(trigger,'pointermove',event=>{
      if (panel.hidden && event.pointerType !== 'touch') open();
    });
    listen(host,'mouseleave',leave);
    listen(document,'fs-dock-leave',leave);
    listen(host,'focusout',e=>{ if (!host.contains(e.relatedTarget)) close(); });
    listen(document,'pointerdown',e=>{ if (!host.contains(e.target)) close(); });
    listen(document,'keydown',e=>{
      if (e.key !== 'Escape' || panel.hidden) return;
      const focusInside = host.contains(document.activeElement);
      close();
      if (focusInside) trigger.focus({preventScroll:true});
    });
    listen(window,'blur',close);
    signal.addEventListener('abort',close,{once:true});
  }
  globalThis.FSVisitor = {mount};
})();

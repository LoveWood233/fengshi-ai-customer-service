// 虚构会话只存在于当前页面，所有操作只更新内存与页面。
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const all = selector => document.querySelectorAll(selector);
  function el(tag, cls = '', value = '') {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = value;
    return node;
  }
  const log = $('.m-chat-pannel-list-scroll');
  const search = $('.search input'), draft = $('#draft'), incoming = $('#incoming-text');
  const initial = Date.now();
  const time = date => new Date(date).toTimeString().slice(0, 8);
  const timestamp = minutes => time(minutes ? initial - minutes * 60000 : Date.now());
  const visitor = (minutes, text) => ({time:timestamp(minutes), text, staff:false});
  const staff = (minutes, text) => ({time:timestamp(minutes), text, staff:true});
  const contactExamples = {
    zh:'手机：+44 7700 900123\n固定电话：+44 20 7946 0123\n邮箱：robin@example.test\n订单号：FS-20261224-001',
    en:'Mobile: +44 7700 900123\nPhone: +44 20 7946 0123\nEmail: robin@example.test\nOrder ID: FS-20261224-001'
  };
  // 交接文档已审批的标准问句和登记别名。每题使用独立的虚构访客，页面不预置回复。
  const faqSamples = [
    ["C02","小禾","优惠码","结算页","优惠码填在哪里，可以同时用几张？","优惠码可以叠加吗？"],
    ["C01","阿泽","购买游戏币","商品列表","我想买游戏币，从哪里开始？","第一次买游戏币怎么下单？"],
    ["C16","佳佳","付款方式","结算页","我能用哪种方式付款？为什么这里没有想用的渠道？","在哪里看可用的付款方式？"],
    ["C25","乐乐","数量换算","商品详情","页面的 K 和 M 分别代表多少游戏币？","100K 是多少游戏币？"],
    ["R25","亦辰","查找订单号","帮助中心","要查之前买的那一单，去哪里找订单号？","商家订单号在哪里找？"],
    ["A03","思雨","账号安全","安全验证","客服聊天里能直接贴验证码，或为了验证而关闭双重认证吗？","可以在客服聊天里发验证码吗？"]
  ];
  // 使用长字符串，便于发现经过 Number 转换时的精度损失。
  const sessions = [
    ...faqSamples.map(([faq,name,topic,page,question,sample],index) => ({
      id:'900000000000001' + String(index + 1).padStart(3,'0'), uid:'demo_' + faq.toLowerCase(),
      faq, name, topic, page, sample, lang:'zh', language:'中文', channel:'网页', unread:0,
      messages:[visitor(index + 1, question)]
    })),
    {id:'900000000000000006', uid:'demo_contact', name:'Robin', lang:'en', language:'英语',
      topic:'联系方式', page:'订单详情', channel:'网页', unread:0, sample:contactExamples.en,
      contact:{}, messages:[visitor(1, 'Could you check my order?')]},
    {id:'900000000000000001', uid:'demo_en', name:'Mia Chen', lang:'en', language:'英语',
      topic:'物流进度', page:'订单详情', channel:'网页', unread:0, sample:'I have not received my package yet.',
      messages:[
        visitor(9, 'Hi! I ordered a desk lamp last week.'),
        staff(8, 'Hi Mia! What does the tracking page show?'),
        visitor(6, 'It says “In transit”.'),
        staff(5, 'When did the tracking status last change?'),
        visitor(3, 'Three days ago. It was due yesterday.'),
        visitor(1, 'Where is my order?')
      ]},
    {id:'900000000000000002', uid:'demo_ja', name:'小森', lang:'ja', language:'日语',
      topic:'退货咨询', page:'售后服务', channel:'移动网页', unread:1, sample:'商品のタグは付いたままです。返品方法を教えてください。',
      messages:[
        visitor(12, 'こんにちは。'), staff(10, 'こんにちは。どのようなご用件でしょうか？'),
        visitor(2, '昨日届いたバッグを返品したいのですが、可能ですか？')
      ]},
    {id:'900000000000000003', uid:'demo_vi', name:'Linh', lang:'vi', language:'越南语',
      topic:'配件缺失', page:'商品详情', channel:'网页', unread:2, sample:'Tôi vẫn chưa nhận được hàng.',
      messages:[
        staff(11, 'Xin chào, mình có thể giúp gì cho bạn?'),
        visitor(6, 'Mình cần hỗ trợ lắp ráp.'), visitor(3, 'Kệ sách mình vừa nhận bị thiếu phụ kiện.')
      ]},
    {id:'900000000000000005', uid:'demo_coupon', name:'Alex', lang:'en', language:'英语',
      topic:'优惠码咨询', page:'结算页', channel:'网页', unread:0, sample:'Can I combine two coupon codes?',
      messages:[visitor(4, 'Where can I enter a coupon code?')]},
    {id:'900000000000000004', uid:'demo_zh', name:'小叶', lang:'zh', language:'中文',
      topic:'发票咨询', page:'订单详情', channel:'移动网页', unread:0, closed:true, sample:'请问能修改发票抬头吗？',
      messages:[
        visitor(24, '在哪里查看电子发票？'), staff(23, '请在订单详情中查看发票信息。'),
        visitor(21, '找到了，谢谢！'), staff(20, '不客气。')
      ]}
  ];

  let active, beforeSearch, filter = 'all', tool = 'customer', toastTimer;
  function toast(text) {
    const notice = $('#toast');
    notice.textContent = text;
    notice.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { notice.hidden = true; }, 2300);
  }
  function avatar(s) {
    const icon = el('span','avatar ' + (s ? s.lang : 'agent'),s ? s.name[0] : '林');
    icon.setAttribute('aria-hidden','true');
    return icon;
  }
  function makeCard(s) {
    const card = el('button','m-session-card m-chat-sessionlist-item');
    card.dataset.id = s.id;
    const detail = el('span','card-text');
    const top = el('span','card-top'), bottom = el('span','card-bottom');
    top.append(el('span','conversation-name',s.name));
    if (s.faq) top.append(el('span','sample-code',s.faq));
    top.append(el('time'));
    bottom.append(el('span','summary'),el('span','unread'));
    detail.append(top,bottom);
    card.append(avatar(s),detail);
    card.onclick = () => select(s);
    $('#cards').append(card);
    return card;
  }
  function message(s, item, index) {
    const host = el('div','m-ct-message');
    host.dataset.messageId = s.uid + '-' + index;
    const row = el('div',item.staff ? 'msg msg-richtext msg-right' : 'msg msg-text msg-left');
    const bubble = el('div','msg-bubble');
    const content = item.staff ? el('div','m-cnt',item.text) : el('p');
    if (!item.staff) content.append(el('span','msg-text-content',item.text));
    content.dir = 'auto';
    // 操作菜单与正文同级，独立于消息内容。
    const menu = el('div','msg-action','复制 | 更多');
    menu.hidden = true;
    bubble.append(content,el('span','msg-left-right'),menu);
    row.append(avatar(item.staff ? null : s),bubble);
    const footer = el('div','msg-footer');
    footer.append(el('span','time',item.time));
    host.append(row,footer);
    return host;
  }
  const empty = el('p','list-empty');
  for (const s of sessions) s.card = makeCard(s);
  $('#cards').append(empty);
  function matches(s) {
    const inList = filter === 'closed' ? s.closed : !s.closed && (filter === 'all' || s.unread);
    const query = search.value.trim().toLowerCase();
    return inList && (s.name.toLowerCase().includes(query) || s.id.includes(query) ||
      s.topic.includes(query) || (s.faq && ('faq ' + s.faq).toLowerCase().includes(query)));
  }
  function showList() {
    const titles = {all:'当前会话', pending:'未读消息', closed:'已结束'};
    $('#list-title').textContent = $('.page-title').textContent = titles[filter];
    for (const b of all('[data-filter]')) b.setAttribute('aria-pressed', b.dataset.filter === filter);
    let count = 0;
    for (const s of sessions) {
      const card = s.card, last = s.messages.at(-1);
      card.hidden = !matches(s);
      if (!card.hidden) count++;
      card.classList.toggle('z-crt',s === active);
      card.setAttribute('aria-pressed',s === active);
      card.querySelector('time').textContent = last.time.slice(0,5);
      card.querySelector('.summary').textContent = (last.staff ? '我：' : '') + last.text;
      card.querySelector('.unread').textContent = s.unread || '';
    }
    $('#count').textContent = count;
    empty.hidden = count > 0;
    empty.textContent = search.value.trim() ? '没有匹配的会话' : filter === 'pending' ? '没有未读消息' : '暂无会话';
    $('#badge').textContent = sessions.reduce((n,s)=>n+s.unread,0) || '';
  }
  function profile() {
    for (const b of all('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === tool);
    const area = $('#profile');
    area.removeAttribute('data-fs-profile-session');
    area.replaceChildren();
    if (!active) return area.append(el('p','','请先选择一个会话。'));
    const s = active;
    const status = s.closed ? '已结束' : '接待中';
    function group(title, fields, cls = '') {
      const section = el('section',cls);
      section.append(el('h3','',title));
      for (const [name,value] of fields) {
        const row = el('div','ant-row');
        const field = el('div','',value);
        if (name === '会话 ID') field.id = 'sid';
        if (name === '最近联系') field.id = 'last-contact';
        row.append(el('div','',name),field);
        section.append(row);
      }
      area.append(section);
      return section;
    }
    if (tool === 'customer') {
      area.setAttribute('data-fs-profile-session',s.id);
      const heading = el('div','profile-title');
      heading.append(avatar(s),el('h2','',s.name),el('small','','模拟访客'));
      area.append(heading);
      const info = group('基本信息',[
        ['姓名',s.name],['访客 ID',s.uid],['地址','—'],['访客语言',s.language]
      ]);
      // 除 Robin 空白档案外，原有模拟访客的预设邮箱保持不变。
      s.contact ??= {email:s.uid + '@example.invalid'};
      const fields = $('#contact-fields').content.cloneNode(true);
      for (const input of fields.querySelectorAll('[data-fs-contact]')) {
        const key = input.dataset.fsContact;
        input.value = s.contact[key] || '';
        input.disabled = !!s.closed;
        input.oninput = () => {
          if (input.isConnected && active === s && !s.closed) s.contact[key] = input.value;
        };
      }
      info.append(fields);
      group('服务记录',[
        ['咨询主题',s.topic],['接待客服','本地坐席 · 林'],['最近联系',s.messages.at(-1).time],['会话状态',status]
      ]);
    } else {
      // 海外工作台只在会话信息标签中显示可核对的编号。
      group('接待信息',[
        ['会话 ID',s.id],['会话状态',status],['接待客服','本地坐席 · 林'],
        ['会话开始时间',s.messages[0].time],['最近消息',s.messages.at(-1).time],
        ['访客消息',s.messages.filter(m=>!m.staff).length],['客服消息',s.messages.filter(m=>m.staff).length]
      ],'m-session-info-detail is-tab');
      group('访问信息',[
        ['来源页面',s.page],['渠道',s.channel],['终端',s.channel === '网页' ? '电脑' : '手机'],
        ['IP 地址','192.0.2.' + (sessions.indexOf(s)+1)]
      ]);
    }
  }
  function updateDraft() {
    $('#length').textContent = draft.value.length + ' / ' + draft.maxLength;
    $('#append').disabled = !active || active.closed || !draft.value.trim();
  }
  function select(s) {
    if (s) {
      if (filter === 'pending') filter = 'all';
      s.unread = 0;
    }
    if (active !== s) {
      if (active) active.draft = active.closed ? '' : draft.value;
      active = s;
      draft.value = s?.draft || '';
      log.replaceChildren();
      if (s) {
        $('#visitor').textContent = s.name;
        $('#channel').textContent = s.channel + ' · ' + s.language;
        log.append(el('div','event','模拟会话开始 · ' + s.messages[0].time),
          ...s.messages.map((item,i)=>message(s,item,i)));
      }
    }
    $('.m-chat-empty').hidden = !!s;
    $('.m-chat-pannel').hidden = !s;
    $('#end-chat').textContent = s?.closed ? '恢复模拟会话' : '结束模拟会话';
    draft.disabled = !s || !!s.closed;
    if (s) draft.setAttribute('data-fs-reply-session',s.id);
    else draft.removeAttribute('data-fs-reply-session');
    draft.placeholder = s?.closed ? '已结束，恢复会话后可继续模拟' : '输入模拟回复，Enter 换行';
    showList();
    profile();
    updateDraft();
    log.scrollTop = log.scrollHeight;
  }
  function append(s, item) {
    if (!s || s.closed || !item.text) return;
    s.messages.push(item);
    if (s === active) {
      log.append(message(s,item,s.messages.length-1));
      log.scrollTop = log.scrollHeight;
      // 来信时不重建正在编辑的客户资料，避免打断输入或丢失光标。
      if (tool === 'customer') $('#last-contact').textContent = item.time;
      else profile();
    } else {
      s.unread++;
      toast(s.name + ' 有一条模拟来信');
    }
    showList();
  }
  for (const b of all('[data-filter]')) b.onclick = () => {
    beforeSearch = undefined;
    filter = b.dataset.filter;
    search.value = '';
    // 未读列表只在主动点选后才消除该访客的提醒。
    select(filter === 'pending' ? undefined : active && matches(active) ? active : sessions.find(matches));
  };
  // 搜索不会自动点开未读会话。取消筛选时回到原会话。
  search.oninput = () => {
    if (active) beforeSearch = active;
    if (active && matches(active)) return showList();
    if (!search.value.trim() && beforeSearch && !beforeSearch.unread && matches(beforeSearch)) select(beforeSearch);
    else select();
  };
  for (const b of all('[data-tool]')) b.onclick = () => { tool = b.dataset.tool; profile(); };
  $('#end-chat').onclick = () => {
    active.closed = !active.closed;
    const restored = !active.closed;
    const next = restored ? active : sessions.find(matches);
    if (restored) filter = 'all';
    select(next);
    toast(restored ? '模拟会话已恢复' : '已移至「已结束」');
  };
  draft.oninput = updateDraft;
  $('#append').onclick = () => {
    append(active,staff(0,draft.value.trim()));
    draft.value = '';
    updateDraft();
  };
  const sender = $('#sender');
  function updateIncoming() {
    $('#inject').disabled = !incoming.value.trim();
  }
  sender.onchange = () => {
    incoming.value = sessions.find(s=>s.id === sender.value).sample;
    updateIncoming();
  };
  $('#simulate').onclick = () => {
    const contacts = sessions.filter(s=>!s.closed);
    if (!contacts.length) return toast('请先从「已结束」中恢复一个模拟会话');
    sender.replaceChildren(...contacts.map(s=>new Option(s.name + ' · ' + (s.faq ? s.faq + ' ' + s.topic : s.language),s.id)));
    if (contacts.includes(active)) sender.value = active.id;
    sender.onchange();
    $('#incoming').showModal();
  };
  incoming.oninput = updateIncoming;
  for (const button of all('[data-contact-example]')) button.onclick = () => {
    incoming.value = contactExamples[button.dataset.contactExample];
    updateIncoming();
    incoming.focus();
  };
  $('#inject').onclick = () => {
    const s = sessions.find(item=>item.id === sender.value);
    append(s,visitor(0,incoming.value.trim()));
    $('#incoming').close();
  };
  for (const button of all('[data-dismiss]')) button.onclick = () => button.closest('dialog').close();
  $('#help').onclick = () => $('#guide').showModal();
  $('#reset').onclick = () => $('#reset-dialog').showModal();
  $('#restore').onclick = () => location.reload();

  $('#status').value = '挂起';
  $('#status').onchange = () => toast('模拟坐席已切换为' + $('#status').value + '，仅在本页生效');
  search.value = '';
  select(sessions[0]);
})();

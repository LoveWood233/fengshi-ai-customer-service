// 只观察当前会话。页内助手的两项表单操作必须另行核对会话和快照。
(() => {
  'use strict';
  function visible(el) {
    if (!el.getClientRects().length || el.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
    for (let n = el; n; n = n.parentElement) {
      const css = getComputedStyle(n);
      if (css.display === 'none' || css.visibility !== 'visible' || css.opacity === '0' ||
          css.contentVisibility === 'hidden') return false;
    }
    return true;
  }
  function one(parent, selector) {
    const found = Array.from(parent.querySelectorAll(selector)).filter(visible);
    return found.length === 1 ? found[0] : null;
  }
  // 七鱼会给坐席超时提醒同时标记 msg-cnotify 和 msg-right。定位末条消息和提取正文都应排除它。
  const forbidden = '.z-withdraw,.z-private,.z-disabled,.z-trashed,.msg-disabled,.msg-quote,' +
    '.msg-sys,.msg-tip,.msg-cnotify,.msg-visitorInput,.m-chat-helper,.m-chat-session,[contenteditable]';
  function bodyNode(row) {
    const bubble = one(row,'.msg-bubble');
    if (!bubble || bubble.closest(forbidden) || bubble.querySelector(
      '.msg-quote,.m-quote,.msg-footer,.msg-header,.withdraw-status,img,video,button,input,textarea,[contenteditable]'
    )) return null;
    // 海外端菜单与正文同级。只接受唯一的正文，不把菜单文案当作消息。
    const parts = bubble.querySelectorAll('.msg-text-content');
    let node;
    if (row.matches('.msg-richtext')) {
      node = one(bubble, ':scope > .m-cnt');
    } else if (parts.length === 1) {
      node = one(bubble, ':scope > p > .msg-text-content');
    } else if (!parts.length && !bubble.querySelector('.msg-action,.msg-left-right')) {
      node = bubble;
    }
    if (!node || node.closest(forbidden) || node.closest('.msg-action,.msg-left-right') ||
        node.querySelector('.msg-action,.msg-left-right,.z-private,.z-withdraw,[hidden],[aria-hidden="true"]')) return null;
    return node;
  }
  function cardId(card) {
    const id = card.getAttribute?.('data-id');
    return /^[1-9]\d{0,29}$/.test(id) ? id : '';
  }
  const emailPattern = /^[\w.+%-]+@[\w.-]+\.[a-z]{2,}$/i;
  const profileFormSelector = '.m-chat-helper .m-customer-profile .m-userInfo-personalInfo form.ant-form';
  const editedFields = new WeakSet();
  const editedSessions = new Set();
  // 七鱼切换会话会重建整个资料表单。按本页观察到的邮箱识别旧资料，不依赖旧节点仍然存在。
  const profileOwners = new Map();
  const emailCaption = /^(?:(?:e-?)?mail(?: address)?|邮箱(?:地址)?|电子邮箱|电子邮件)\s*[:：]?$/i;
  const nameCaption = /^(?:姓名|name)\s*[:：]?$/i;
  function cardTitle(card) {
    return one(card,'.conversation-name,.user-name,.visitor-name,.session-name,.nickname,.nick-name') ||
      one(card,'span.truncate');
  }
  const nameKey = value=>(value || '').normalize('NFC').trim().replace(/\s+/g,' ');
  function distinctName(root,card,name) {
    if (!name || /^(?:guest|anonymous|unknown|visitor|customer|访客|匿名|游客|客户|未知|未命名|--?)$/i.test(name) ||
        /[*…•\u200b-\u200f]|\.\.\./.test(name)) return false;
    const cards=[...root.querySelectorAll('.m-chat-session .m-session-card')].filter(visible);
    return cards.includes(card) && !cards.some(other=>other!==card &&
      nameKey(cardTitle(other)?.innerText).toLowerCase()===name.toLowerCase());
  }
  // 七鱼只读资料仍有 label[for]，值却是普通 span。只读同一行的值区，排除 Email source、备注等其他字段。
  function profileField(form,caption) {
    const rows = [...form.querySelectorAll('.ant-form-item')].filter(row=>{
      const label = row.querySelector('.ant-form-item-label label, label');
      return label && caption.test(label.textContent.trim()) && visible(row) && visible(label);
    });
    if (rows.length !== 1) return null;
    const row = rows[0];
    const fields = [...row.querySelectorAll('input[type="email"],input[type="text"],input:not([type])')].filter(visible);
    if (fields.length) {
      const label = row.querySelector('.ant-form-item-label label, label');
      return fields.length === 1 && (!label.htmlFor || label.htmlFor === fields[0].id) ? fields[0] : null;
    }
    const content = one(row,'.ant-form-item-control-input-content');
    if (!content || content.isContentEditable || content.querySelector('input,textarea,select,[contenteditable]'))
      return null;
    return content;
  }
  function visitorIdentity({root,card,id},offline,lookup,proof) {
    const clean = v=>typeof v === 'string' && v.length<=80 && !/[\x00-\x1f<>@\u202a-\u202e\u2066-\u2069]/.test(v) ?
      v.trim() : '';
    const email = v=>typeof v === 'string' && v.length<=254 && emailPattern.test(v.trim()) ? v.trim() : '';
    const key = v=>typeof v === 'string' && /^[\w.-]{1,64}$/.test(v) ? v : '';
    const visitorId = node=>key(node?.getAttribute?.('data-visitor-id')) || key(node?.getAttribute?.('data-user-id'));
    const title = cardTitle(card);
    const name = title?.innerText?.trim();
    const person = {
      name:clean(name),uid:visitorId(card),
      email:email(card.getAttribute?.('data-visitor-email')) || email(card.getAttribute?.('data-email')) || email(name),
      language:clean(card.getAttribute?.('data-visitor-language')),suffix:id.length>6 ? id.slice(-6) : ''
    };
    if (lookup) {
      const addresses = ['data-visitor-email','data-email'].map(k=>email(card.getAttribute?.(k))).filter(Boolean);
      lookup.verified = addresses.length > 0;
      lookup.conflict = new Set(addresses.map(v=>v.toLowerCase())).size > 1;
    }
    // 卡片和右栏可能异步切换。匹配姓名只产生复核候选，不能立即启动查单。
    const form = one(root,offline ? '[data-fs-profile-session]' : profileFormSelector);
    if (!form) return person;
    if (offline) {
      if (form.dataset?.fsProfileSession !== id) return person;
      for (const row of form.querySelectorAll('.ant-row:not(.contact-field)')) {
        if (!visible(row) || row.children.length!==2) continue;
        const label = row.children[0].innerText.trim(), value = row.children[1].innerText.trim();
        if (label === '访客 ID') person.uid = key(value);
        if (label === '访客语言') person.language = clean(value);
      }
      person.email = email(one(form,'input[data-fs-contact="email"]')?.value) || person.email;
    } else {
      const sid = form.closest('[data-session-id]')?.getAttribute('data-session-id');
      const owner = visitorId(form.closest('[data-visitor-id],[data-user-id]'));
      if ((sid && sid !== id) || (owner && person.uid && owner !== person.uid)) {
        if (lookup) lookup.conflict = true;
        return person;
      }
      const linked = sid === id || !!(person.uid && owner === person.uid);
      if (!linked && !lookup) return person;
      if (linked) {
        person.uid ||= owner;
        // 右侧资料和会话可能异步切换，仅使用明确属于当前访客的语言。
        const rows = [...form.querySelectorAll('.ant-row')].filter(row=>visible(row) &&
          row.children.length===2 && /^(?:访客语言|客户语言|(?:visitor|customer) language)\s*[:：]?$/i
            .test(row.children[0].innerText.trim()));
        if (rows.length===1) person.language ||= clean(rows[0].children[1].innerText);
      }
      const field = profileField(form,emailCaption);
      const value = email(field?.value ?? field?.innerText);
      if (!value || value.includes('..')) return person;
      const address=value.toLowerCase();
      const prior=profileOwners.get(address);
      const selected=nameKey(person.name);
      if (!linked) {
        const nameField=profileField(form,nameCaption);
        const profileName=nameKey(clean(nameField?.value ?? nameField?.innerText));
        const reused=prior && prior.id!==id;
        if ((selected && profileName && selected!==profileName) ||
            (reused && (!profileName || !selected || prior.name!==selected))) {
          lookup.stale=true;
          return person;
        }
        const editing=[field,nameField].some(node=>node && (editedFields.has(node) || document.activeElement===node));
        if (form.closest('[aria-busy="true"],.ant-spin-blur') ||
            form.querySelector('.ant-spin-spinning,.ant-skeleton')) lookup.reason='loading';
        else if (editing || editedSessions.has(id)) lookup.reason='edited';
        else if (reused) lookup.reason='repeat';
        else if (!selected || !profileName) lookup.reason='missing';
        else if (!distinctName(root,card,selected)) lookup.reason='ambiguous';
        else {
          lookup.reason='matched';
          if (proof) Object.assign(proof,{title,form,field,nameField});
        }
      }
      if (lookup) {
        if (person.email && person.email.toLowerCase() !== address) lookup.conflict = true;
        else if (linked && !editedFields.has(field) && document.activeElement !== field)
          lookup.verified = true;
        else if (!lookup.verified) lookup.candidate = value;
        if (proof && !lookup.conflict && lookup.reason!=='loading' &&
            (linked || !prior || (prior.id===id && !prior.name)))
          profileOwners.set(address,{id,name:selected});
      }
      if (linked) person.email ||= value;
    }
    return person;
  }
  function sessionInfo(card) {
    const id = cardId(card);
    const labels = Array.from(document.querySelectorAll('.m-chat-helper .m-session-info-detail .ant-row'))
      .filter(row=>visible(row) && /^(?:会话|conversation|session)\s*ID\s*[:：]?$/i.test(row.firstElementChild?.innerText.trim()));
    const verified = !!id && labels.length === 1 && labels[0].children.length === 2 &&
      labels[0].children[1].innerText.trim() === id;
    return {id, verified, conflict:labels.length > 0 && !verified};
  }
  const messageRows = '.m-ct-message .msg-text, .m-ct-message .msg-richtext';
  const conflictError = '会话 ID 不一致，请等工作台完成切换后再试。';
  function messageId(row) {
    return row?.closest('.m-ct-message')?.getAttribute('data-message-id') || '';
  }
  function eligible(row, left) {
    return visible(row) && !row.closest(forbidden) &&
      !row.closest(left ? '.msg-wrap.right' : '.msg-wrap.left');
  }
  // 扫描只定位控件。由用户展开时再读取该行正文，宿主始终在原气泡外。
  function bubbleRow(row) {
    if (!row.matches('.msg-left') || row.matches('.msg-right') || !eligible(row,true)) return null;
    const node = bodyNode(row), host = row.closest('.m-ct-message');
    if (!node || !host || host.querySelectorAll('.msg-text, .msg-richtext').length !== 1) return null;
    const footer = one(host,'.msg-footer');
    return {row,node,host,key:messageId(row),footer:footer && !footer.closest('.msg-bubble') ? footer : null};
  }
  // 此处只确认最新来信之后有无客服回复。授权工作台另行整理推荐所需的上下文。
  function lastReply(rows, incoming) {
    const anchor = Array.prototype.lastIndexOf.call(rows,incoming);
    if (anchor < 0) return null;
    for (let i=rows.length-1; i>anchor; i--) {
      const row = rows[i];
      if (row.matches('.msg-right') && !row.matches('.msg-left') &&
          eligible(row,false) && bodyNode(row)) return row;
    }
    return null;
  }
  // 反馈和推荐只取可见正文。允许常见排版标签，不复制 HTML、链接地址、菜单或消息元数据。
  function conversationText(row) {
    const node = bodyNode(row);
    if (!node || node.closest('form,blockquote,.m-quote,.msg-name,.msg-attachment,.msg-file,[role="textbox"]') ||
        node.querySelector(forbidden+',.msg-name,.nickname,.msg-time,.msg-sender,.msg-attachment,.msg-file,'+
          '.msg-avatar,.msg-bubble,.m-ct-message,[download],[role="button"],[role="textbox"]')) return '';
    for (const part of node.querySelectorAll('*')) {
      if (!part.matches('p,div,span,a,br,b,strong,i,em,u,s,del,ins,code,pre,small,sub,sup,font,ul,ol,li,h1,h2,h3,h4,h5,h6') ||
          !visible(part)) return '';
    }
    return node.innerText.trim();
  }
  function inspect(checkHistory) {
    const root = one(document, '.m-kefu-chat');
    if (!root) return {status:'unknown'};
    if (Array.from(root.querySelectorAll('.m-chat-mask,.m-kefu-chat-loading')).some(visible))
      return {status:'waiting'};
    if (Array.from(root.querySelectorAll('.m-chat-empty')).some(visible)) return {status:'empty'};
    const card = one(root, '.m-chat-session .m-session-card.z-crt');
    const list = one(root, '.m-chat-pannel .m-chat-pannel-list');
    if (!card || list?.closest('.m-chat-helper,.m-chat-session') ||
        (!list && root.querySelector('.m-chat-pannel .m-chat-pannel-list'))) return {status:'unknown'};
    const context = {root,card, list, id:cardId(card), status:'waiting'};
    if (sessionInfo(card).conflict) return {...context, conflict:true};
    // 资料可能先于聊天区挂载。此时只允许用已绑定当前卡片或会话的邮箱预查订单。
    if (!list) return context;
    const rows = list.querySelectorAll('.m-ct-message .msg-text.msg-left, .m-ct-message .msg-richtext.msg-left');
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (!visible(row) || row.closest(forbidden)) continue;
      if (row.matches('.msg-right') || row.closest('.msg-wrap.right')) return context;
      const node = bodyNode(row);
      if (!node) return context;
      const text = node.innerText.trim();
      if (!text || text.length > 2000) return context;
      const history = list.querySelectorAll(messageRows);
      if (!checkHistory(context.id,history,row,node,text)) return {status:'waiting',card,list,id:context.id};
      const reply = lastReply(history,row);
      return {...context, status:'ready', node, text, messageId:messageId(row), reply, replyId:messageId(reply)};
    }
    return context;
  }

  function connect(config, notify) {
    let closed = false, timer, version = 0, previous, suspended, latest, auto;
    const owners = new WeakMap();
    const rowOwners = new WeakMap(), messageOwners = new Map();
    const initialURL = location.href;
    const site = globalThis.FSCore?.workspace(config.url);
    const employee = !!site && !site.offline;
    const liveOrders = employee && config.authorized===true && !config.offline && window === window.top && globalThis.FSOrderData;
    const history = config.authorized === true && window === window.top && globalThis.FSConversation;
    const threads = new Map();
    let historyDirty = true;
    const unsubscribeOrders = liveOrders ? liveOrders.subscribe(id=>{
      if (!closed && !document.hidden && previous?.id === id) scan(true);
    }) : null;
    const rules = globalThis.FSOrderRules;
    const unsubscribeRules = rules?.subscribe(()=>{
      if (!closed && rules.loaded && !document.hidden) scan(true);
    });
    const forms = config.embedded && (employee || config.offline) && globalThis.FSFields?.create({
      offline:!!config.offline, one, visible, valid:stillCurrent
    });
    const bubbles = (employee || config.offline || config.readOnly) ? globalThis.FSBubbles?.create({
      inspectRow:bubbleRow,
      notify:msg=>{ if (!closed) notify(msg); },
      valid(id,list,row) {
        if (closed || document.hidden || !samePage() || !list?.contains(row) || !id) return false;
        const now = inspect(checkHistory);
        return now.id === id && now.list === list && !!bubbleRows(now);
      }
    }) : null;
    function bubbleRows(context) {
      if (!context.root || !context.list || !context.id || context.conflict) return null;
      const rows = context.list.querySelectorAll(messageRows);
      // 最新来信可能是非文字消息，较早的文字来信仍可单独翻译。
      return context.status === 'ready' || checkHistory(context.id,rows) ? rows : null;
    }
    // 切换时新来信可能先挂载，上一位访客或客服的历史行稍后才移除。
    // 只核对行和消息编号，不读历史正文。整批通过后才登记归属，避免给过渡中的旧行改绑。
    function checkHistory(id,rows,incoming,node,text) {
      const fresh = [];
      for (const row of rows) {
        const key = messageId(row), known = rowOwners.get(row);
        if (known?.id === id && known.key === key) continue;
        // 编号在重绘时可能短暂缺失。有明确的新编号时才允许复用旧行。
        const owner = messageOwners.get(key) ||
          ((!key || !known?.key || known.key === key) && known?.id);
        if ((!id && !owner) || !visible(row) || row.closest(forbidden)) continue;
        if (owner && owner !== id) {
          // 无编号的当前来信沿用原规则，必须能核对同一正文节点已换成新内容。
          const previousBody = row === incoming && owners.get(node);
          if (!id || key || known?.key || previousBody?.id !== owner || previousBody.text === text) return false;
        }
        fresh.push([row,key]);
      }
      for (const [row,key] of fresh) {
        rowOwners.set(row,{id,key});
        if (key) {
          // 仅在当前连接保留近期编号，以核对工作台重绘后的副本。
          messageOwners.set(key,id);
          if (messageOwners.size > 4096) messageOwners.delete(messageOwners.keys().next().value);
        }
      }
      return true;
    }
    function stillCurrent(context) {
      if (closed || document.hidden || !samePage() || previous !== context || !context?.id ||
          context.conflict || !context.root || !context.card.isConnected || !context.list?.isConnected) return false;
      const now = inspect(checkHistory);
      return ['root','card','list','id','node','status','messageId','text','reply','replyId','conflict']
        .every(k=>now[k] === context[k]);
    }
    // 在读取反馈记录或核对日志请求时重新确认当前访客，不触发 scan、查单或填表。
    function verifiedVisitor(requestVersion) {
      const context = previous;
      if (config.authorized !== true || !employee || config.offline || window !== window.top ||
          requestVersion !== version || !context?.identity || context.lookup?.conflict ||
          !stillCurrent(context)) return null;
      const lookup = liveOrders ? {} : undefined;
      const person = visitorIdentity(context,false,lookup);
      if (lookup?.conflict || JSON.stringify([person,lookup]) !== context.identity ||
          !checkHistory(context.id,context.list.querySelectorAll(messageRows))) return null;
      return person;
    }
    function feedbackHistory(requestVersion) {
      const person = verifiedVisitor(requestVersion);
      return person ? collect(previous,person,false) : {error:'无法核对当前会话记录，请重新选择会话后再试。'};
    }
    function orderLogContext({version:requestVersion,orderNo}) {
      const denied = {error:'无法核对当前订单，请重新选择会话。'};
      if (!previous?.canQuery || previous.lookup?.stale || !verifiedVisitor(requestVersion) ||
          !liveOrders.hasLookup(previous.id)) return denied;
      const view = liveView(previous);
      if (!view?.verified || view.conflict || !view.orders.some(row=>row.orderNo===orderNo)) return denied;
      const binding = liveOrders.binding(previous.id,view,false);
      if (binding.context !== 'linked') return denied;
      return {ok:true,session:binding.session,tenant:location.hostname,orderNo};
    }
    function collect(context,person,recommend) {
      const error = {error:'无法核对当前会话记录，请重新选择会话后再试。'};
      const bound = node => {
        const sid = node.closest('[data-session-id]')?.getAttribute('data-session-id');
        const uid = node.closest('[data-visitor-id]')?.getAttribute('data-visitor-id') ||
          node.closest('[data-user-id]')?.getAttribute('data-user-id');
        return (!sid || sid === context.id) && (!uid || !person.uid || uid === person.uid);
      };
      if (!bound(context.list)) return error;
      const unsupported = {error:'无法识别最新消息的文字内容，已暂停推荐，避免引用旧消息。'};
      const messages = [], seen = new Set();
      const failed='.z-failed,.z-sending,.msg-failed,.msg-sending,.send-failed';
      let clipped = false, anchor = 'opening';
      // 图片、引用等无法核实的最新消息不能默认为一条更早的来信，也不能冒充空白会话。
      const newest = recommend && Array.from(context.list.querySelectorAll(
        '.m-ct-message .msg-left, .m-ct-message .msg-right')).findLast(row=>
          visible(row) && !row.closest(forbidden) && !row.closest(failed) &&
          !row.closest('.m-ct-message')?.querySelector(failed));
      const hosts = context.list.querySelectorAll(recommend ?
        '.m-ct-message, .msg-sys, .msg-tip, .msg-history, .history-divider' : '.m-ct-message');
      for (let i=hosts.length-1; i>=0; i--) {
        const host = hosts[i];
        if (!visible(host)) continue;
        if (recommend && !host.matches('.m-ct-message')) {
          if (messages.length) messages.at(-1).boundary=true;
          continue;
        }
        if (!bound(host)) return error;
        const key = host.getAttribute('data-message-id') || '';
        // 重绘时同编号只取最后出现的版本。已撤回的副本不能暴露旧内容。
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        if (host.closest(forbidden) || host.parentElement.closest('.m-ct-message') ||
            host.querySelector('.z-private,.z-withdraw,.withdraw-status,.msg-quote,.m-quote,.m-ct-message')) continue;
        if (recommend && (host.matches(failed) || host.querySelector(failed))) continue;
        const rows = host.querySelectorAll('.msg-text, .msg-richtext');
        if (rows.length !== 1) continue;
        const row = rows[0], left = row.matches('.msg-left');
        if (left === row.matches('.msg-right') || !eligible(row,left)) continue;
        const owner = rowOwners.get(row);
        if (!bound(row) || owner?.id !== context.id || owner.key !== key ||
            (key && messageOwners.has(key) && messageOwners.get(key) !== context.id)) return error;
        const text = conversationText(row);
        if (!text) continue;
        if (recommend && !messages.length) {
          if (row!==newest) return unsupported;
          if (!key || key.length>128 || /[\s\x00-\x1f\x7f]/.test(key))
            return {error:'无法核对最新消息的编号，已暂停推荐。'};
          if (left && (key!==context.messageId || row!==context.node?.closest('.msg-left') ||
              text!==context.text)) return error;
          anchor=(left ? 'visitor:' : 'staff:')+key;
        }
        if (messages.length === 300) { clipped = true; break; }
        if (text.length > 2000) clipped = true;
        messages.push({role:left ? 'visitor' : 'staff',text:recommend ? text :
          text.slice(0,2000).replace(/[\ud800-\udbff]$/,'')});
        if (recommend && messages.length===80) break;
      }
      if (recommend) {
        if (!messages.length && (newest || context.node)) return unsupported;
        return {ok:true,messages:messages.reverse(),anchor};
      }
      if (!messages.length) return {error:'当前会话没有可附带的文字消息。'};
      return {ok:true,messages:messages.reverse(),clipped};
    }
    // 按完整会话 ID 在本次连接内缓存脱敏结果。重绘、撤回和同一会话换人都重新核对当前可见记录。
    function prepareThread(context) {
      const rows=collect(context,context.visitor,true);
      // 保留校验失败的具体原因，避免把附件、缺号或归属冲突都提示成加载中。
      const value=rows.ok ? history.prepare(context.id,rows.messages,!!config.offline) : rows;
      if (!value) return null;
      if (rows.ok) value.anchor=rows.anchor;
      const saved=threads.get(context.id);
      const current=saved && JSON.stringify(saved)===JSON.stringify(value) ? saved : value;
      threads.delete(context.id);
      threads.set(context.id,current);
      if (threads.size>24) threads.delete(threads.keys().next().value);
      return current;
    }
    // 只在点击生成和核对结果时向面板返回脱敏正文。这里不执行 scan，避免触发自动填入。
    function mmoContext({version:requestVersion,chatOnly,complete,expectedSession}) {
      const error = {error:'无法核对当前对话，请等待会话加载完成后重试。'};
      const context = previous;
      if (!history || requestVersion!==version || !stillCurrent(context)) return error;
      if (context.lookup?.conflict) return {error:'访客资料存在冲突，请核对当前会话。'};
      if (!context.thread) return error;
      if (config.offline) {
        if (!globalThis.FSCore?.workspace(location.href,{workspaces:[]})?.offline ||
            document.body?.dataset?.qiyuOffline !== '1') return error;
      } else if (!employee || !context.canQuery) return error;
      const data=globalThis.FSOrderData;
      if (!data) return {error:'请加载已授权的 MMOEXP 现场版。'};
      const {id}=context;
      const check=employee ? {} : undefined;
      const person=visitorIdentity(context,!!config.offline,check);
      if (check?.conflict || JSON.stringify([person,check])!==context.identity)
        return {error:'访客资料已变化，请核对当前会话。'};
      if (!checkHistory(id,context.list.querySelectorAll(messageRows))) return error;
      const thread=prepareThread(context);
      if (!thread || thread!==context.thread) return {error:'对话记录已变化，请核对后重试。'};
      if (thread.error) return {error:thread.error};
      if (thread.blocked) return {error:'来信可能含敏感信息，请由客服人工处理。'};
      const binding=data.binding(id,employee ? liveView(context) : null,!!config.offline,chatOnly===true);
      if (binding.error) return binding;
      const round=history.round(id,thread.anchor);
      // 生成成功并再次核对快照后才记账。校验译文和重新打开面板都不消耗次数。
      if (complete!==undefined) {
        if (expectedSession!==undefined && binding.session!==expectedSession)
          return {error:'订单查询已更新，请核对后重新生成。'};
        if (complete!==round.used+1 || complete>round.limit) return {error:'本轮生成次数已变化，请重新核对会话。'};
        round.used=complete;
      }
      return {ok:true,...binding,tenant:employee ? location.hostname : 'offline',messageId:thread.anchor,
        text:context.text || '',prepared:thread.payload,used:round.used,limit:round.limit};
    }
    function profileForm(context) {
      if (!auto || auto.id !== context.id || document.hidden || document.hasFocus?.() === false ||
          !stillCurrent(context)) return null;
      return forms.profile(context);
    }
    function applyProfile(context) {
      if (!auto || auto.id !== context.id) return {enabled:false};
      auto.pending = false;
      if (context.status !== 'ready') return {enabled:true,reason:'正在等待访客文字来信。'};
      // 切回窗口、重绘消息或手动清空字段都不应再次填入同一条来信。
      const {messageId,node,text} = context;
      if (messageId ? auto.ids.has(messageId) : auto.nodes.get(node) === text) return {enabled:true};
      try {
        const form = profileForm(context);
        if (!form) {
          auto.pending = true;
          return {enabled:true,reason:'已暂停填入。返回当前会话并打开客户资料后继续。'};
        }
        if (messageId) auto.ids.add(messageId);
        else auto.nodes.set(node,text);
        return {enabled:true,...forms.fillProfile(context,form)};
      } catch {
        auto = null;
        return {enabled:false,reason:'请核对客户资料，自动填入已暂停。'};
      }
    }
    function samePage() {
      if (location.hash || location.username || location.password) return false;
      // 同一租户切换聊天时可能改查询串或末尾斜线。其他工作台仍只接受原地址。
      if (employee) return location.origin + '/chat' === config.url.replace(/\/$/,'') &&
        /^\/chat\/?$/.test(location.pathname);
      const url = location.protocol === 'file:' ? location.href : location.origin + location.pathname;
      return location.href === initialURL && url === config.url;
    }
    function liveView(context,confirmed=false,refresh=false) {
      return liveOrders.forLiveSession({id:context.id,visitor:context.visitor,text:context.text,
        lookup:context.lookup,checking:!!context.checking,confirmed,refresh});
    }
    let review;
    function cancelReview() {
      if (review) clearTimeout(review.timer);
      review=null;
    }
    // 姓名匹配仅用于缺少明确归属 ID 的工作台，等待一秒后重新读取卡片和资料。
    // 延时结束时从当前快照取值。节点被替换、资料变化或会话切换时，旧回调不能发起请求。
    function reviewProfile(next) {
      const candidate=next.lookup?.candidate;
      next.checking=!!(config.authorized===true && next.canQuery && candidate &&
        !next.lookup.conflict && next.lookup.reason==='matched' && !/\.invalid$/i.test(candidate) &&
        !liveOrders.hasLookup(next.id));
      if (!next.checking) return cancelReview();
      const evidence=[next.id,next.identity,next.root,next.card,next.list,next.proof.title,
        next.proof.form,next.proof.nameField,next.proof.field];
      if (review && evidence.every((item,i)=>item===review.evidence[i])) return;
      cancelReview();
      const job={evidence,proof:next.proof,card:next.card};
      review=job;
      job.timer=setTimeout(()=>{
        if (closed || job!==review) return;
        scan();
        if (job!==review) return;
        cancelReview();
        if (!previous?.checking || !stillCurrent(previous)) return scheduleScan();
        const view=liveView(previous,true);
        notify({type:'orderUpdate',version,view});
      },1000);
    }
    function offlineView(next,refresh=false) {
      const sample = {
        '900000000000000006':'robin', '900000000000000001':'mia',
        '900000000000000002':'komori', '900000000000000003':'linh',
        '900000000000001005':'yichen', '900000000000000005':'alex',
        '900000000000001004':'lele'
      }[next.id];
      return globalThis.FSOrderData?.forSession({offline:true,id:next.id,sample,text:next.text,refresh});
    }
    function refreshOrders(requestVersion) {
      const context = previous;
      const denied = {error:'当前会话或客户资料已变化，请核对后重试。'};
      if (requestVersion!==version || !stillCurrent(context)) return denied;
      if (config.offline) {
        if (document.body?.dataset?.qiyuOffline!=='1' ||
            !globalThis.FSCore?.workspace(location.href,{workspaces:[]})?.offline ||
            !checkHistory(context.id,context.list.querySelectorAll(messageRows))) return denied;
        const view=offlineView(context,true);
        if (!view) return denied;
        notify({type:'orderUpdate',version,view});
        return {ok:true};
      }
      // 命令只带快照版本。重新核对选中的卡片和资料，绝不接收面板传来的邮箱或单号。
      if (!liveOrders || !context.canQuery || !liveOrders.hasLookup(context.id) ||
          !verifiedVisitor(requestVersion)) return denied;
      const view=liveView(context,false,true);
      if (!view?.refreshing) return denied;
      // 响应经原有的订阅通道回传，离开会话后仅更新其独立缓存。
      scan(true);
      return {ok:true};
    }
    function scan(orderChange=false) {
      if (closed || (rules && !rules.loaded)) return;
      if (!samePage()) return leave();
      let next, owner;
      try {
        next = document.hidden ? {status:'hidden'} : inspect(checkHistory);
        if (next.node) {
          // 卡片可能重绘，优先核对稳定的会话号。换卡后旧气泡和旧消息副本都不能串到新会话。
          owner = owners.get(next.node);
          const changed = owner && (owner.id !== next.id || (!next.id && owner.card !== next.card));
          const staleNode = changed && (owner.messageId && next.messageId
            ? owner.messageId === next.messageId : owner.text === next.text);
          const staleCopy = latest && latest.id !== next.id && latest.messageId === next.messageId;
          if (staleNode || staleCopy) {
            next = {status:'waiting', card:next.card, list:next.list, id:next.id};
          } else {
            owners.set(next.node, {card:next.id ? null : next.card,id:next.id,
              messageId:next.messageId,text:next.text});
            latest = next.id && next.messageId ? {id:next.id,messageId:next.messageId} : null;
          }
        }
      } catch { next = {status:'unknown'}; }
      // 加载更早的记录不会改变最新来信，也应同步翻译入口。
      if (bubbles) {
        try { bubbles.sync(next,bubbleRows(next)); }
        catch { bubbles.clear(); }
      }
      const offline = config.offline === true && document.body?.dataset?.qiyuOffline === '1' &&
        globalThis.FSCore?.workspace(location.href,{workspaces:[]})?.offline === true;
      if ((offline || employee) && next.id && next.root && !next.conflict) {
        try {
          if (liveOrders) {
            next.lookup = {};
            next.proof = {};
          }
          next.visitor = visitorIdentity(next,offline,next.lookup,next.proof);
          next.identity = JSON.stringify([next.visitor,next.lookup]);
        } catch { /* 资料区重建时清空旧标识，保留当前会话的其他功能。 */ }
      }
      const readable = next.root && next.id && next.list && !next.conflict && (next.status==='ready' ||
        (next.status==='waiting' && checkHistory(next.id,next.list.querySelectorAll(messageRows))));
      next.canQuery = !!liveOrders && !!next.visitor && !next.conflict && !!(readable ||
        (!next.list && next.lookup?.verified && !next.lookup.conflict && !next.lookup.stale));
      const canPreview = offline && readable;
      reviewProfile(next);
      const same = previous && ['root','card','id','node','list','status','text','messageId','reply','replyId','conflict','identity','canQuery']
        .every(k=>previous[k] === next[k]);
      if (history && readable && (next.canQuery || canPreview) && next.visitor && !next.lookup?.conflict) {
        try {
          next.thread=same && !historyDirty && orderChange!==true ? previous.thread : prepareThread(next);
        } catch { next.thread=null; }
      }
      historyDirty=false;
      const canAct = forms && readable;
      // 开关仅属于本标签的当前会话。隐藏、短暂加载或切换资料页签只暂停，不撤销选择。
      if (auto && (next.status === 'empty' || next.conflict || (next.card && auto.id !== next.id)))
        auto = null;
      if (same && previous.thread===next.thread && !(auto?.pending && canAct && profileForm(previous))) {
        // 只替换当前快照的订单和会员资料，保留翻译、推荐与草稿任务。
        if (orderChange === true && (next.canQuery || canPreview))
          notify({type:'orderUpdate',version,view:canPreview ? offlineView(next) : liveView(next)});
        return;
      }
      const data = {status:next.status, text:next.text || ''};
      if (next.thread?.counts) {
        const round=history.round(next.id,next.thread.anchor);
        data.contextCounts={...next.thread.counts,used:round.used,limit:round.limit};
      }
      if (next.visitor) data.visitor = next.visitor;
      // 只向面板传递展示字段。查单以工作台文档内的完整会话编号隔离。
      if (next.canQuery) data.orderView = liveView(next);
      if (canPreview) data.orderView = offlineView(next);
      if (next.reply) data.answered = true;
      // 隐藏时撤销旧版本，仅在连接内以弱引用和编号核验，编号不传给界面。
      if (next.status === 'hidden' && (previous?.status === 'ready' || previous?.thread?.payload) && previous.id) {
        suspended = {id:previous.id,messageId:previous.messageId,replyId:previous.replyId,answered:!!previous.reply,
          nodes:new WeakSet([previous.node,previous.reply].filter(Boolean))};
      } else if ((next.status === 'ready' || next.thread?.payload) && next.id) {
        if (suspended?.id === next.id) {
          if (suspended.nodes.has(next.node) && (!next.reply || suspended.nodes.has(next.reply)) &&
              owner?.id === next.id && owner.text === next.text && suspended.messageId === next.messageId &&
              suspended.answered === !!next.reply && suspended.replyId === next.replyId) data.resumed = true;
          else data.sameSession = true;
        } else if (previous?.id === next.id && previous.status === 'ready' && next.status === 'ready') {
          if (previous.messageId !== next.messageId || previous.text !== next.text ||
              (!next.messageId && previous.node !== next.node)) data.updated = true;
          else if (previous.reply === next.reply && previous.replyId === next.replyId) data.resumed = true;
          else if (next.thread?.payload) data.sameSession = true;
        } else if (previous?.id === next.id && previous.thread?.payload && next.thread?.payload) {
          // 主动问候、单方发言与首条来信之间切换时，同一会话的手写草稿仍可核对。
          data.sameSession = true;
        }
      }
      if (next.status !== 'hidden') suspended = null;
      previous = next;
      if (canAct) {
        data.canFill = next.status === 'ready' || !!next.thread?.payload;
        data.profile = applyProfile(next);
      }
      notify({type:'snapshot', version:++version, data});
    }
    function dispatch(cmd) {
      if (cmd.type === 'refreshOrders') return refreshOrders(cmd.version);
      if (cmd.type === 'orderLogContext') return orderLogContext(cmd);
      if (cmd.type === 'feedbackHistory') {
        try { return feedbackHistory(cmd.version); }
        catch { return {error:'无法读取当前会话记录，请重试。'}; }
      }
      if (cmd.type === 'mmoContext') return mmoContext(cmd);
      if (!closed && bubbles && ['bubbleService','bubbleCheck','bubbleResult'].includes(cmd.type))
        return bubbles.dispatch(cmd);
      if (forms && cmd.type === 'autoProfile' && cmd.enabled === false && cmd.version === version) {
        auto = null;
        return {ok:true,enabled:false};
      }
      scan();
      if (previous?.conflict) return {error:conflictError};
      if (cmd.type === 'confirmOrderEmail' && liveOrders && cmd.version === version &&
          previous?.canQuery && !previous.checking && previous.lookup?.candidate && !previous.lookup.conflict &&
          stillCurrent(previous)) {
        // 只从本次重新读取的资料取邮箱，面板没有传入任意地址的能力。
        const view = liveView(previous,true);
        notify({type:'orderUpdate',version,view});
        return {ok:true};
      }
      if (!closed && cmd.type === 'check' && cmd.version === version && previous?.status !== 'hidden') return {ok:true};
      if (forms && cmd.version === version && stillCurrent(previous)) {
        if (cmd.type === 'fillReply') return forms.fillReply(previous,cmd.text);
        if (cmd.type === 'autoProfile' && cmd.enabled === true) {
          const form = forms.profile(previous);
          if (!form) return {error:forms.openProfile};
          auto = {id:previous.id,ids:new Set(),nodes:new WeakMap(),pending:false};
          return {ok:true,...applyProfile(previous)};
        }
      }
      return {error:'工作台已变化或不支持此操作。'};
    }
    function scheduleScan() {
      if (!timer) timer = setTimeout(() => { timer = null; scan(); }, 80);
    }
    function profileChanged(event) {
      if (event.target?.closest?.('[data-fs-profile-session],'+profileFormSelector)) {
        if (liveOrders) {
          const field=event.target;
          const label=field.closest('.ant-form-item')?.querySelector('.ant-form-item-label label, label');
          const caption=label?.textContent?.trim() || '';
          if (emailCaption.test(caption) || nameCaption.test(caption)) {
            cancelReview();
            if (event.type==='input' || event.type==='change') {
              editedFields.add(field);
              const card=one(document,'.m-kefu-chat .m-chat-session .m-session-card.z-crt');
              if (card && cardId(card)) editedSessions.add(cardId(card));
            }
          }
        }
        scheduleScan();
      }
    }
    const observer = new MutationObserver(changes=>{
      if (history && changes?.some(change=>previous?.list?.contains(change.target))) historyDirty=true;
      if (review && changes?.some(({target,attributeName})=>
        (target===review.card && attributeName==='data-id') ||
        (attributeName!=='class' && ['title','nameField','field'].some(k=>review.proof[k].contains(target)))))
        cancelReview();
      scheduleScan();
    });
    observer.observe(document.documentElement || document.body, {subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['class','style','hidden','aria-hidden','inert','data-id','data-message-id',
        'value','aria-busy','data-visitor-email','data-email','data-visitor-language','data-visitor-id','data-user-id','data-session-id','data-fs-profile-session']});
    function close() {
      closed = true;
      cancelReview();
      unsubscribeOrders?.();
      unsubscribeRules?.();
      previous = suspended = latest = auto = null;
      messageOwners.clear();
      threads.clear();
      observer.disconnect();
      bubbles?.clear();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',scan);
      document.removeEventListener('change',profileChanged,true);
      document.removeEventListener('input',profileChanged,true);
      document.removeEventListener('focusin',profileChanged,true);
      document.removeEventListener('focusout',profileChanged,true);
      window.removeEventListener('focus',scan);
      window.removeEventListener('pagehide',leave);
      window.removeEventListener('hashchange',scan);
      window.removeEventListener('popstate',scan);
      window.navigation?.removeEventListener('currententrychange',scan);
    }
    function leave() {
      if (closed) return;
      close();
      notify({type:'snapshot',version:++version,data:null});
    }
    window.addEventListener('pagehide',leave);
    window.addEventListener('hashchange',scan);
    window.addEventListener('popstate',scan);
    window.navigation?.addEventListener('currententrychange',scan);
    document.addEventListener('visibilitychange',scan);
    document.addEventListener('change',profileChanged,true);
    document.addEventListener('input',profileChanged,true);
    document.addEventListener('focusin',profileChanged,true);
    document.addEventListener('focusout',profileChanged,true);
    window.addEventListener('focus',scan);
    if (rules && !rules.loaded) rules.ready.then(()=>scan());
    else scan();
    return {dispatch,close};
  }
  globalThis.FSLive = {connect};
})();

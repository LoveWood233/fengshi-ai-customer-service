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
  const forbidden = '.z-withdraw,.z-private,.z-disabled,.z-trashed,.msg-disabled,.msg-quote,' +
    '.msg-sys,.msg-tip,.msg-visitorInput,.m-chat-helper,.m-chat-session,[contenteditable]';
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
  // 只确认最新来信之后有无客服回复。扫描时不提取客服正文或过往记录。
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
  function transcript(context, reference=false) {
    const {card, list} = context;
    const session = sessionInfo(card);
    if (session.conflict) return {error:conflictError};
    if (reference && (!session.id || session.id !== context.id))
      return {error:'无法核对会话 ID，已暂停读取业务参考。'};
    const rows = list.querySelectorAll(messageRows);
    const messages = [], seen = new Set();
    const limit = reference ? 8 : 50;
    let latestIncoming;
    for (let i=rows.length-1; i>=0 && messages.length<limit; i--) {
      const row = rows[i], left = row.matches('.msg-left'), right = row.matches('.msg-right');
      if (left === right || !eligible(row,left)) continue;
      const node = bodyNode(row);
      const text = node?.innerText.trim();
      if (!text || text.length > 4000) continue;
      const host = row.closest('.m-ct-message');
      const id = messageId(row);
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      if (reference && left && !latestIncoming) {
        if (node !== context.node || text !== context.text || id !== context.messageId)
          return {error:'最新来信已变化，请重新核对会话。'};
        latestIncoming = node;
      }
      const time = host && one(host,'.msg-footer .time')?.innerText.trim();
      messages.push({from:left?'visitor':'staff', text,
        time:time?.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/)?.[0] || ''});
    }
    messages.reverse();
    if (!reference) return {ok:true,session,messages};
    if (!latestIncoming) return {error:'最近消息中无法核对当前来信。'};
    return {ok:true,messages,answered:!!context.reply};
  }
  function inspect(checkHistory) {
    const root = one(document, '.m-kefu-chat');
    if (!root) return {status:'unknown'};
    if (Array.from(root.querySelectorAll('.m-chat-mask,.m-kefu-chat-loading')).some(visible))
      return {status:'waiting'};
    if (Array.from(root.querySelectorAll('.m-chat-empty')).some(visible)) return {status:'empty'};
    const card = one(root, '.m-chat-session .m-session-card.z-crt');
    const list = one(root, '.m-chat-pannel .m-chat-pannel-list');
    if (!card || !list || list.closest('.m-chat-helper,.m-chat-session')) return {status:'unknown'};
    const context = {root,card, list, id:cardId(card), status:'waiting'};
    if (sessionInfo(card).conflict) return {...context, conflict:true};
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
    const employee = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.servehub\.aiconn\.com\/chat\/?$/.test(config.url);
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
      if (!context.root || !context.id || context.conflict) return null;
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
          context.conflict || !context.root || !context.card.isConnected || !context.list.isConnected) return false;
      const now = inspect(checkHistory);
      return ['root','card','list','id','node','status','messageId','text','reply','replyId','conflict']
        .every(k=>now[k] === context[k]);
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
    function scan() {
      if (closed) return;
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
      const same = previous && ['root','card','id','node','list','status','text','messageId','reply','replyId','conflict']
        .every(k=>previous[k] === next[k]);
      const canAct = forms && next.root && next.id && !next.conflict;
      // 开关仅属于本标签的当前会话。隐藏、短暂加载或切换资料页签只暂停，不撤销选择。
      if (auto && (next.status === 'empty' || next.conflict || (next.card && auto.id !== next.id)))
        auto = null;
      if (same && !(auto?.pending && canAct && profileForm(previous))) return;
      const data = {status:next.status, text:next.text || ''};
      if (next.reply) data.answered = true;
      // 隐藏时撤销旧版本，仅在连接内以弱引用和编号核验，编号不传给界面。
      if (next.status === 'hidden' && previous?.status === 'ready' && previous.id) {
        suspended = {id:previous.id,messageId:previous.messageId,replyId:previous.replyId,answered:!!previous.reply,
          nodes:new WeakSet([previous.node,previous.reply].filter(Boolean))};
      } else if (next.status === 'ready' && next.id) {
        if (suspended?.id === next.id) {
          if (suspended.nodes.has(next.node) && (!next.reply || suspended.nodes.has(next.reply)) &&
              owner?.id === next.id && owner.text === next.text && suspended.messageId === next.messageId &&
              suspended.answered === !!next.reply && suspended.replyId === next.replyId) data.resumed = true;
          else data.sameSession = true;
        } else if (previous?.status === 'ready' && previous.id === next.id) {
          if (previous.messageId !== next.messageId || previous.text !== next.text ||
              (!next.messageId && previous.node !== next.node)) data.updated = true;
          else if (previous.reply === next.reply && previous.replyId === next.replyId) data.resumed = true;
        }
      }
      if (next.status !== 'hidden') suspended = null;
      previous = next;
      if (canAct) {
        data.canFill = next.status === 'ready';
        data.profile = applyProfile(next);
      }
      notify({type:'snapshot', version:++version, data});
    }
    function dispatch(cmd) {
      if (!closed && bubbles && ['bubbleService','bubbleCheck','bubbleResult'].includes(cmd.type))
        return bubbles.dispatch(cmd);
      if (forms && cmd.type === 'autoProfile' && cmd.enabled === false && cmd.version === version) {
        auto = null;
        return {ok:true,enabled:false};
      }
      scan();
      if (previous?.conflict) return {error:conflictError};
      if (!closed && cmd.type === 'check' && cmd.version === version && previous?.status !== 'hidden') return {ok:true};
      if (!closed && (cmd.type === 'transcript' || cmd.type === 'reference') &&
          cmd.version === version && previous?.status === 'ready') return transcript(previous,cmd.type === 'reference');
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
    const observer = new MutationObserver(() => {
      if (!timer) timer = setTimeout(() => { timer = null; scan(); }, 80);
    });
    observer.observe(document.documentElement || document.body, {subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['class','style','hidden','aria-hidden','inert','data-id','data-message-id']});
    function close() {
      closed = true;
      previous = suspended = latest = auto = null;
      messageOwners.clear();
      observer.disconnect();
      bubbles?.clear();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',scan);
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
    window.addEventListener('focus',scan);
    scan();
    return {dispatch,close};
  }
  globalThis.FSLive = {connect};
})();

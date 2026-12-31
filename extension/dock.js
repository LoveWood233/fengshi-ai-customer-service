// 页内面板挂在顶层文档，不随七鱼切换会话重建。
(() => {
  'use strict';
  if (globalThis.FSDock) return;
  let current, waiting, paused = false;
  const workspace = () => FSCore.workspace(location.href,{workspaces:[]});
  // 停止仅作用于本次文档。路由更新、标题变化或迟到的启动不能重新展开。
  const skipAuto = () => !!(current || waiting || paused);
  function ready() {
    const chat = document.querySelector('.m-kefu-chat');
    return chat && chat.getClientRects().length && getComputedStyle(chat).visibility === 'visible';
  }
  function waitForChat(tabId,options) {
    const observer = new MutationObserver(check);
    function cancel() {
      observer.disconnect();
      window.removeEventListener('pagehide',cancel);
      window.removeEventListener('popstate',check);
      window.removeEventListener('hashchange',check);
      window.navigation?.removeEventListener('currententrychange',check);
      waiting = null;
    }
    function check() {
      if (waiting !== cancel) return;
      const page = workspace();
      if (!chrome.runtime?.id || !page || page.offline) return cancel();
      if (!ready()) return;
      cancel();
      attach(tabId,page.page,options);
    }
    waiting = cancel;
    observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,
      attributeFilter:['class','style','hidden']});
    window.addEventListener('pagehide',cancel);
    window.addEventListener('popstate',check);
    window.addEventListener('hashchange',check);
    window.navigation?.addEventListener('currententrychange',check);
  }
  function attach(tabId, expected, options={}) {
    const config = workspace();
    if (window !== top || !config?.readOnly || config.page !== expected ||
        (config.offline && document.body?.dataset.qiyuOffline !== '1')) return false;
    if (options.automatic) {
      if (config.offline) return false;
      if (skipAuto()) return true;
      if (!ready()) {
        waitForChat(tabId,options);
        return true;
      }
    } else {
      waiting?.();
      paused = false;
    }
    if (current) {
      current.expand();
      return true;
    }
    const host = document.createElement('aside');
    host.setAttribute('aria-label','丰实七鱼客服助手');
    const shadow = host.attachShadow({mode:'closed'});
    const css = document.createElement('style');
    css.textContent = `
      :host {all:initial;position:fixed!important;right:4px!important;bottom:4px!important;
        display:block!important;z-index:990!important;pointer-events:none!important;color-scheme:light!important}
      .frame {position:absolute;inset:0;border:1px solid #dbe1ef;background:white;
        border-radius:10px;overflow:hidden;box-shadow:0 2px 8px #1d295715;pointer-events:auto}
      .frame.float {box-shadow:0 10px 36px #1c2d5740}
      [hidden] {display:none!important}
      iframe {width:100%;height:100%;border:0;display:block;background:white}
      button,p {font:14px/1.6 'Microsoft YaHei UI',sans-serif}
      button {cursor:pointer;border:0;background:#4852ca;color:white;border-radius:7px;padding:7px 12px}
      button:focus-visible {outline:3px solid #8292f7}
      .toggle {position:absolute;top:72px;right:calc(100% - 1px);pointer-events:auto;background:white;
        border:1px solid #dbe1ef;color:#4852ca;border-radius:8px 0 0 8px;padding:5px 0;width:23px;
        font:21px/1.3 system-ui;box-shadow:-2px 2px 5px #28377712}
      .toggle:hover {background:#eff2ff}
      .toggle.folded {right:-4px;display:flex;align-items:center;flex-direction:column;color:white;
        background:#4852ca;border:0;gap:6px;width:36px;padding:10px 4px;box-shadow:0 4px 14px #24378230}
      .toggle span {writing-mode:vertical-rl;font:600 14px 'Microsoft YaHei UI',sans-serif;letter-spacing:2px}
      .notice {position:absolute;inset:0;padding:24px;color:#394360;background:#f7f9fd}
    `;
    const box = document.createElement('div'), toggle = document.createElement('button');
    const notice = document.createElement('div'), hint = document.createElement('p');
    const retry = document.createElement('button'), dismiss = document.createElement('button');
    box.className = 'frame';
    toggle.className = 'toggle';
    toggle.type = retry.type = dismiss.type = 'button';
    notice.className = 'notice';
    notice.setAttribute('role','status');
    retry.textContent = '重新连接';
    dismiss.textContent = '关闭';
    dismiss.style.marginLeft = '10px';
    notice.append(hint,retry,dismiss);
    box.append(notice);
    shadow.append(css,box,toggle);
    const layout = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets,layout];
    let frame, nonce, link, desk, timer, scheduled, stopped = false, folded = false, failed = false;
    let lastRule = '';
    const valid = () => {
      const now = workspace();
      return !!chrome.runtime?.id && now?.readOnly && (config.offline ?
        now.page === config.page && document.body?.dataset.qiyuOffline === '1' :
        FSCore.tenantOrigin(now.page) === FSCore.tenantOrigin(config.page));
    };
    function position() {
      if (stopped) return;
      if (!valid()) return close();
      const area = document.querySelector('.m-kefu-chat');
      const rect = area?.getBoundingClientRect();
      if (!host.isConnected) {
        document.documentElement.append(host);
        if (frame) load();
      }
      const width = Math.min(innerWidth-12,Math.max(354,Math.min(456,Math.round(innerWidth*.225))));
      const wide = innerWidth - width - 8 >= (config.offline ? 1110 : 1260);
      const top = rect?.height > 100 ? Math.max(4,rect.top) : 64;
      host.style.setProperty('top',Math.min(top, Math.max(4,innerHeight-250))+'px','important');
      host.style.setProperty('width',(folded ? 0 : width)+'px','important');
      box.classList.toggle('float',!wide);
      // 只改变工作台可用宽度，不移动原有节点，不覆盖七鱼的内联样式。
      const selector = config.offline ? 'body.offline #workbench > .m-kefu-chat' : '.m-basic-kefu .m-kefu-chat';
      const rule = wide && !folded ? selector+'{width:calc(100% - '+(width+(config.offline?16:8))+'px)!important}' : '';
      if (rule !== lastRule) { layout.replaceSync(rule); lastRule = rule; }
    }
    function schedule() {
      if (scheduled || stopped) return;
      scheduled = requestAnimationFrame(()=>{ scheduled = null; position(); });
    }
    function fold(value) {
      folded = value;
      box.hidden = folded;
      toggle.classList.toggle('folded',folded);
      toggle.textContent = folded ? '‹' : '›';
      if (folded) {
        try { link?.postMessage({type:'dockFolded'}); } catch { fail(); }
        const label = document.createElement('span');
        label.textContent = '丰实七鱼客服助手';
        toggle.append(label);
      }
      toggle.title = folded ? '展开丰实七鱼客服助手' : '收起丰实七鱼客服助手';
      toggle.setAttribute('aria-label',toggle.title);
      toggle.setAttribute('aria-expanded',String(!folded));
      position();
    }
    function release() {
      clearTimeout(timer);
      document.removeEventListener('pointermove',leavePanel,true);
      const old = link;
      link = nonce = null;
      desk?.close();
      desk = null;
      // 重载后旧扩展端口可能已失效，仍需移除旧面板并恢复工作台宽度。
      try { old?.disconnect(); } catch { /* 端口已不可用 */ }
      frame?.remove();
      frame = null;
    }
    function stop() {
      paused = true;
      close();
    }
    function close() {
      if (stopped) return;
      stopped = true;
      current = null;
      observer.disconnect();
      cancelAnimationFrame(scheduled);
      window.removeEventListener('resize',schedule);
      window.removeEventListener('pagehide',close);
      window.removeEventListener('popstate',position);
      window.removeEventListener('hashchange',position);
      window.navigation?.removeEventListener('currententrychange',position);
      document.removeEventListener('visibilitychange',position);
      if (chrome.runtime?.id) chrome.runtime.onConnect.removeListener(accept);
      release();
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s=>s!==layout);
      host.remove();
    }
    function fail() {
      if (stopped) return;
      if (!valid()) return close();
      release();
      failed = true;
      hint.textContent = '页内助手连接中断。请重新连接，或重载扩展并刷新工作台后再试。';
      notice.hidden = false;
      retry.hidden = false;
    }
    function load() {
      release();
      if (!valid()) return close();
      failed = false;
      notice.hidden = false;
      retry.hidden = true;
      hint.textContent = '正在连接当前工作台…';
      nonce = crypto.randomUUID();
      frame = document.createElement('iframe');
      frame.title = '丰实七鱼客服助手 · 工作台';
      frame.referrerPolicy = 'no-referrer';
      frame.allow = 'clipboard-write';
      frame.src = chrome.runtime.getURL('embedded.html')+'#'+tabId+'/'+nonce;
      timer = setTimeout(fail,10000);
      box.prepend(frame);
    }
    // 跨进程 iframe 可能漏发 mouseleave。浮层打开后，只监听鼠标首次移回工作台，
    // 不读取坐标、目标元素或页面内容。
    function leavePanel() {
      document.removeEventListener('pointermove',leavePanel,true);
      try { link?.postMessage({type:'dockLeave'}); } catch { fail(); }
    }
    function accept(port) {
      const sender = port.sender;
      if (stopped || link || !nonce || port.name !== 'dock:'+nonce ||
          sender?.id !== chrome.runtime.id || sender.url?.split('#')[0] !== chrome.runtime.getURL('embedded.html') ||
          (sender.tab && sender.tab.id !== tabId) || !valid()) return;
      link = port;
      port.onDisconnect.addListener(()=>{
        void chrome.runtime.lastError;
        if (link === port) fail();
      });
      function send(msg) {
        if (link !== port) return;
        if (!valid() || (msg.type === 'snapshot' && !msg.data)) return close();
        try { port.postMessage(msg); } catch { fail(); }
      }
      port.onMessage.addListener(cmd=>{
        if (link !== port) return;
        if (!valid()) return close();
        if (cmd.type === 'stop') return stop();
        if (cmd.type === 'watchLeave' && desk) {
          document.addEventListener('pointermove',leavePanel,{once:true,capture:true});
          return;
        }
        if (cmd.type === 'start' && !desk) {
          clearTimeout(timer);
          notice.hidden = true;
          desk = FSLive.connect({...config,embedded:true,authorized:options.authorized===true},send);
        } else if (desk && Number.isSafeInteger(cmd.seq) &&
            ['check','mmoContext','orderLogContext','refreshOrders','feedbackHistory','fillReply','autoProfile','confirmOrderEmail','bubbleService','bubbleCheck','bubbleResult'].includes(cmd.type)) {
          let result;
          if ((cmd.type==='orderLogContext' || cmd.type==='refreshOrders') && folded)
            return send({reply:cmd.seq,result:{error:'请展开助手后核对订单。'}});
          if (cmd.type==='feedbackHistory' && (folded || options.authorized!==true || config.offline))
            return send({reply:cmd.seq,result:{error:'请在已授权的当前工作台打开反馈。'}});
          try { result = desk.dispatch(cmd); } catch { result = {error:'请重新核对当前会话。'}; }
          send({reply:cmd.seq,result});
        }
      });
      frame.onmouseleave = leavePanel;
      send({type:'ready',offline:!!config.offline,authorized:options.authorized===true});
    }
    const observer = new MutationObserver(schedule);
    observer.observe(document.documentElement,{childList:true});
    window.addEventListener('resize',schedule);
    window.addEventListener('pagehide',close);
    window.addEventListener('hashchange',position);
    window.addEventListener('popstate',position);
    window.navigation?.addEventListener('currententrychange',position);
    document.addEventListener('visibilitychange',position);
    chrome.runtime.onConnect.addListener(accept);
    toggle.onclick = ()=>fold(!folded);
    dismiss.onclick = stop;
    retry.onclick = load;
    current = {expand() {fold(false); if (failed) load();}};
    fold(false);
    load();
    return true;
  }
  globalThis.FSDock = {attach,skipAuto};
})();

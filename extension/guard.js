// 顶层隔离环境。仅校验工具条窗口身份与可见性，不访问跨域 iframe 内容。
(() => {
  'use strict';
  if (window !== window.top || globalThis.fsGuardInstalled) return;
  globalThis.fsGuardInstalled = true;
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'guard' || port.sender?.id !== chrome.runtime.id ||
        port.sender?.url !== chrome.runtime.getURL('panel.html')) return;
    let closed = false, observer, timer, frame, source, config, pending;
    function close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      observer?.disconnect();
      window.removeEventListener('message', identify);
      window.removeEventListener('pagehide', close);
      frame?.removeEventListener('load', close);
      port.disconnect();
    }
    function visible(el) {
      if (el.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
      const box = el.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0 || box.right <= 0 || box.bottom <= 0 ||
          box.left >= innerWidth || box.top >= innerHeight) return false;
      for (let node = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.visibility !== 'visible' || style.display === 'none' ||
            style.opacity === '0' || style.contentVisibility === 'hidden') return false;
      }
      return true;
    }
    function valid() {
      if (!frame?.isConnected || frame.contentWindow !== source ||
          location.origin + location.pathname !== config.page || !visible(frame)) return false;
      // 同一路径出现多个可见工具条时不猜测活动会话。
      for (const other of document.querySelectorAll('iframe[src]')) {
        if (other === frame) continue;
        try {
          const url = new URL(other.src);
          if (url.origin + url.pathname === config.frame && visible(other)) return false;
        } catch { /* 无效的 src 不匹配配置 */ }
      }
      return true;
    }
    function check(seq) {
      if (!valid()) return close();
      if (seq) port.postMessage({reply:seq, ok:true});
    }
    function identify(event) {
      if (closed || frame || !event.isTrusted || event.origin !== new URL(config.frame).origin ||
          event.data !== config.nonce) return;
      window.removeEventListener('message', identify);
      source = event.source;
      frame = Array.from(document.querySelectorAll('iframe')).find(el => el.contentWindow === source);
      if (!valid()) return close();
      frame.addEventListener('load', close);
      observer = new MutationObserver(records => {
        if (records.some(r => r.target === frame && ['src','srcdoc'].includes(r.attributeName))) close();
        else check();
      });
      observer.observe(document.documentElement, {subtree:true,childList:true,attributes:true});
      // CSS 动画、滚动及媒体查询未必触发 DOM 变更。
      timer = setInterval(() => check(), 350);
      check(pending);
    }
    port.onDisconnect.addListener(close);
    window.addEventListener('pagehide', close);
    port.onMessage.addListener(msg => {
      if (closed) return;
      if (msg.type === 'bind' && !config) {
        config = msg;
        window.addEventListener('message', identify);
        port.postMessage({reply:msg.seq,ok:true});
      } else if (msg.type === 'check' && config) {
        if (frame) check(msg.seq);
        else pending = msg.seq; // 子页 postMessage 可能在 executeScript 完成后才到达。
      }
    });
  });
})();

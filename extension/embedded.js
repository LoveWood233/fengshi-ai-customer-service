// 页面只得到隔离的扩展 iframe。会话数据通过本标签内的扩展端口传输，不使用 window.postMessage。
(() => {
  'use strict';
  const match = /^#(\d+)\/([a-f0-9-]{36})$/.exec(location.hash);
  if (!match || window === top || parent !== top) return;
  const root = document.querySelector('#fs-panel');
  const port = chrome.tabs.connect(Number(match[1]),{frameId:0,name:'dock:'+match[2]});
  const pending = new Map();
  let notify, unmount, seq = 0, closed = false;
  function release() {
    if (closed) return;
    closed = true;
    for (const done of pending.values()) done({error:'连接已关闭。'});
    pending.clear();
    unmount?.();
    root.replaceChildren();
  }
  function dispatch(cmd) {
    if (closed) return Promise.reject(Error('连接已关闭。'));
    return new Promise((resolve,reject)=>{
      const id = ++seq;
      const timer = setTimeout(()=>{
        pending.delete(id);
        reject(Error('工作台操作超时。'));
      },4000);
      pending.set(id,result=>{ clearTimeout(timer); resolve(result); });
      port.postMessage({...cmd,seq:id});
    });
  }
  port.onMessage.addListener(msg=>{
    if (closed) return;
    if (msg.type === 'ready' && !notify) {
      unmount = FSReadonly.mount(root,{readOnly:true,bubbles:true,offline:msg.offline===true,authorized:msg.authorized===true},onSnapshot=>{
        notify = onSnapshot;
        return {dispatch,close:release,watchLeave:()=>port.postMessage({type:'watchLeave'})};
      },()=>port.postMessage({type:'stop'}));
      port.postMessage({type:'start'});
    } else if (msg.type === 'dockLeave') {
      document.dispatchEvent(new Event('fs-dock-leave'));
    } else if (['snapshot','orderUpdate','bubbleTranslate','bubbleCancel','dockFolded'].includes(msg.type)) {
      notify?.(msg);
    } else if (msg.reply) {
      pending.get(msg.reply)?.(msg.result);
      pending.delete(msg.reply);
    }
  });
  port.onDisconnect.addListener(()=>{ void chrome.runtime.lastError; release(); });
  window.addEventListener('pagehide',release,{once:true});
})();

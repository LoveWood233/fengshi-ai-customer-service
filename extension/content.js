(() => {
  'use strict';
  // 多次启用同一页签时不叠加监听器。只接受本扩展自身侧栏的定向连接。
  if (globalThis.fsExtensionInstalled) return;
  globalThis.fsExtensionInstalled = true;
  let active;
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'desk' || port.sender?.id !== chrome.runtime.id ||
        port.sender?.url !== chrome.runtime.getURL('panel.html')) return;
    active?.close();
    let desk;
    const connection = {close() {
      release();
      port.disconnect();
    }};
    function release() {
      desk?.close();
      desk = null;
      if (active === connection) active = null;
    }
    active = connection;
    port.onDisconnect.addListener(release);
    port.onMessage.addListener(cmd => {
      if (active !== connection) return;
      const url = location.protocol === 'file:' ? location.href : location.origin + location.pathname;
      if (cmd.type === 'start' && !desk && cmd.config.url === url) {
        if (!cmd.config.readOnly || !FSCore.workspace(url)) return;
        desk = FSLive.connect(cmd.config, msg => port.postMessage(msg));
      } else if (desk && cmd.seq) {
        try { port.postMessage({reply:cmd.seq,result:desk.dispatch(cmd)}); }
        catch { port.postMessage({reply:cmd.seq,result:{error:'操作失败，请检查工作台界面。'}}); }
      }
    });
  });
})();

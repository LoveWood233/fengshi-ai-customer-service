// 用户点击后只绑定点击时的顶层文档，不根据后续的活动标签重新选择页面。
(() => {
  'use strict';
  async function attach(tabId, config) {
    if (!config?.readOnly || !Number.isInteger(tabId)) throw Error('不支持此工作台。');
    const result = await chrome.scripting.executeScript({
      target:{tabId,frameIds:[0]},
      func:(url,offline)=>{
        if (window !== window.top || location.hash || location.username || location.password) return false;
        if (offline) return location.href === url && document.body?.dataset.qiyuOffline === '1' &&
          !!document.querySelector('.m-kefu-chat');
        return location.origin + location.pathname === url;
      },
      args:[config.page,!!config.offline]
    });
    const match = result[0];
    if (result.length !== 1 || !match?.result || match.frameId !== 0 || !match.documentId)
      throw Error('请在已加载的工作台顶层页面启用助手。');
    const target = {tabId,documentIds:[match.documentId]};
    await chrome.scripting.executeScript({target, files:['core.js','contact.js','forms.js','device.js','bubbles.js','live.js','dock.js']});
    const [mounted] = await chrome.scripting.executeScript({
      target,func:(id,expected)=>globalThis.FSDock.attach(id,expected),args:[tabId,config.page]
    });
    if (!mounted?.result) throw Error('当前工作台已变化，请重新启用。');
  }
  globalThis.FSLauncher = {attach};
})();

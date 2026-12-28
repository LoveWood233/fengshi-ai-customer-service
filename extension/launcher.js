// 启动前核对顶层网址，后续脚本和面板绑定到同一个文档。
(() => {
  'use strict';
  async function attach(tabId, config, automatic=false) {
    if (!config?.readOnly || !Number.isInteger(tabId)) throw Error('不支持此工作台。');
    const result = await chrome.scripting.executeScript({
      target:{tabId,frameIds:[0]},
      func:(url,offline,auto)=>{
        if (window !== window.top || location.hash || location.username || location.password) return false;
        if (offline) return location.href === url && document.body?.dataset.qiyuOffline === '1' &&
          !!document.querySelector('.m-kefu-chat');
        if (location.origin + location.pathname !== url) return false;
        if (auto && globalThis.FSDock?.skipAuto()) return 'skip';
        return true;
      },
      args:[config.page,!!config.offline,automatic]
    });
    const match = result[0];
    if (result.length !== 1 || !match?.result || match.frameId !== 0 || !match.documentId)
      throw Error('请在已加载的工作台顶层页面启用助手。');
    if (match.result === 'skip') return;
    const target = {tabId,documentIds:[match.documentId]};
    const field = globalThis.FSDataCenter?.allowed?.(config.page,!!config.offline) === true;
    const orders = config.offline ? ['order-samples.js','order-data.js'] : field ? ['order-data.js'] : [];
    if (field) orders.push('conversation.js');
    await chrome.scripting.executeScript({target, files:['core.js','order-rules.js','contact.js','forms.js','bubbles.js',...orders,'live.js','dock.js']});
    const [mounted] = await chrome.scripting.executeScript({
      target,func:(id,expected,options)=>globalThis.FSDock.attach(id,expected,options),
      args:[tabId,config.page,{automatic,authorized:field}]
    });
    if (!mounted?.result) throw Error('当前工作台已变化，请重新启用。');
  }
  globalThis.FSLauncher = {attach};
})();

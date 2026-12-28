// 仅供 8767 / 8768 旧网页演示。发行扩展不加载此脚本。
(() => {
  'use strict';
  const norm = text => text.replace(/[，。？！,.!?、\s]/g,'');
  function workspace(url,settings) {
    const u = new URL(url);
    if (u.hostname !== '127.0.0.1') return null;
    const w=settings.workspaces.find(item=>item.demo && item.page===u.origin+u.pathname);
    return w ? {...w,selectors:settings.selectors,url:w.frame || w.page} : null;
  }
  function sample(id) {
    return /^84\d{4}[123]$/.test(id) ? globalThis.FS_SAMPLES[Number(id.at(-1))-1]
      : globalThis.FS_SAMPLES.find(row=>row.id===id);
  }
  function demo(action, data) {
    const item = sample(data.sessionId);
    if (!item) throw Error('没有这个演示会话。');
    if (action === 'context') {
      const topic = {en:'台灯款式咨询',ja:'背包容量咨询',vi:'书架安装指南'}[item.lang];
      return {session:{id:data.sessionId,userId:String(65001+globalThis.FS_SAMPLES.indexOf(item))},
        records:[{sessionType:0,categoryPath:topic},{sessionType:6,workSheetTitle:'商品说明书补发'}]};
    }
    const rows = [...item.messages, item.next, item.draft, ...item.replies];
    if (action === 'translate') {
      const row = rows.find(row => norm(row.zh) === norm(data.draft));
      if (!row || item.lang !== data.language) throw Error('本地演示只提供当前客户的示例句译文，请试用示例草稿。');
      return {text:row.text};
    }
    const translations = data.messages.map(m => rows.find(row => row.text === m.text)?.zh || '');
    return {language:item.lang, replies:item.replies, translations};
  }
  function gateway(config) {
    if (!config.demo) throw Error('此页面只展示静态样例。');
    return async (action,data)=>demo(action,data);
  }
  globalThis.FSCore = {workspace,sample,gateway};
})();

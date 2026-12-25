(() => {
  'use strict';
  const path = url => { const u = new URL(url); return u.origin + u.pathname; };
  const norm = text => text.replace(/[，。？！,.!?、\s]/g, '');
  function tenantOrigin(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:' || u.port || u.username || u.password ||
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.servehub\.aiconn\.com$/.test(u.hostname)) return null;
    return u.origin;
  }
  function workspace(url, settings) {
    if (!url) return null;
    let address;
    try { address = new URL(url); } catch { return null; }
    if (address.username || address.password) return null;
    // 本地文件使用完整地址核对，避免不同浏览器对 file: 的 origin 处理有差异。
    const file = address.protocol === 'file:';
    if (file || address.href === 'http://127.0.0.1:18769/qiyu-staff-offline.html') {
      if (file && (address.host || address.pathname.startsWith('//') ||
          !address.pathname.endsWith('/qiyu-staff-offline.html') || /[?#]/.test(address.href))) return null;
      return {page:address.href, url:address.href, readOnly:true, offline:true, demo:false};
    }
    if (tenantOrigin(address.href) && /^\/chat\/?$/.test(address.pathname)) {
      if (address.hash) return null;
      return {page:path(url), url:path(url), readOnly:true, demo:false};
    }
    const target = settings.workspaces.find(w => w.page === path(url));
    if (!target) return null;
    const urls = [target.page, target.frame].filter(Boolean);
    if (target.demo ? urls.some(u => new URL(u).hostname !== '127.0.0.1') :
        urls.some(u => !u.startsWith('https://'))) return null;
    return { ...target, selectors:target.selectors || settings.selectors, url:target.frame || target.page };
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
  function gateway(config, settings, token) {
    if (config.readOnly) throw Error('只读工作台不使用企业网关。');
    if (!config.demo) {
      const url = settings.gateway;
      if (!url || new URL(url).origin !== url || !url.startsWith('https://')) throw Error('请配置企业 HTTPS 服务。');
      if (!token) throw Error('请先登录企业服务。');
    }
    return async (action, input, signal) => {
      if (!['analyze','translate','context'].includes(action)) throw Error('操作无效。');
      const {sessionId, messages, draft, language} = input;
      const data = {sessionId};
      if (action === 'analyze') {
        data.messages = messages.map(({from,text}) => ({from,text}));
        while (data.messages.reduce((n,m) => n + m.text.length, 0) > 12000) data.messages.shift();
        if (!data.messages.some(m => m.from === 'client')) throw Error('最近的消息过长，暂时无法分析。');
      }
      if (action === 'translate') Object.assign(data, {draft, language});
      if (config.demo) return demo(action, data);
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.throwIfAborted();
      signal.addEventListener('abort', cancel, {once:true});
      const timer = setTimeout(cancel, 33000);
      try {
        const response = await fetch(settings.gateway + '/api/assistant/' + action, {
          method:'POST', cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
          signal:controller.signal, headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token},
          body:JSON.stringify(data)
        });
        if (!response.ok) {
          const error = Error(({401:'登录已过期，请重新认证。',403:'无权查看当前会话。',429:'查询过于频繁，请稍后重试。',
            503:'企业服务未配置或暂不可用。'})[response.status] || '企业服务调用失败，请稍后重试。');
          error.status = response.status;
          throw error;
        }
        const out = await response.json();
        if (action === 'analyze' && out.translations?.length !== messages.length) {
          if (out.translations?.length !== data.messages.length) throw Error('译文数量异常。');
          out.translations = Array(messages.length - data.messages.length).fill('').concat(out.translations);
        }
        return out;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',cancel);
      }
    };
  }
  globalThis.FSCore = {workspace, tenantOrigin, gateway, sample};
})();

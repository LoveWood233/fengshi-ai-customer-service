'use strict';
const root = document.querySelector('#fs-panel');
const fileHelp = '请在扩展详情中允许访问文件网址，或在项目目录运行 python -B qiyu_offline.py --serve 后打开终端给出的本机地址。';
const connecting = '正在连接当前工作台…';
const grantHelp = '请在当前工作台标签页点击浏览器工具栏中的「丰实七鱼客服助手」图标，授予本页访问权限。';
let epoch = 0, mounted, selected, win, key, page, standby, changedWhileReading;
function workspace(url) {
  const config = FSCore.workspace(url,{workspaces:[]});
  return config?.readOnly && !config.frame ? config : null;
}
function stop(message = grantHelp, idle = null) {
  epoch++;
  selected = page = null;
  standby = idle;
  mounted?.();
  mounted = null;
  const hint = document.createElement('p');
  hint.className = 'notice';
  hint.textContent = message;
  root.replaceChildren(hint);
  if (message === connecting) return;
  if (win != null && chrome.tabs.query) {
    const retry = document.createElement('button');
    retry.className = 'solid idle-retry';
    retry.textContent = '连接当前页';
    const run = epoch;
    retry.onclick = async () => {
      if (run !== epoch) return;
      retry.disabled = true;
      try {
        const tabs = await chrome.tabs.query({active:true,windowId:win});
        if (run !== epoch) return;
        if (tabs.length !== 1 || tabs[0].id == null) return stop();
        await start({tabId:tabs[0].id,time:Date.now()});
      } catch {
        if (run === epoch) stop();
      }
    };
    root.append(retry);
  }
  if (chrome.runtime?.getManifest) {
    const version = document.createElement('small');
    version.className = 'muted idle-version';
    version.textContent = '丰实七鱼客服助手 ' + chrome.runtime.getManifest().version;
    root.append(version);
  }
}
// 尚未连接时只跟踪提示所属的标签页。登录页不注入，切换标签时不沿用旧提示或授权。
function showRoute(tabId,url) {
  const origin = FSCore.tenantOrigin(url);
  if (!origin) return stop('请打开七鱼员工端的「当前会话」或离线工作台，再连接当前页。',{tabId});
  const location = new URL(url);
  const hint = /^\/login\/?$/.test(location.pathname)
    ? '当前是七鱼登录页。登录后打开「当前会话」，再点击「连接当前页」。'
    : '已识别七鱼站点。请先进入「当前会话」页面（/chat/），再连接当前页。';
  stop(hint,{tabId});
}
function connect(tabId, documentId, config, notify, valid) {
  const port = chrome.tabs.connect(tabId,{documentId,name:'desk'});
  let seq = 0, closed = false;
  const pending = new Map();
  const watchdog = setTimeout(()=>{ if (valid()) stop('连接超时，请检查工作台配置。'); },5000);
  port.onMessage.addListener(msg => {
    if (!valid() || closed) return;
    if (['orderUpdate','bubbleTranslate','bubbleCancel'].includes(msg.type)) {
      notify(msg);
    } else if (msg.type === 'snapshot') {
      clearTimeout(watchdog);
      notify(msg);
    } else if (msg.reply) {
      pending.get(msg.reply)?.(msg.result);
      pending.delete(msg.reply);
    }
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (!closed && valid()) stop('工作台连接已断开，请重新点击扩展图标。');
  });
  if (valid() && !closed) port.postMessage({type:'start',config:{
    url:config.url, readOnly:true, ...(config.offline ? {offline:true} : {}), ...(config.authorized ? {authorized:true} : {})
  }});
  return {
    dispatch(cmd) {
      if (!valid() || closed) return Promise.reject(Error('请重新启用助手。'));
      return new Promise((resolve,reject)=>{
        const id = ++seq;
        const timer = setTimeout(()=>{pending.delete(id);reject(Error('工作台操作超时。'));},4000);
        pending.set(id,result=>{clearTimeout(timer); resolve(result);});
        port.postMessage({...cmd,seq:id});
      });
    },
    close() {
      closed = true;
      clearTimeout(watchdog);
      for (const done of pending.values()) done({error:'连接已关闭。'});
      pending.clear();
      port.disconnect();
    }
  };
}
async function start(request) {
  if (!request || Date.now() - request.time > 12000) return;
  stop(connecting);
  const run = epoch, valid = () => run === epoch;
  selected = request.tabId;
  const tabId = selected;
  changedWhileReading = false;
  try {
    let tab = await chrome.tabs.get(tabId);
    if (!valid()) return;
    if (changedWhileReading) {
      const initial = FSCore.tenantOrigin(tab.url);
      if (!initial) return stop();
      changedWhileReading = false;
      tab = await chrome.tabs.get(tabId);
      if (!valid()) return;
      if (changedWhileReading || FSCore.tenantOrigin(tab.url) !== initial) return stop();
    }
    if (!tab.active || tab.windowId !== win) return stop();
    if (!tab.url) return stop(grantHelp + '若打开的是本地文件，' + fileHelp,{tabId});
    const config = workspace(tab.url);
    const origin = FSCore.tenantOrigin(tab.url);
    if (request.origin && request.origin !== origin) return stop();
    // 点击时正在加载的会话页，等同一标签页的同一租户加载完成再绑定。
    if (origin && tab.status === 'loading' && (config ||
        (FSCore.tenantOrigin(tab.pendingUrl) === origin && workspace(tab.pendingUrl)))) {
      return stop('七鱼工作台正在加载。加载完成后若未连接，请点击「连接当前页」。',
        {tabId,origin,time:request.time});
    }
    if (!config) return showRoute(tabId,tab.url);
    page = config.page;
    if (page.startsWith('file:') && chrome.extension?.isAllowedFileSchemeAccess) {
      const allowed = await chrome.extension.isAllowedFileSchemeAccess();
      if (!valid()) return;
      if (!allowed) return stop(fileHelp);
    }
    // 只核对顶层工作台，并将之后的脚本及连接绑定到同一个文档。
    const results = await chrome.scripting.executeScript({
      target:{tabId,frameIds:[0]},
      func:(expected,offline) => {
        if (window !== window.top || location.hash || location.username || location.password) return false;
        if (offline) return location.href === expected && document.body?.dataset.qiyuOffline === '1' &&
          !!document.querySelector('.m-kefu-chat');
        return location.origin + location.pathname === expected;
      },
      args:[config.url,!!config.offline]
    });
    if (!valid()) return;
    const match = results[0];
    if (results.length !== 1 || !match?.result || match.frameId !== 0 || !match.documentId)
      return stop('未找到匹配的工作台。请检查页面地址、加载状态和扩展权限。');
    const {documentId} = match;
    const field = chrome.runtime?.getManifest?.().background?.service_worker === 'site-worker.js';
    const authorized = field && await chrome.runtime.sendMessage({
      type:'fsPanelAccess',tabId,offline:!!config.offline
    }) === true;
    if (!valid()) return;
    const orders = config.offline ? ['order-samples.js','order-data.js'] : authorized ? ['order-data.js'] : [];
    if (authorized) orders.push('conversation.js');
    const files = ['core.js','order-rules.js','bubbles.js',...orders,'live.js','content.js'];
    await chrome.scripting.executeScript({target:{tabId,documentIds:[documentId]},files});
    if (!valid()) return;
    mounted = FSReadonly.mount(root,{...config,bubbles:true,authorized,tabId},
      notify=>connect(tabId,documentId,{...config,authorized},notify,valid),stop);
  } catch {
    if (valid()) stop(page?.startsWith('file:') ? fileHelp : '无法访问工作台，请确认页面已加载并检查扩展的网站访问权限。');
  }
}
async function init() {
  win = (await chrome.windows.getCurrent()).id;
  key = 'open:' + win;
  stop();
  let last = 0;
  const consume = item => {
    if (!item || item.time <= last) return;
    last = item.time;
    chrome.storage.session.remove(key);
    if (item.sourceWindow != null) win = item.sourceWindow;
    start(item);
  };
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area === 'session') consume(changes[key]?.newValue);
  });
  chrome.tabs.onActivated.addListener(info => {
    if (info.windowId === win && info.tabId !== (selected ?? standby?.tabId)) stop();
  });
  chrome.tabs.onRemoved.addListener(id => { if (id === (selected ?? standby?.tabId)) stop(); });
  chrome.tabs.onUpdated.addListener((id,info,tab)=>{
    if (id === standby?.tabId) {
      if (!info.url && info.status !== 'complete') return;
      const url = info.url || tab?.url;
      if (!url) return stop();
      const config = workspace(url);
      if (standby.origin && FSCore.tenantOrigin(url) === standby.origin && config &&
          Date.now() - standby.time <= 12000) {
        if (info.status !== 'complete' && tab?.status === 'loading') return;
        return start({tabId:id,time:standby.time,origin:standby.origin});
      }
      if (!config) return showRoute(id,url);
      return stop('已识别工作台。点击「连接当前页」开始辅助。',{tabId:id});
    }
    if (id === selected && page == null && (info.url || info.status)) {
      changedWhileReading = true;
      return;
    }
    if (id === selected && (info.status === 'loading' ||
        (info.url && workspace(info.url)?.page !== page))) stop();
  });
  window.addEventListener('pagehide',()=>stop());
  consume((await chrome.storage.session.get(key))[key]);
}
init().catch(()=>stop('初始化失败，请确认浏览器支持扩展侧栏。'));

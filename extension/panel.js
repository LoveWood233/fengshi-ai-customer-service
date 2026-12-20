'use strict';
const root = document.querySelector('#fs-panel');
let epoch = 0, mounted, selected, win, key, page, guard;
function stop(message = '请在工作台标签页点击丰实助手图标。') {
  epoch++;
  selected = page = null;
  mounted?.();
  mounted = null;
  guard?.close();
  guard = null;
  const hint = document.createElement('p');
  hint.className = 'notice';
  hint.textContent = message;
  root.replaceChildren(hint);
}
function watchFrame(tabId, documentId, valid) {
  const port = chrome.tabs.connect(tabId,{documentId,name:'guard'});
  const pending = new Map();
  let seq = 0, closed = false;
  function fail() {
    if (!closed && valid()) stop('嵌入工作台已隐藏、变更或无法验证，请确认后重新启用。');
  }
  port.onDisconnect.addListener(() => { void chrome.runtime.lastError; fail(); });
  port.onMessage.addListener(msg => {
    if (!msg.ok) return fail();
    pending.get(msg.reply)?.(true);
    pending.delete(msg.reply);
  });
  return {
    check(cmd = {type:'check'}) {
      if (closed || !valid()) return Promise.resolve(false);
      return new Promise(resolve => {
        const id = ++seq;
        const timer = setTimeout(fail,2500);
        pending.set(id,ok=>{ clearTimeout(timer); resolve(ok); });
        try { port.postMessage({...cmd,seq:id}); } catch { fail(); }
      });
    },
    close() {
      closed = true;
      for (const done of pending.values()) done(false);
      pending.clear();
      port.disconnect();
    }
  };
}
function connect(tabId, documentId, config, notify, valid, watch) {
  const port = chrome.tabs.connect(tabId,{documentId,name:'desk'});
  let seq = 0, closed = false;
  const pending = new Map();
  const watchdog = setTimeout(()=>{ if (valid()) stop('连接超时，请检查工作台配置。'); },5000);
  port.onMessage.addListener(async msg => {
    if (!valid() || closed) return;
    if (watch && (!(await watch.check()) || !valid() || closed)) return;
    if (msg.type === 'snapshot') {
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
  const begin = () => {
    if (valid() && !closed) port.postMessage({type:'start',config:{url:config.url,selectors:config.selectors}});
  };
  if (watch) watch.check().then(ok => { if (ok) begin(); });
  else begin();
  return {
    async dispatch(cmd) {
      if (watch && !(await watch.check())) throw Error('工具条不可用。');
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
  stop('正在连接当前工作台…');
  const run = epoch, valid = () => run === epoch;
  selected = request.tabId;
  const tabId = selected;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!valid()) return;
    if (!tab.active || tab.windowId !== win) return stop();
    const config = FSCore.workspace(tab.url,FS_SETTINGS);
    if (!config) return stop('此网址尚未配置。请在指定的七鱼工作台或本地演示页启用。');
    page = config.page;
    // 探测只返回是否匹配，不收集其他 frame 的 URL 或正文。
    const results = await chrome.scripting.executeScript({
      target:{tabId,allFrames:!!config.frame},
      func:(expected, nested, demoPage) => {
        const url = location.origin + location.pathname;
        if (window === window.top && demoPage === url && location.origin === 'http://127.0.0.1:8767')
          document.dispatchEvent(new Event('fs-extension-activate'));
        return url === expected && (nested ? window !== window.top && window.parent === window.top : window === window.top);
      },
      args:[config.url,!!config.frame,config.demo ? config.page : null]
    });
    if (!valid()) return;
    const targets = results.filter(x=>x.result && x.documentId);
    if (targets.length !== 1) return stop('未找到唯一匹配的工作台。请检查工具条实际地址、加载状态和扩展权限。');
    const {documentId} = targets[0];
    if (config.frame) {
      const top = results.find(r => r.frameId === 0 && r.documentId);
      if (!top || top.documentId === documentId) return stop('无法验证嵌入工作台的父页面。');
      await chrome.scripting.executeScript({target:{tabId,documentIds:[top.documentId]},files:['guard.js']});
      if (!valid()) return;
      const watch = guard = watchFrame(tabId,top.documentId,valid);
      const nonce = crypto.randomUUID();
      if (!await watch.check({type:'bind',nonce,page:config.page,frame:config.frame}) || !valid()) return;
      // 仅在已核实的子文档发一次随机值，绑定顶层真实可见的 iframe，允许登录重定向。
      await chrome.scripting.executeScript({
        target:{tabId,documentIds:[documentId]},
        func:(value,origin) => window.parent.postMessage(value,origin),
        args:[nonce,new URL(config.page).origin]
      });
      if (!valid() || !await watch.check() || !valid()) return;
    }
    await chrome.scripting.executeScript({target:{tabId,documentIds:[documentId]},files:['adapter.js','content.js']});
    if (!valid()) return;
    mounted = FSPanel.mount(root,config,notify=>connect(tabId,documentId,config,notify,valid,guard),stop);
  } catch {
    if (valid()) stop('无法访问工作台，请确认页面已加载并检查扩展的网站访问权限。');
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
    start(item);
  };
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area === 'session') consume(changes[key]?.newValue);
  });
  chrome.tabs.onActivated.addListener(info => {
    if (info.windowId === win && selected != null && info.tabId !== selected) stop();
  });
  chrome.tabs.onRemoved.addListener(id => { if (id === selected) stop(); });
  chrome.tabs.onUpdated.addListener((id,info)=>{
    if (id === selected && (info.status === 'loading' ||
        (info.url && FSCore.workspace(info.url,FS_SETTINGS)?.page !== page))) stop();
  });
  window.addEventListener('pagehide',()=>stop());
  consume((await chrome.storage.session.get(key))[key]);
}
init().catch(()=>stop('初始化失败，请确认浏览器支持扩展侧栏。'));

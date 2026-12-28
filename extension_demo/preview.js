// 仅本地演示。实际扩展使用隔离环境和 chrome.tabs.connect，页面不接触授权码。
(async () => {
  const topOrigin = 'http://127.0.0.1:8767';
  const frameOrigin = 'http://127.0.0.1:8768';
  if (new URLSearchParams(location.search).has('bare')) {
    const hint = document.createElement('span');
    hint.className = 'activate-tip';
    hint.textContent = '点击浏览器工具栏中的丰实七鱼客服助手图标';
    document.querySelector('.top').append(hint);
    return;
  }
  for (const name of ['settings','adapter','samples','core','app']) {
    if (name === 'samples' && globalThis.FS_SAMPLES) continue;
    await new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.onload = resolve;
      script.onerror = reject;
      script.src = '/extension/' + name + '.js';
      document.head.append(script);
    });
  }
  if (window !== window.top) {
    if (location.origin !== frameOrigin) return;
    let active;
    window.addEventListener('message', event => {
      if (event.origin !== topOrigin || event.source !== window.parent || event.data !== 'preview' || !event.ports[0]) return;
      active?.close();
      const port = event.ports[0];
      const desk = FSAdapter.connect({selectors:FS_SETTINGS.selectors,url:location.origin + location.pathname}, msg=>port.postMessage(msg));
      active = desk;
      port.onmessage = ({data}) => {
        if (active !== desk) return port.close();
        if (data.type === 'close') { desk.close(); port.close(); return; }
        port.postMessage({reply:data.seq,result:desk.dispatch(data)});
      };
    });
    parent.postMessage('preview-ready',topOrigin);
    return;
  }
  const config = FSCore.workspace(location.href, FS_SETTINGS);
  if (!config?.demo) return;
  const host = document.createElement('aside');
  host.id = 'preview';
  const shadow = host.attachShadow({mode:'open'});
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/extension/panel.css';
  const root = document.createElement('div');
  root.id = 'fs-panel';
  shadow.append(style,root);
  document.body.append(host);
  const frame = document.querySelector('#toolbar');
  function connect(notify) {
    if (!frame) return FSAdapter.connect(config,notify);
    let seq = 0, channel;
    const callbacks = new Map();
    function attach() {
      channel?.port1.close();
      channel = new MessageChannel();
      channel.port1.onmessage = ({data}) => {
        if (data.type === 'snapshot') notify(data);
        if (data.reply) {
          callbacks.get(data.reply)?.(data.result);
          callbacks.delete(data.reply);
        }
      };
      frame.contentWindow.postMessage('preview',frameOrigin,[channel.port2]);
    }
    function ready(e) {
      if (e.origin === frameOrigin && e.source === frame.contentWindow && e.data === 'preview-ready') attach();
    }
    window.addEventListener('message', ready);
    attach();
    return {
      dispatch(cmd) {return new Promise(resolve=>{
        callbacks.set(++seq,resolve);
        channel.port1.postMessage({...cmd,seq});
      });},
      close() {
        channel.port1.postMessage({type:'close'});
        window.removeEventListener('message',ready);
        channel.port1.close();
      }
    };
  }
  const toggle = document.createElement('button');
  toggle.id = 'toggle';
  document.querySelector('.top').append(toggle);
  const other = document.createElement('a');
  other.href = frame ? '/desk.html' : '/embed.html';
  other.textContent = frame ? '体验独立版' : '体验嵌入版';
  toggle.before(other);
  let destroy;
  function hide() {
    destroy = null;
    host.hidden = true;
    document.body.removeAttribute('data-fs-preview');
    toggle.textContent = '打开助手';
  }
  function show() {
    host.hidden = false;
    document.body.setAttribute('data-fs-preview','');
    toggle.textContent = '收起助手';
    destroy = FSPanel.mount(root,config,connect,hide);
  }
  toggle.onclick = () => { if (destroy) { destroy(); hide(); } else show(); };
  document.addEventListener('fs-extension-activate',() => {
    destroy?.();
    hide();
  });
  if (innerWidth >= 961) show(); else hide();
})();

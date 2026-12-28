'use strict';
importScripts('core.js', 'order-rules.js', 'conversation.js', 'launcher.js');
// 部分 Chromium 浏览器没有原生侧栏，退回受扩展隔离的独立小窗。
async function companion(tab) {
  const popup = await chrome.windows.create({
    type:'popup',url:chrome.runtime.getURL('panel.html'),width:430,height:760
  });
  await chrome.storage.session.set({['open:'+popup.id]:{
    tabId:tab.id, sourceWindow:tab.windowId, time:Date.now()
  }});
}
// 仅响应工作台的顶层加载和路由变化。自动启动不调用浏览器原生侧栏。
chrome.tabs?.onUpdated.addListener((tabId,change,tab)=>{
  if (change.status !== 'complete' && (!change.url || tab.status === 'loading')) return;
  const config = FSCore.workspace(change.url || tab.url);
  if (!config || config.offline) return;
  // 加载期间可能发生跳转、关闭标签或撤销授权，手动入口仍可用。
  return FSLauncher.attach(tabId,config,true).catch(()=>{});
});
// sidePanel.open 必须由用户点击直接触发。会话存储仅传递一次性的页签选择。
chrome.action.onClicked.addListener(tab => {
  if (tab.id == null || tab.windowId == null) return;
  const config = FSCore.workspace(tab.url,{workspaces:[]});
  if (config?.readOnly) {
    return FSLauncher.attach(tab.id,config).then(async () => {
      await chrome.action.setBadgeText({tabId:tab.id,text:''});
      await chrome.action.setTitle({tabId:tab.id,title:'展开当前工作台中的丰实七鱼客服助手'});
    }).catch(async () => {
      await chrome.action.setBadgeText({tabId:tab.id,text:'!'});
      await chrome.action.setTitle({tabId:tab.id,title:'请在已加载的七鱼当前会话页重试。本地文件需允许访问文件网址。'});
    }).catch(()=>{}); // 标签页可能已关闭。
  }
  if (!chrome.sidePanel?.open) return companion(tab);
  const opened = chrome.sidePanel.open({windowId:tab.windowId});
  const key = 'open:' + tab.windowId;
  chrome.storage.session.set({[key]:{tabId:tab.id, time:Date.now()}});
  opened.catch(async () => {
    await chrome.storage.session.remove(key);
    await companion(tab);
  });
});

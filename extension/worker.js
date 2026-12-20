'use strict';
// sidePanel.open 必须由用户点击直接触发。会话存储仅传递一次性的页签选择。
chrome.action.onClicked.addListener(tab => {
  if (tab.id == null || tab.windowId == null) return;
  const opened = chrome.sidePanel.open({windowId:tab.windowId});
  const key = 'open:' + tab.windowId;
  chrome.storage.session.set({[key]:{tabId:tab.id, time:Date.now()}});
  opened.catch(() => chrome.storage.session.remove(key));
});

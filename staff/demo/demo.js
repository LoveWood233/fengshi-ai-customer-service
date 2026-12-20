'use strict';
const el = name => document.getElementById(name);
const iframe = el('toolbar');
function trace(action, sid, note) {
  const row = document.createElement('li');
  const summary = [action, sid ? '#' + sid : '', note].filter(Boolean).join('  ·  ');
  el('last').textContent = summary;
  row.textContent = new Date().toTimeString().slice(0,8) + '   ' + summary;
  el('log').prepend(row);
  if (el('log').children.length > 30) el('log').lastChild.remove();
}
const client = QiyuStaffPanel.mount({
  iframe, target: el('customer'), origins: [location.origin],
  // 演示每次都请求本机的虚构数据，真实环境建议保留包默认的合并窗口。
  refreshMs: 0,
  onEvent(event) {
    el('status').textContent = '工具条已连接';
    trace(event.type, event.sessionId, event.userId ? '用户 ' + event.userId : '');
  },
  onContext(data, event) {
    trace(event.type, data.session.id, '已获取 ' + data.records.length + ' 条历史记录');
  },
  onError(err, event) { trace('查询失败', event?.sessionId, err.message); }
});
// 仅模拟页使用本机 iframe 模拟宿主的创建回调和后端已授权推送。正式版从自己的后端订阅。
window.addEventListener('message', e => {
  if (e.source !== iframe.contentWindow || e.origin !== location.origin) return;
  if (e.data?.demo === 'created') client.sessionCreated(e.data.sessionId, e.data.userId);
  if (e.data?.demo === 'push') client.handlePush(e.data.eventType, e.data.payload);
});
client.login().catch(err => {
  el('status').textContent = '演示加载失败';
  trace('登录失败', null, err.message);
});
window.addEventListener('pagehide', () => client.destroy());
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

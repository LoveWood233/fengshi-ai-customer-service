/* 可选的客户侧栏。宿主同时加载 qiyu-staff.js 和 panel.css。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./qiyu-staff.js'));
  else root.QiyuStaffPanel = factory(root.QiyuStaff);
})(typeof globalThis === 'object' ? globalThis : this, function (sdk) {
  'use strict';

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = 'qsp-' + className;
    if (text != null) element.textContent = text;
    return element;
  }
  function date(ms) {
    if (!ms) return '时间未知';
    const d = new Date(ms);
    return d.getFullYear() + '.' + String(d.getMonth()+1).padStart(2, '0') + '.' +
      String(d.getDate()).padStart(2, '0');
  }
  function mount({target, onEvent, onContext, onError, ...options}) {
    if (!target?.replaceChildren) throw new TypeError('请指定侧栏容器 target');
    const container = node('div', 'panel');
    const heading = node('div', 'head');
    const refresh = node('button', 'refresh', '刷新');
    refresh.type = 'button';
    heading.append(node('h2', '', '客户档案'), refresh);
    const view = node('div', 'view');
    view.setAttribute('aria-live','polite');
    container.append(heading,view);
    target.replaceChildren(container);
    let shown = null;

    function clear(message, retry = false) {
      shown = null;
      refresh.disabled = !retry;
      view.replaceChildren(node('p', 'notice', message));
    }
    clear('选中会话后显示客户资料与服务记录。');

    function recordItem(record) {
      const online = record.sessionType === 0;
      const label = ({0:'在线会话', 1:'电话', 6:'工单'})[record.sessionType] || '记录';
      const item = node('div','record');
      const line = node('div','meta');
      line.append(node('span', 'kind-' + record.sessionType, label), node('time','', date(record.startTime)));
      item.append(line, node('div','subject',record.workSheetTitle || record.categoryPath || label));
      const sub = node('div','sub');
      sub.append(node('span','',[record.staffName, record.satisfactionName].filter(Boolean).join(' · ') || '记录 ' + record.id));
      item.append(sub);
      if (online) {
        const button = node('button','open','查看对话');
        button.type = 'button';
        const thread = node('div','thread');
        thread.hidden = true;
        button.setAttribute('aria-expanded','false');
        sub.append(button);
        item.append(thread);
        button.onclick = async () => {
          if (!thread.hidden) {
            thread.hidden = true;
            thread.replaceChildren();
            button.textContent = '查看对话';
            button.setAttribute('aria-expanded','false');
            return;
          }
          button.disabled = true;
          button.textContent = '读取中…';
          try {
            const messages = await client.messages(record.id);
            if (!messages.length) thread.append(node('p','','这条会话没有消息。'));
            for (const msg of messages) {
              const bubble = node('div','bubble');
              const who = msg.from === 1 ? '访客' : msg.from === 0 ? '客服' : '系统';
              const text = msg.status === 2 ? '消息已撤回' :
                msg.mType === 1 ? msg.msg || '空消息' : '非文本消息（类型 ' + msg.mType + '）';
              bubble.append(node('b','',who), node('p','',text));
              thread.append(bubble);
            }
          } catch (err) {
            if (!thread.isConnected || err.code === 'CANCELLED') return;
            thread.append(node('p','notice',err.message));
            onError?.(err, {type:'messages',sessionId:client.activeSessionId,active:true});
          } finally {
            button.disabled = false;
            button.textContent = '收起对话';
            button.setAttribute('aria-expanded','true');
            thread.hidden = false;
          }
        };
      }
      return item;
    }

    function render(data) {
      if (shown === data) return;
      shown = data;
      refresh.disabled = false;
      const {customer,session,records,warnings} = data;
      const profile = node('div','profile');
      profile.append(node('span','avatar', Array.from(customer.name || '访')[0]));
      const name = node('div','name');
      name.append(node('strong','',customer.name || '匿名访客'));
      const tags = node('div','tags');
      if (customer.vipLevel > 0) tags.append(node('span','vip','VIP ' + customer.vipLevel));
      for (const tag of customer.tags || []) tags.append(node('span','tag',tag));
      if (!tags.childElementCount) tags.append(node('span','tag','暂无标签'));
      name.append(tags);
      profile.append(name);
      const fields = node('dl','fields');
      const initiator = {staff:'客服发起',visitor:'访客发起'}[session.initiator];
      for (const [title, value] of [
        ['会话 ID', session.id], ['七鱼用户 ID', session.userId],
        ['企业 UID',customer.uid], ['来源',[session.fromType,initiator].filter(Boolean).join(' · ')]
      ]) {
        fields.append(node('dt','',title),node('dd','',value || '未提供'));
      }
      const history = node('div','history');
      const title = node('h3','','过往服务');
      title.append(node('span','count',records.length));
      history.append(title);
      for (const text of warnings || []) history.append(node('p','notice',text));
      if (!records.length && !warnings?.length) history.append(node('p','notice','暂无过往服务记录。'));
      for (const row of records) history.append(recordItem(row));
      view.replaceChildren(profile, fields, history);
    }

    const client = sdk.create({
      ...options,
      onEvent(event) {
        if (event.type === 'logout') clear('员工已退出，请重新登录。');
        else if (!client.activeSessionId) clear('当前没有选中的会话。');
        else if (event.active && shown?.session.id !== event.sessionId) clear('正在查询客户资料…');
        onEvent?.(event);
      },
      onContext(data, event) {
        if (event.active) render(data);
        onContext?.(data, event);
      },
      onError(error, event) {
        if (event?.active && event.type !== 'poll') clear(error.message, !!client.activeSessionId);
        onError?.(error, event);
      }
    });
    refresh.onclick = () => {
      refresh.disabled = true;
      client.refresh().catch(() => {}); // onError 显示错误
    };
    const login = client.login, destroy = client.destroy;
    client.login = () => {
      clear('等待工具条接入会话…');
      return login().catch(error => { clear(error.message); throw error; });
    };
    client.destroy = () => { destroy(); container.remove(); shown = null; };
    return client;
  }
  return Object.freeze({mount});
});

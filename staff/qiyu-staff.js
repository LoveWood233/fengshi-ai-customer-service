/* 丰实 AI 客服 · 七鱼在线工具条接入。浏览器无需构建，服务端密钥不要写进此文件。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.QiyuStaff = factory;
})(typeof globalThis === 'object' ? globalThis : this, (function () {
  'use strict';

  function failure(code, message) {
    return Object.assign(new Error(message), { code });
  }

  // 七鱼 ID 是 int64。已经舍入的 JS Number 无法恢复，不要拿它查询另一位客户。
  function id(value) {
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) {
      throw failure('INVALID_ID', 'ID 缺失或精度不足，请传十进制字符串');
    }
    const s = String(value);
    if (!/^[1-9]\d{0,18}$/.test(s) || (s.length === 19 && s > '9223372036854775807')) {
      throw failure('INVALID_ID', '无效的七鱼 ID');
    }
    return s;
  }

  function toolbarEvent(raw) {
    if (typeof raw === 'string') {
      if (raw.length > 65536) return null;
      try { raw = JSON.parse(raw); } catch { return null; }
    }
    if (!raw || typeof raw !== 'object') return null;
    const type = raw.method || raw.type;
    if (type === 'logout') return { type };
    if (type === 'sessionClear') {
      if (!Array.isArray(raw.sessionIds)) throw failure('INVALID_ID', '没有提供清除的会话 ID');
      return { type, sessionIds: raw.sessionIds.map(id) };
    }
    if (type === 'showNotification') {
      const sid = raw.params?.config?.id ?? raw.config?.id;
      return sid == null ? null : { type, sessionId: id(sid) };
    }
    if (type === 'receiveAssistSession' || type === 'receiveTransferSession') {
      return { type, sessionId: id(raw.content?.sessionId ?? raw.content?.sessionid) };
    }
    if (!['sessionStart', 'sessionSwitch', 'sessionClose'].includes(type)) return null;
    if (raw.from != null && raw.from !== 'qiyu') return null;
    const event = { type, sessionId: id(raw.sessionId) };
    if (raw.userId != null) event.userId = id(raw.userId);
    if (typeof raw.fromTitle === 'string') event.fromTitle = raw.fromTitle.slice(0, 256);
    return event;
  }

  function originOf(value) {
    const url = new URL(value, window.location.href);
    if (url.username || url.password ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' &&
          ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) {
      throw failure('BAD_ORIGIN', '请使用受信任的 HTTPS 地址或本机调试地址');
    }
    return url.origin;
  }

  function create(options) {
    const { iframe, origins, apiBase = '/api/qiyu/staff', refreshMs = 15000,
      pollIntervalMs = 0, timeoutMs = 20000, onEvent, onContext, onError } = options;
    if (!iframe || iframe.tagName !== 'IFRAME' || !iframe.contentWindow) {
      throw failure('BAD_FRAME', '请传入已挂载的七鱼工具条 iframe');
    }
    if (!Array.isArray(origins) || !origins.length || origins.some(x =>
      typeof x !== 'string' || x.includes('*') || originOf(x) !== x)) {
      throw failure('BAD_ORIGIN', 'origins 需要完整的可信来源，例如 https://example.com，不含路径和通配符');
    }
    const trusted = new Set(origins);
    const base = new URL(apiBase, window.location.href);
    if (originOf(base.href) !== window.location.origin || base.search || base.hash) {
      throw failure('BAD_API', '请配置同源服务端 API 路径');
    }
    if (![timeoutMs, refreshMs, pollIntervalMs].every(Number.isSafeInteger) ||
        timeoutMs < 1 || refreshMs < 0 || (pollIntervalMs !== 0 && pollIntervalMs < 5000)) {
      throw failure('BAD_INTERVAL', '时间参数以毫秒为单位，轮询间隔至少 5000 毫秒，0 表示关闭轮询');
    }

    let active = null, stopped = false, loginPending = null;
    const known = new Map();
    const pending = new Set();
    const seen = new Set(), closed = new Set();
    let loggedOut = false;
    let pollTimer, baseline = null;
    function emit(fn, ...args) {
      if (!stopped && fn) {
        try { fn(...args); }
        catch (err) { if (fn !== onError) emit(onError, err, args.at(-1)); }
      }
    }

    async function request(action, payload, sid) {
      if (stopped) throw failure('DESTROYED', '已停止监听');
      const ctrl = new AbortController();
      const task = { ctrl, sid };
      pending.add(task);
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
      try {
        const response = await window.fetch(base.href.replace(/\/$/, '') + '/' + action, {
          method: 'POST', mode: 'same-origin', credentials: 'same-origin',
          cache: 'no-store', redirect: 'error', referrerPolicy: 'strict-origin',
          headers: { 'Content-Type': 'application/json', 'X-Qiyu-Staff': '1' },
          body: JSON.stringify(payload), signal: ctrl.signal
        });
        if (ctrl.signal.aborted) throw failure('CANCELLED', '查询已取消');
        if (response.status === 401 && sid) {
          pending.delete(task);
          handle({type:'logout'});
          throw failure('UNAUTHENTICATED', '请重新登录员工工作台');
        }
        if (response.status === 403 && sid && action === 'messages') {
          pending.delete(task);
          const wasActive = active === sid;
          forget(sid);
          const err = failure('FORBIDDEN', '无法确认当前会话或历史记录的访问权限，请重新选择会话');
          emit(onError, err, {type:'messages', sessionId:sid, active:wasActive});
          throw err;
        }
        let result;
        try { result = await response.json(); }
        catch { throw failure('BAD_RESPONSE', '员工接口未返回 JSON，请检查登录态与 API 地址'); }
        if (ctrl.signal.aborted) throw failure('CANCELLED', '查询已取消');
        if (!response.ok || result?.error) {
          const err = result?.error;
          throw failure(err?.code || 'HTTP_' + response.status, err?.message || '员工接口查询失败');
        }
        return result;
      } catch (err) {
        if (timedOut) throw failure('TIMEOUT', '员工接口响应超时');
        if (ctrl.signal.aborted) throw failure('CANCELLED', '查询已取消');
        throw err;
      } finally {
        clearTimeout(timer);
        pending.delete(task);
      }
    }

    function abort(sid) {
      for (const task of pending) if (!sid || task.sid === sid) task.ctrl.abort();
    }
    function forget(sid) {
      abort(sid);
      known.delete(sid);
      if (active === sid) {
        clearTimeout(pollTimer);
        baseline = null;
        active = null;
      }
    }
    function reset() {
      clearTimeout(pollTimer);
      active = null;
      baseline = null;
      abort();
      known.clear();
      seen.clear();
      closed.clear();
    }

    // 每个会话合并并发请求。切换时清除前一位访客的数据和正在进行的查询。
    function lookup(event, force = false) {
      const sid = event.sessionId;
      const old = known.get(sid);
      const expected = old?.userId || old?.data?.session?.userId;
      if (expected && event.userId && expected !== event.userId) {
        const err = failure('MISMATCH', '访客 ID 与该会话不匹配');
        forget(sid);
        emit(onError, err, event);
        return Promise.reject(err);
      }
      if (old?.promise) {
        old.userId = event.userId || old.userId;
        old.event = event;
        return old.promise;
      }
      if (!force && old?.data && Date.now() - old.time < refreshMs) {
        emit(onContext, old.data, { ...event, active: active === sid, cached: true });
        return Promise.resolve(old.data);
      }
      if (!old && known.size >= 16) {
        const victim = Array.from(known.keys()).find(key => key !== active);
        if (victim) forget(victim);
      }
      const entry = { event, userId: event.userId || expected };
      known.set(sid, entry);
      entry.promise = request('context', {sessionId:sid}, sid).then(data => {
        if (known.get(sid) !== entry || stopped) throw failure('CANCELLED', '会话已切换');
        if (data?.session?.id !== sid || !Array.isArray(data.records) ||
            (entry.userId && entry.userId !== data.session.userId)) {
          throw failure('MISMATCH', '会话或访客信息不匹配');
        }
        entry.promise = null;
        entry.time = Date.now();
        entry.data = data;
        emit(onContext, data, { ...entry.event, active: active === sid, cached: false });
        return data;
      }).catch(err => {
        if (known.get(sid) === entry) {
          known.delete(sid);
          const wasActive = active === sid;
          if (wasActive) clearTimeout(pollTimer);
          if (err.code !== 'CANCELLED') emit(onError, err, { ...entry.event, active: wasActive });
        }
        throw err;
      });
      return entry.promise;
    }

    async function messages(recordId = active) {
      if (!active) throw failure('NO_SESSION', '尚未选中会话');
      const sid = active, record = id(recordId);
      const result = await request('messages', {sessionId:sid, recordId:record}, sid);
      if (sid !== active) throw failure('CANCELLED', '会话已切换');
      if (result?.sessionId !== record || !Array.isArray(result.messages)) {
        throw failure('MISMATCH', '记录与选中会话不匹配');
      }
      return result.messages;
    }

    function chatEvent(type, sid, messageId, userId) {
      const event = { type, sessionId:id(sid) };
      if (userId != null) event.userId = id(userId);
      if (messageId != null) {
        event.messageId = id(messageId);
        const key = event.sessionId + ':' + event.messageId;
        if (seen.has(key)) return;
        seen.add(key);
        if (seen.size > 512) seen.delete(seen.values().next().value);
      }
      handle(event);
    }

    // 仅用于未接企业推送且有查询权限的场景。首批结果只建立基线，避免把历史当新消息。
    function schedulePoll(sid, initial = false) {
      if (!pollIntervalMs || stopped || active !== sid) return;
      clearTimeout(pollTimer);
      pollTimer = setTimeout(async () => {
        if (active !== sid || stopped) return;
        if (!window.document.hidden) {
          try {
            const rows = await messages(sid);
            const keys = new Set(rows.map(row => row.id));
            if (baseline) for (const row of rows) {
              if (active !== sid || stopped) return;
              if (baseline.has(row.id) || row.status === 2 || ![0,1].includes(row.from)) continue;
              chatEvent(row.from === 1 ? 'CLIENT_MESSAGE' : 'STAFF_MESSAGE', sid, row.id);
            }
            baseline = keys;
          } catch (err) {
            if (err.code !== 'CANCELLED' && active === sid) emit(onError, err, {type:'poll', sessionId:sid, active:true});
            return; // 无权限、限流或网络失败时停止，避免持续请求。
          }
        }
        schedulePoll(sid);
      }, initial ? 0 : pollIntervalMs);
    }

    function handle(event) {
      if (stopped || loggedOut) return;
      const sid = event.sessionId;
      if (event.type === 'logout') {
        loggedOut = true;
        reset();
      } else if (event.type === 'sessionClear' || event.type === 'sessionClose') {
        for (const key of event.sessionIds || [sid]) {
          closed.add(key);
          if (closed.size > 256) closed.delete(closed.values().next().value);
          forget(key);
        }
      } else {
        const focus = ['sessionStart','sessionSwitch','sessionCreated'].includes(event.type);
        if (focus) closed.delete(sid);
        if (closed.has(sid)) return;
        const selected = (focus || !active) && sid !== active;
        if (selected) {
          if (active) forget(active);
          active = sid;
        }
        event.active = active === sid;
        emit(onEvent, { ...event });
        if (!stopped) lookup(event).then(() => {
          if (selected) schedulePoll(sid, true);
        }).catch(() => {}); // lookup 已通过 onError 通知调用方
        return;
      }
      emit(onEvent, { ...event, active:false });
    }

    function listen(evt) {
      if (stopped || loggedOut || !trusted.has(evt.origin) || !iframe.contentWindow ||
          evt.source !== iframe.contentWindow) return;
      try {
        const event = toolbarEvent(evt.data);
        if (event) handle(event);
      } catch (err) {
        // 不可识别的切换事件也必须清空上一个客户，避免把前一会话当成当前会话。
        reset();
        emit(onError, err, {type:'invalidEvent', active:true});
      }
    }
    window.addEventListener('message', listen);
    return {
      get activeSessionId() { return active; },
      login() {
        if (!loginPending) {
          reset();
          loginPending = request('login', {}).then(data => {
            const url = new URL(data.sdkUrl);
            if (!trusted.has(originOf(url.href))) throw failure('BAD_ORIGIN', '工具条登录域名不在允许列表');
            loggedOut = false;
            iframe.referrerPolicy = 'strict-origin';
            iframe.src = url.href;
          }).finally(() => { loginPending = null; });
        }
        return loginPending;
      },
      sessionCreated(sessionId, userId) {
        try {
          const event = {type:'sessionCreated', sessionId:id(sessionId)};
          if (userId != null) event.userId = id(userId);
          handle(event);
        } catch (err) {
          const wasActive = !!active;
          reset();
          if (wasActive) emit(onError, err, {type:'invalidEvent', active:true});
          throw err;
        }
      },
      handlePush(type, data) {
        if (!['CLIENT_MESSAGE', 'STAFF_MESSAGE'].includes(type)) return;
        chatEvent(type, data.session_id, data.id, data.user_id);
      },
      refresh() {
        if (!active) return Promise.reject(failure('NO_SESSION', '尚未选中会话'));
        return lookup({type:'refresh', sessionId:active, active:true}, true);
      },
      messages,
      destroy() {
        stopped = true;
        window.removeEventListener('message', listen);
        reset();
      }
    };
  }
  return Object.freeze({ create });
})());

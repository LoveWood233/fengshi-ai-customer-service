// 现场版唯一网络入口。服务凭据只在后台使用，不透传页面、请求头或错误正文。
(() => {
  'use strict';
  // 服务地址与授权仅由现场打包生成的后台入口提供。
  const errors = {
    unauthorized:'未授权当前工作台或现场凭据已失效。',
    network:'无法连接 MMOEXP 或数据中台，请检查网络。',
    auth:'数据中台拒绝查单，请联系管理员。',
    invalid:'服务未能核对请求或订单数据。',
    busy:'服务正在处理其他请求，请稍后再试。',
    expired:'会话数据已过期，请刷新七鱼工作台。',
    conflict:'服务返回了冲突，未提供具体原因。请核对客户资料后重试。',
    sensitive:'检测到可能的凭据或验证码，已停止处理。',
    mismatch:'客户或订单归属不一致，已暂停处理。',
    order_unavailable:'未能核实真实订单，请刷新工作台重试。',
    invalid_reply:'回复未通过校验，请人工处理。',
    unavailable:'MMOEXP 暂时无法完成请求。',
    incompatible:'当前 MMOEXP 服务还不支持多轮推荐，请联系管理员更新服务。'
  };
  const denial = {error:errors.unauthorized};
  // 非 JSON 网关响应和旧版服务也使用同一错误结构。永远不转发原始响应。
  function failure(action,code,status,reply) {
    const issue=globalThis.FSFeedback?.issue?.({action,code,status,
      request_id:reply?.request_id,message:reply?.message,reason:reply?.reason});
    if (issue) return {error:issue.message,issue};
    return {error:Object.hasOwn(errors,code) ? errors[code] : errors.unavailable};
  }
  async function read(action,res) {
    if (action==='order-logs' && res.status===404)
      return {error:'当前服务暂不支持完整日志，请联系管理员更新服务。'};
    let reply;
    if (res.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      try { reply=await res.json(); } catch { /* 统一处理空响应和非 JSON 正文 */ }
    }
    if (!res.ok || !reply || typeof reply!=='object' || Array.isArray(reply) || reply.error) {
      const http={401:'unauthorized',403:'unauthorized',404:'not_found',408:'timeout',409:'conflict',429:'busy',504:'timeout'};
      const code=typeof reply?.error==='string' && Object.hasOwn(errors,reply.error) ? reply.error :
        http[res.status] || (res.ok ? 'invalid_response' : 'unavailable');
      return failure(action,code,res.status,reply);
    }
    return reply;
  }
  const attributed = new Set(['shown','copy','draft','insert']);
  const standalone = new Set(['draft_copy','draft_insert','draft_translate','bubble_translate',
    'profile_on','profile_off','confirm_email']);
  const recommendation = id=>typeof id==='string' && /^[a-f0-9]{32}$/.test(id);
  // 只把核对过的单笔日志字段传回发起请求的扩展面板。
  function logResult(value,orderNo,access) {
    if (value?.error) return {error:value.error};
    const invalid = {error:'无法核对订单日志，请稍后重试。'};
    if (value?.orderNo!==orderNo || !Array.isArray(value.logs)) return invalid;
    const logs = [];
    for (const item of value.logs) {
      if (!item || typeof item!=='object') return invalid;
      const {id,at,status,label,adminId,content} = item;
      if (![id,adminId].every(v=>typeof v==='string' && /^\d{0,24}$/.test(v)) ||
          typeof at!=='string' || (at && !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(at)) ||
          (status!==null && (!Number.isSafeInteger(status) || status<0)) ||
          typeof label!=='string' || !label || label.length>64 || typeof content!=='string' ||
          content.includes(access) || label.includes(access)) return invalid;
      const log = {id,at,status,label,adminId,content};
      // 新服务仅在本单的 91 日志上附带已核验的问题说明。其他备注不进入面板。
      const note = item.problemNote;
      if (status===91 && typeof note==='string' && /^[\u4e00-\u9fff ，。！？、；（）“”‘’]{1,240}$/u.test(note) &&
          /[\u4e00-\u9fff]/u.test(note) && !/密码|口令|备用码|验证码|密钥|已隐藏/.test(note) && note!==content)
        log.problemNote = note;
      logs.push(log);
    }
    const shipping = FSCore.shipping(value.shipping);
    return {orderNo,logs,...(Object.hasOwn(value,'shipping') ? {shipping} : {})};
  }
  // 仅扩展后台生成随机安装标识。未能持久化时按旧协议请求。
  async function loadStation() {
    try {
      const local = chrome.storage?.local;
      if (!local) return '';
      const {mmoexpStation} = await local.get('mmoexpStation');
      if (typeof mmoexpStation==='string' &&
          /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(mmoexpStation))
        return mmoexpStation;
      const id = crypto.randomUUID();
      await local.set({mmoexpStation:id});
      return id;
    } catch { return ''; }
  }
  function register({tenant,access,serviceOrigin}) {
    const service = new URL(serviceOrigin);
    if (service.protocol !== 'https:' || service.origin !== serviceOrigin) throw Error('现场服务地址无效。');
    const base = serviceOrigin+'/cs/assistant/v1/';
    const origin = 'https://'+tenant;
    let stationPromise, supportsConversation=false;
    function allowed(url,offline=false) {
      const desk = FSCore.workspace(url);
      return !!desk && (offline ? !!desk.offline : FSCore.tenantOrigin(url) === origin);
    }
    // 只向启动器提供判定函数，凭据始终留在后台。
    globalThis.FSDataCenter.allowed = allowed;
    // 原生侧栏不在网页内，必须回查它绑定的标签页，不信任消息自报的域名。
    async function panelAccess(msg) {
      if (!Number.isInteger(msg.tabId)) return false;
      try {
        const tab = await chrome.tabs.get(msg.tabId);
        return tab.active && allowed(tab.url,msg.offline === true);
      } catch { return false; }
    }
    const active = new Map();
    async function send(action,body,slot,panelRequest,withStation=false) {
      const controller = new AbortController();
      if (slot) active.set(slot,controller);
      const timer = setTimeout(()=>controller.abort(),29000);
      let route=action;
      try {
        if (panelRequest && (!await panelAccess(panelRequest) || controller.signal.aborted)) return denial;
        if (withStation) {
          const station = await (stationPromise ??= loadStation());
          if (station) body = {...body,station};
        }
        const post=(route,payload)=>fetch(base+route,{
          method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
          headers:{'Content-Type':'application/json','X-MMOEXP-Tenant':tenant,Authorization:'Bearer '+access},
          signal:controller.signal,body:JSON.stringify(payload)
        });
        // 只在坐席请求生成后探测能力，旧服务不会收到多轮正文，也不静默回退到单条来信。
        if (action==='recommend' && body.conversation && !supportsConversation) {
          route='status';
          const check=await read(route,await post(route,{}));
          if (check.error) return check;
          const features=check.features;
          if (!Array.isArray(features) || !features.includes('conversation'))
            return failure(route,'incompatible',200);
          supportsConversation=true;
          route=action;
          if (controller.signal.aborted || (panelRequest && !await panelAccess(panelRequest))) return denial;
        }
        return await read(action,await post(action,body));
      } catch {
        if (action==='event') return {error:errors.network};
        return failure(route,controller.signal.aborted ? 'timeout' : 'disconnected',0);
      }
      finally {
        clearTimeout(timer);
        if (slot) active.delete(slot);
      }
    }
    chrome.runtime.onConnect.addListener(port=>{
      if (port.name !== 'fs-order-lookup') return;
      const sender = port.sender;
      let ended = false;
      port.onDisconnect.addListener(()=>{ ended=true; });
      function finish(view) {
        if (!ended) port.postMessage({done:true,view});
      }
      if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.documentId ||
          !Number.isInteger(sender.tab?.id) || sender.origin !== origin || !allowed(sender.url) ||
          (sender.tab.url && !allowed(sender.tab.url))) {
        finish({orders:[],note:errors.unauthorized,failed:true});
        return;
      }
      async function start({email,session,preferred}) {
        port.onMessage.removeListener(start);
        const res = await send('orders',{email,session,preferred});
        if (res?.source !== 'datacenter' || !Array.isArray(res.view?.orders) ||
            (res.view.orders.length && res.view.member?.email !== email)) {
          const problem = res?.error ? res : failure('orders',res?.view?.orders?.length ? 'mismatch' : 'invalid_response',200);
          const incompatible = preferred && !/^D\d{18}$/.test(preferred) &&
            (problem.issue?.code==='invalid' || problem.error===errors.invalid);
          finish({orders:[],note:incompatible ? '请核对编号及 MMOEXP 服务支持的订单格式。' :
            problem.error,failed:true,...(problem.issue ? {issue:problem.issue} : {})});
        } else finish({...res.view,verified:true});
      }
      port.onMessage.addListener(start);
    });
    chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
      if (msg?.type === 'fsPanelAccess' && sender.id === chrome.runtime.id &&
          sender.documentId && sender.url === chrome.runtime.getURL('panel.html')) {
        panelAccess(msg).then(respond);
        return true;
      }
      if (!['mmoexp','mmoexpCancel'].includes(msg?.type) || sender.id !== chrome.runtime.id ||
          !sender.documentId || !/^[a-f0-9-]{36}$/.test(msg.requestId)) return;
      const slot = sender.documentId+':'+msg.requestId;
      if (msg.type === 'mmoexpCancel') {
        active.get(slot)?.abort();
        respond({ok:true});
        return;
      }
      if (active.has(slot)) { respond({error:errors.busy}); return; }
      const page = sender.url?.split('#')[0], embedded = page === chrome.runtime.getURL('embedded.html');
      const offline = msg.offline === true;
      if (sender.id !== chrome.runtime.id || (!embedded && page !== chrome.runtime.getURL('panel.html')) ||
          (embedded && (!sender.tab || !allowed(sender.tab.url,offline)))) {
        respond(denial);
        return;
      }
      const {action,text,target,session,message,context} = msg;
      if (action === 'event' || action === 'feedback' || action === 'order-logs') {
        const id = msg.recommendation_id, event = msg.event;
        if (msg.offline !== false || (msg.tenant !== undefined && msg.tenant !== tenant) ||
            (sender.origin && sender.origin !== 'chrome-extension://'+chrome.runtime.id) ||
            (embedded && (sender.tab.active === false || (msg.tabId !== undefined && msg.tabId !== sender.tab.id)))) {
          respond(denial);
          return;
        }
        const tab = embedded ? {tabId:sender.tab.id} : msg;
        if (action === 'order-logs') {
          const {orderNo} = msg;
          if (msg.tenant!==tenant || typeof session!=='string' || !/^[a-f0-9-]{36}$/.test(session) ||
              !FSOrderRules.valid(orderNo) || /^D000000/i.test(orderNo)) {
            respond(denial);
            return;
          }
          send(action,{session,orderNo},slot,tab).then(async value=>{
            if (!await panelAccess(tab)) return respond(denial);
            respond(logResult(value,orderNo,access));
          }).catch(()=>respond({error:errors.network}));
          return true;
        }
        if (action === 'feedback') {
          const feedback = globalThis.FSFeedback?.payload(msg);
          if (!feedback || JSON.stringify(feedback).includes(access)) {
            respond({error:'请检查反馈长度并移除敏感内容。'});
            return;
          }
          send('feedback',feedback,slot,tab).then(value=>{
            if (value?.ok===true) return respond({ok:true});
            if (value?.error && value.issue) return respond(value);
            if (!value?.error) return respond(failure('feedback','invalid_response',200));
            const error = value?.error===errors.sensitive ? '请移除敏感信息后重试。' :
              value?.error===errors.unauthorized ? errors.unauthorized : '反馈未提交，请稍后重试。';
            respond({error});
          },()=>respond({error:'反馈未提交，请稍后重试。'}));
          return true;
        }
        if (!(attributed.has(event) ? recommendation(id) : standalone.has(event) && id === '')) {
          respond(denial);
          return;
        }
        const eventBody = {event_id:crypto.randomUUID(),action:event,recommendation_id:id};
        const submit = ()=>send('event',eventBody,slot,tab,true);
        submit().then(value=>value?.error===errors.network ? submit() : value)
          .then(value=>respond({ok:value?.ok===true}),()=>respond({ok:false}));
        return true;
      }
      if (typeof text !== 'string' || !text.trim() || text.length > 2000) {
        respond({error:errors.invalid});
        return;
      }
      let body;
      if (action === 'translate') body={text,target};
      else if (action === 'recommend' && offline === (context === 'offline') &&
          msg.tenant === (offline ? 'offline' : tenant)) {
        body={text,session,message,context};
        if (msg.conversation!==undefined) {
          if (!globalThis.FSConversation?.valid(text,msg.conversation,context) ||
              !/^[a-f0-9-]{36}$/.test(session) || !/^[a-f0-9]{64}$/.test(message) ||
              !['linked','unlinked','offline'].includes(context) ||
              (embedded && sender.tab.active===false)) {
            respond({error:'对话内容无法核对，请检查是否含有敏感信息。'});
            return;
          }
          body.conversation=msg.conversation;
        }
      } else { respond(denial); return; }
      const task = send(action,body,slot,embedded ? null : msg,action==='recommend' && !offline);
      task.then(value=>{
        const field = action === 'translate' ? 'text' : 'reply';
        if (!value || typeof value[field] !== 'string' || !value[field].trim() ||
            value[field].length > 4000 || value[field].includes(access))
          return respond(value?.error ? value : failure(action,'invalid_reply',200));
        const result = {[field]:value[field],source:value.source,count:value.count};
        if (action==='recommend' && !offline && recommendation(value.recommendation_id))
          result.recommendation_id = value.recommendation_id;
        respond(result);
      },()=>respond({error:errors.network}));
      return true;
    });
  }
  globalThis.FSDataCenter = {register};
})();

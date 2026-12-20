'use strict';
const el = id => document.getElementById(id);
const desk = el('desk');
function node(tag,text) {
  const x = document.createElement(tag);
  x.textContent = text;
  return x;
}
function log(message) {
  const row = node('li','');
  row.append(node('time',new Date().toTimeString().slice(0,8)),message);
  el('log').prepend(row);
  while (el('log').childElementCount > 30) el('log').lastChild.remove();
}
function status(label, kind='') {
  el('state').textContent = label;
  el('state').dataset.state = kind;
}
function update(run) {
  if (run !== active) return;
  if (run.failed || run.profileFailed) status('有步骤未完成','error');
  else if (run.translated && run.verified && run.ready) status('本次流程已完成','done');
  else status('正在处理…');
}
let active;
function reset() {
  active?.controller.abort();
  active = null;
  for (const id of ['sid','mid','lang','name','uid','history']) el(id).textContent = '—';
  el('source').className = 'local';
  el('source').textContent = '尚未查询';
  el('codes').textContent = '等待关联访客。';
  el('engine').textContent = '中文译文';
  el('zh').textContent = '收到客户消息后自动识别并翻译。';
  el('orders').textContent = '等待查询。';
  status('等待模拟来信');
}
async function post(path,data,run) {
  const response = await fetch('/lab/'+path,{method:'POST',mode:'same-origin',redirect:'error',
    cache:'no-store',signal:run.controller.signal,headers:{'Content-Type':'application/json','X-Flow':'1'},
    body:JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '本机接口失败。');
  return result;
}
function fail(run,message) {
  if (active !== run) return;
  run.failed = true;
  log(message);
  update(run);
}
function showOrders(orders) {
  const box = el('orders');
  box.replaceChildren();
  if (!orders.length) box.textContent = '没有关联的订单。';
  for (const item of orders) {
    const row = node('div','');
    row.className = 'order';
    const title = node('b',item.product);
    const left = node('div','');
    left.append(title,node('small',item.id+' · '+item.orderedAt));
    const right = node('span',item.status);
    right.append(node('small',item.amount));
    row.append(left,right);
    box.append(row);
  }
}
async function profile(data, run) {
  if (!run || run.loaded || run.sid !== data.session.id) return;
  run.loaded = true;
  el('uid').textContent = data.customer.uid;
  showOrders(data.orders);
  log('本地会话已核验 · 关联模拟订单 '+data.orders.length+' 条');
  if (!data.cloudEnabled) {
    el('source').textContent = '本地模拟';
    el('name').textContent = data.customer.name;
    el('codes').textContent = '当前访客不调用海外接口。';
    run.ready = true;
    update(run);
    return;
  }
  el('source').textContent = '查询海外接口…';
  el('codes').textContent = '按本机配置的测试 UID 查询七鱼。';
  try {
    const {crm,records,cached} = await post('overseas',{sessionId:run.sid}, run);
    if (run !== active) return;
    const ok = crm.state === 'found' && crm.profile?.uidMatched && records.state === 'found';
    el('source').className = ok ? 'local live' : 'local warn';
    el('source').textContent = '海外七鱼' + (cached?' · 近期缓存':' · 实查');
    el('name').textContent = crm.profile?.uidMatched ? crm.profile.name+' · UID 一致' :
      crm.state === 'missing'?'无客户中心名片':'无法确认名片';
    el('history').textContent = records.state === 'found' ? records.count+' 条' : '查询未完成';
    const codes = 'CRM '+(crm.code ?? '未返回')+' · 服务记录 '+(records.code ?? records.http ?? '未返回');
    el('codes').textContent = codes + (ok?' · 名称已脱敏':'');
    log('海外七鱼 · '+codes+(cached?'（缓存）':''));
    run.ready = ok;
    if (!ok) run.profileFailed = true;
    update(run);
  } catch {
    if (run !== active) return;
    run.profileFailed = true;
    el('source').textContent = '海外查询失败';
    el('codes').textContent = '本次未收到有效响应。';
    fail(run,'海外接口未完成。');
  }
}
const sdk = QiyuStaff.create({
  iframe:desk, origins:[location.origin],
  onEvent(e) {
    if (e.type === 'sessionClose') {
      if (active?.sid === e.sessionId) { reset(); log('会话关闭 · 清空上一位访客的资料'); }
    } else if (e.type === 'sessionStart') {
      reset();
      active = {sid:e.sessionId,userId:e.userId,seen:new Set(),controller:new AbortController()};
      el('sid').textContent = e.sessionId;
      log('sessionStart · 模拟 SDK 生成会话 '+e.sessionId);
      update(active);
    }
  },
  onContext(data,event) {
    if (event.active) profile(data,active);
  },
  onError(error,event) {
    if (active && event.active) {
      active.profileFailed = true;
      fail(active,error.message);
    }
  }
});
window.addEventListener('message',async e=>{
  if (e.origin !== location.origin || e.source !== desk.contentWindow) return;
  const m = e.data, run = active;
  if (!run || m?.type !== 'detected' || m.sessionId !== run.sid || m.userId !== run.userId ||
      !/^[1-9]\d{0,18}$/.test(m.messageId) || run.seen.has(m.messageId)) return;
  const {sessionId,messageId,text} = m;
  run.seen.add(messageId);
  run.latest = messageId;
  run.failed = run.verified = run.translated = false;
  el('mid').textContent = messageId;
  el('lang').textContent = '识别中…';
  el('zh').textContent = '正在读取并翻译…';
  el('engine').textContent = '中文译文';
  update(run);
  log('扩展检测到新来信 · 消息 '+messageId);
  sdk.handlePush('CLIENT_MESSAGE',{session_id:sessionId,user_id:m.userId,id:messageId});
  try {
    const [rows,out] = await Promise.all([sdk.messages(),post('translate',{sessionId,messageId,text},run)]);
    if (active !== run) return;
    if (!rows.some(row=>row.id === messageId && row.msg === text && row.from === 1) ||
        out.sessionId !== sessionId || out.messageId !== messageId || !out.matched)
      throw Error('会话记录与页面正文不一致，已停止显示。');
    const lang = out.language === 'und' ? '不确定' : new Intl.DisplayNames(['zh-Hans'],{type:'language'}).of(out.language);
    log('正文与 SDK 记录一致 · '+lang+' · '+out.engine);
    if (out.zh) desk.contentWindow.postMessage({type:'translated',sessionId,messageId,zh:out.zh},location.origin);
    if (run.latest !== messageId) return;
    el('lang').textContent = lang+' → 简体中文';
    el('engine').textContent = out.engine;
    el('zh').textContent = out.zh || '请更换测试文本或配置对应语种的模型。';
    run.verified = true;
    run.translated = !!out.zh;
    if (!out.zh) run.failed = true;
    update(run);
  } catch (err) {
    if (active !== run || run.latest !== messageId) return;
    el('zh').textContent = err.message;
    fail(run,err.message);
  }
});
window.addEventListener('pagehide',()=>{ reset(); sdk.destroy(); });
log('联调台已就绪 · 等待首条来信');

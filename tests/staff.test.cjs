'use strict';

// node --test tests/staff.test.cjs  ·  所有请求和时钟都在进程内模拟。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../staff/qiyu-staff.js');

const origin = 'https://staff.example.com';
const pause = () => new Promise(resolve => setImmediate(resolve));
const reply = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
const context = (id, userId = '81') => ({ session: {id, userId}, records: [] });
const started = (sessionId, userId) => ({ type: 'sessionStart', from: 'qiyu', sessionId, userId });

function setup(t, options = {}) {
  const calls = [], events = [], contexts = [], errors = [];
  const iframe = { tagName: 'IFRAME', contentWindow: {} };
  const listeners = new Set();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1700000000000 });
  const previous = global.window;
  global.window = {
    document: {hidden:false},
    location: new URL('https://work.example.com/desk/index.html'),
    addEventListener(type, fn) { if (type === 'message') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'message') listeners.delete(fn); },
    fetch(url, init) {
      return new Promise((resolve, reject) => {
        calls.push({ url, init, body: JSON.parse(init.body),
          send: (value, status) => resolve(reply(value, status)), resolve });
        init.signal.addEventListener('abort', () => reject(init.signal.reason), {once:true});
      });
    }
  };
  const config = {
    iframe, origins:[origin], onEvent: e => events.push(e),
    onContext: (data, event) => contexts.push({data, event}),
    onError: (error, event) => errors.push({error, event}), ...options
  };
  const client = create(config);
  t.after(() => {
    client.destroy();
    if (previous === undefined) delete global.window;
    else global.window = previous;
  });
  function post(data, overrides) {
    for (const fn of listeners) fn({origin, data, source:iframe.contentWindow, ...overrides});
  }
  async function tick(ms) { t.mock.timers.tick(ms); await pause(); }
  return { client, config, iframe, events, contexts, errors, calls, listeners, post, tick };
}

test('拒绝不可信来源、外站 API、无效 iframe 和过于频繁的轮询', t => {
  const { config } = setup(t);
  for (const invalid of [[], ['*'], ['https://*.example.com'], [origin + '/path'],
    ['https://admin@staff.example.com'], ['http://staff.example.com']]) {
    assert.throws(() => create({...config, origins:invalid}));
  }
  assert.throws(() => create({...config, apiBase:'https://other.example.com/api'}), {code:'BAD_API'});
  assert.throws(() => create({...config, iframe:{tagName:'IFRAME'}}), {code:'BAD_FRAME'});
  assert.throws(() => create({...config, pollIntervalMs:4999}), {code:'BAD_INTERVAL'});
});

test('登录只允许服务端返回的受信地址，并发调用只发一次', async t => {
  const {client, iframe, calls} = setup(t);
  const denied = client.login();
  calls[0].send({sdkUrl:origin + '.invalid/toolbar'});
  await assert.rejects(denied, {code:'BAD_ORIGIN'});
  assert.equal(iframe.src, undefined);
  const a = client.login(), b = client.login();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].body, {});
  assert.equal(calls[1].url, 'https://work.example.com/api/qiyu/staff/login');
  calls[1].send({sdkUrl:origin + '/toolbar?token=example'});
  await Promise.all([a, b]);
  assert.equal(iframe.src, origin + '/toolbar?token=example');
  assert.equal(iframe.referrerPolicy, 'strict-origin');
});

test('来源和窗口必须同时匹配，忽略非法消息，按字符串保留 int64', async t => {
  const {post, calls, events, errors, client} = setup(t);
  post(started(11), {origin:origin + '.invalid'});
  post(started(11), {source:{}});
  post({...started(11), from:'other'});
  post('{bad json');
  post({type:'preview', sessionId:11});
  post(started(Number.MAX_SAFE_INTEGER + 1));
  for (const id of [0, null, 1.5, '01', '9223372036854775808', '4e2']) {
    assert.throws(() => client.sessionCreated(id), {code:'INVALID_ID'});
  }
  assert.equal(calls.length, 0);
  assert.equal(events.length, 0);
  assert.equal(errors[0].error.code, 'INVALID_ID');
  const id = '9223372036854775807';
  post(JSON.stringify({...started(id, 81), userAgent:'internal', fromTitle:'首页'}));
  assert.equal(events[0].sessionId, id);
  assert.equal(events[0].userId, '81');
  assert.equal(events[0].fromTitle, '首页');
  assert.equal(client.activeSessionId, id);
  const {init, url, body, send} = calls[0];
  assert.equal(url, 'https://work.example.com/api/qiyu/staff/context');
  assert.deepEqual(body, {sessionId:id});
  assert.equal(init.method, 'POST');
  assert.equal(init.mode, 'same-origin');
  assert.equal(init.credentials, 'same-origin');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers['X-Qiyu-Staff'], '1');
  send(context(id));
  await pause();
});

test('通知、转接和协助均能取出 ID，后台会话不会抢占当前会话', async t => {
  const {client, calls, contexts, post, events} = setup(t);
  post(started(10, 81));
  post({method:'showNotification', params:{config:{id:10, body:'不应上传'}}});
  post({method:'showNotification', config:{id:11}});
  post({type:'receiveAssistSession', content:{sessionId:12}});
  post({type:'receiveTransferSession', content:{sessionid:13}});
  assert.equal(client.activeSessionId, '10');
  assert.deepEqual(events.map(e => e.sessionId), ['10','10','11','12','13']);
  assert.deepEqual(calls.map(c => c.body), ['10','11','12','13'].map(sessionId => ({sessionId})));
  for (const call of calls) call.send(context(call.body.sessionId));
  await pause();
  assert.deepEqual(contexts.filter(c => c.event.active).map(c => c.data.session.id), ['10']);
});

test('宿主创建钩子、双向推送去重、刷新间隔和手动刷新', async t => {
  const {client, calls, events, contexts, tick} = setup(t, {refreshMs:1000});
  client.sessionCreated('99', 81);
  const data = {session_id:'99', user_id:81, id:'101', content:'不应上传'};
  client.handlePush('CLIENT_MESSAGE', data);
  client.handlePush('CLIENT_MESSAGE', data);
  client.handlePush('CLIENT_MARK_READ', data);
  assert.equal(calls.length, 1);
  calls[0].send(context('99'));
  await pause();
  client.handlePush('STAFF_MESSAGE', {...data, id:102});
  assert.equal(calls.length, 1);
  assert.equal(contexts.at(-1).event.cached, true);
  assert.deepEqual(events.map(x=>x.type), ['sessionCreated','CLIENT_MESSAGE','STAFF_MESSAGE']);
  assert(!JSON.stringify(events).includes(data.content));
  await tick(1001);
  client.handlePush('CLIENT_MESSAGE', {...data, id:103});
  assert.equal(calls.length, 2);
  calls[1].send(context('99'));
  await pause();
  const refreshed = client.refresh();
  calls[2].send(context('99'));
  assert.equal((await refreshed).session.id, '99');
});

test('切换时中止旧查询，历史消息必须对应选中记录', async t => {
  const {client, calls, post, contexts, errors} = setup(t);
  await assert.rejects(client.messages(), {code:'NO_SESSION'});
  post(started(10));
  post({type:'sessionSwitch', sessionId:11, userId:81});
  assert(calls[0].init.signal.aborted);
  calls[1].send({...context('11'),records:[{id:'7', sessionType:0}]});
  calls[0].send(context('10'));
  await pause();
  assert.deepEqual(contexts.map(c=>c.data.session.id), ['11']);
  assert.equal(errors.length, 0);
  const history = client.messages('7');
  assert.deepEqual(calls[2].body, { sessionId:'11', recordId:'7' });
  calls[2].send({sessionId:'7', messages:[{id:'101'}]});
  assert.deepEqual(await history, [{id:'101'}]);
  const mismatch = client.messages('7');
  calls[3].send({sessionId:'8', messages:[]});
  await assert.rejects(mismatch, {code:'MISMATCH'});
  const aborted = client.messages('7');
  post({type:'sessionClose', sessionId:11});
  await assert.rejects(aborted, {code:'CANCELLED'});
  assert.equal(client.activeSessionId, null);
});

test('同会话的新事件携带访客 ID 时，已有请求和缓存均不得串客', async t => {
  const {calls, post, contexts, errors} = setup(t);
  post({method:'showNotification',params:{config:{id:10}}});
  post({type:'sessionSwitch',sessionId:10,userId:81});
  calls[0].send(context('10','82'));
  await pause();
  assert.equal(contexts.length, 0);
  assert.equal(errors.at(-1).error.code,'MISMATCH');
  post(started(11, 81));
  calls.at(-1).send(context('11','81'));
  await pause();
  assert.equal(contexts.length, 1);
  post({type:'sessionSwitch', sessionId:11,userId:82});
  await pause();
  assert.equal(contexts.length, 1);
  assert.equal(errors.length, 2);
  assert.equal(errors[1].error.code, 'MISMATCH');
  post(started(12,81));
  const pending = calls.at(-1);
  post(started(12,82));
  assert(pending.init.signal.aborted);
  await pause();
  assert.equal(errors.length, 3);
  assert.equal(errors[2].error.code, 'MISMATCH');
  assert.equal(contexts.length, 1);
});

test('明确区分接口超时、非 JSON、权限不足和返回错误的会话', async t => {
  const {calls, post, errors, contexts, tick} = setup(t, {timeoutMs:80});
  post(started(3));
  await tick(81);
  assert(calls[0].init.signal.aborted);
  post(started(3));
  calls[1].resolve({ok:true,json:async()=>{throw new Error('html');}});
  await pause();
  post(started(3));
  calls[2].send({error:{code:'FORBIDDEN',message:'无权查询'}},403);
  await pause();
  post(started(3));
  calls[3].send(context('4'));
  await pause();
  assert.deepEqual(errors.map(e=>e.error.code), ['TIMEOUT','BAD_RESPONSE','FORBIDDEN','MISMATCH']);
  assert.equal(contexts.length, 0);
});

test('轮询仅处理基线之后的新消息，跳过撤回、后台页、重复推送和已结束会话', async t => {
  const {client, calls, events, post, tick} = setup(t, {pollIntervalMs:5000,refreshMs:60000});
  post(started(8));
  calls[0].send(context('8'));
  await pause();
  const rows = [{id:'1',from:1}];
  async function batch() {
    await tick(5000);
    assert.deepEqual(calls.at(-1).body, {sessionId:'8',recordId:'8'});
    calls.at(-1).send({sessionId:'8',messages:rows.slice()});
    await pause();
  }
  await batch();
  assert.equal(events.length,1);
  client.handlePush('STAFF_MESSAGE',{session_id:8,id:'2'});
  rows.push({id:'2',from:0},{id:'3',from:1},{id:'4',from:1,status:2},{id:'5',from:0});
  await batch();
  await batch();
  assert.deepEqual(events.slice(1).map(e=>[e.type,e.messageId]),
    [['STAFF_MESSAGE','2'],['CLIENT_MESSAGE','3'],['STAFF_MESSAGE','5']]);
  const count = calls.length;
  window.document.hidden = true;
  await tick(5000);
  assert.equal(calls.length,count);
  window.document.hidden = false;
  post({type:'sessionClear',sessionIds:[8]});
  client.handlePush('CLIENT_MESSAGE', {session_id:8,id:'6'});
  post({method:'showNotification',config:{id:8}});
  await tick(10000);
  assert.equal(client.activeSessionId,null);
  assert.equal(calls.length,count);
});

test('登出清空状态，销毁移除监听并取消请求', async t => {
  const {client, calls, listeners, post, contexts, errors} = setup(t);
  post(started(15));
  post({type:'logout'});
  assert.equal(client.activeSessionId,null);
  assert(calls[0].init.signal.aborted);
  post(started(15));
  client.handlePush('CLIENT_MESSAGE', {session_id:15,id:1});
  assert.equal(calls.length,1);
  const login = client.login();
  calls[1].send({sdkUrl:origin + '/toolbar'});
  await login;
  post(started(15));
  client.destroy();
  client.destroy();
  assert(calls[2].init.signal.aborted);
  assert.equal(listeners.size,0);
  post(started(16));
  await assert.rejects(client.login(), {code:'DESTROYED'});
  await pause();
  assert.equal(calls.length,3);
  assert.deepEqual([contexts,errors],[[],[]]);
});

test('员工登录失效时终止当前查询，停止自动轮询和历史请求', async t => {
  const {client, calls, events, post, tick} = setup(t, {pollIntervalMs:5000});
  post(started(16));
  calls[0].send({error:{code:'UNAUTHENTICATED'}},401);
  await pause();
  assert.equal(client.activeSessionId,null);
  assert.equal(events.at(-1).type,'logout');
  await assert.rejects(client.messages('7'),{code:'NO_SESSION'});
  post(started(17));
  await tick(10000);
  assert.equal(calls.length,1);
});

test('查询遭遇限流时停止轮询，避免连续触发服务端限额', async t => {
  const {calls, errors, post, tick} = setup(t, {pollIntervalMs:5000});
  post(started(8));
  calls[0].send(context('8'));
  await pause();
  await tick(5000);
  calls[1].send({error:{code:'RATE_LIMITED'}},429);
  await pause();
  assert.equal(errors.at(-1).error.code,'RATE_LIMITED');
  assert.equal(errors.at(-1).event.type,'poll');
  await tick(30000);
  assert.equal(calls.length,2);
});

test('非法会话切换清除前一客户，403 后不可再显示缓存', async t => {
  const {client, calls, contexts, errors, post} = setup(t);
  post(started(32));
  calls[0].send(context('32'));
  await pause();
  post({type:'sessionSwitch',sessionId:Number.MAX_SAFE_INTEGER+1});
  assert.equal(client.activeSessionId,null);
  assert.equal(errors.at(-1).event.active,true);
  post(started(32));
  calls[1].send(context('32'));
  await pause();
  const old=client.messages('7');
  calls[2].send({},403);
  await assert.rejects(old, {code:'FORBIDDEN'});
  assert.equal(client.activeSessionId,null);
  post({method:'showNotification',config:{id:32}});
  assert.equal(calls.length,4);
  assert.equal(contexts.length,2);
});

test('活动会话即时建立消息基线，非 JSON 的 401 同样清空登录态', async t => {
  const {client,calls,events,post,tick} = setup(t,{pollIntervalMs:5000});
  post(started(42));
  calls[0].send(context('42'));
  await pause();
  await tick(1);
  assert.deepEqual(calls[1].body,{sessionId:'42',recordId:'42'});
  calls[1].send({sessionId:'42',messages:[]});
  await pause();
  await tick(5000);
  calls[2].resolve({ok:false,status:401,json:async()=>{throw Error('HTML')}});
  await pause();
  assert.equal(client.activeSessionId,null);
  assert.equal(events.at(-1).type,'logout');
  await tick(20000);
  assert.equal(calls.length,3);
});

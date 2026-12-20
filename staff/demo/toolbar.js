'use strict';
const el = name => document.getElementById(name);
const send = data => window.parent.postMessage(data, location.origin);
const customers = [
  { name:'陈知予', topic:'卧室家具', question:'我订的原木床下周能送到吗？', reply:'您好，我来帮您核对配送时间。请问您希望哪天收货？', next:'周六上午可以送到吗？' },
  { name:'林嘉宁', topic:'客厅家具', question:'想确认一下沙发的尺寸，家里电梯比较窄。', reply:'好的，我可以帮您确认包装尺寸。', next:'电梯门宽 85 厘米，能放进去吗？' },
  { name:'匿名访客', topic:'网站咨询', question:'你们周末营业吗？', reply:'您好，周六和周日都正常营业。', next:'下午几点关门呢？' }
];
const sessions = new Map();
let active, seq = 0, messageId = 1000, cursor = 0;
function node(tag, cls, text) {
  const element = document.createElement(tag);
  element.className = cls;
  element.textContent = text;
  return element;
}
function open(c, byStaff, initial = false) {
  const contact = customers[c];
  const sessionId = '8' + (c+1) + (byStaff ? '2' : '1') + String(++seq).padStart(4,'0');
  const userId = String(5201+c);
  const rows = byStaff ? [[0,'您好，我是丰实客服，想和您确认一下上次咨询的问题。']] :
    [[1,contact.question]];
  if (initial) rows.push([0,contact.reply],[1,contact.next]);
  const session = { ...contact, sessionId, userId, c, rows, draft:'' };
  sessions.set(sessionId,session);
  if (initial) return session;
  select(session, byStaff ? 'created' : 'sessionStart');
}
function select(session, type) {
  if (active) active.draft = el('message').value;
  active = session;
  el('message').value = active?.draft || '';
  el('stream').replaceChildren();
  el('tabs').replaceChildren();
  for (const item of sessions.values()) {
    const btn = node('button','tab','');
    btn.setAttribute('aria-pressed',String(item === active));
    btn.title = '会话 ' + item.sessionId;
    btn.append(node('span','avatar c'+item.c,item.name[0]),node('span','',item.name));
    btn.onclick = () => select(item,'sessionSwitch');
    el('tabs').append(btn);
    if (item === active) btn.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  el('message').disabled = el('close').disabled = el('reply').disabled = !active;
  el('send').disabled = !el('message').value.trim();
  if (!active) {
    el('topic').textContent = '暂无会话';
    el('stream').append(node('p','empty','模拟新会话或主动创建会话，即可开始调试。'));
    return;
  }
  const {sessionId,userId,topic} = active;
  el('topic').textContent = topic + '   /   #' + sessionId;
  for (const row of active.rows) draw(...row);
  if (type === 'created') send({demo:'created',sessionId,userId});
  else send({type,from:'qiyu',sessionId,userId,fromTitle:topic});
}
function draw(from, text) {
  const who = from ? active.name : '我';
  const row = node('div',from ? 'chat' : 'chat mine','');
  const parts = node('div','parts','');
  parts.append(node('small','',who),node('div','bubble',text));
  row.append(node('span',from ? 'avatar c'+active.c : 'avatar me',from ? who[0] : '客'),parts);
  el('stream').append(row);
  el('stream').scrollTop = el('stream').scrollHeight;
}
function append(from, text) {
  if (!active || !text) return;
  active.rows.push([from,text]);
  draw(from,text);
  send({demo:'push',eventType:from ? 'CLIENT_MESSAGE' : 'STAFF_MESSAGE',
    payload:{session_id:active.sessionId,user_id:active.userId,id:String(++messageId)}});
}
el('incoming').onclick = () => open((++cursor)%3, false);
el('create').onclick = () => open(active?.c ?? 0, true);
el('close').onclick = () => {
  if (!active) return;
  sessions.delete(active.sessionId);
  send({type:'sessionClose',from:'qiyu',sessionId:active.sessionId,userId:active.userId});
  select(sessions.values().next().value,'sessionSwitch');
};
el('reply').onclick = () => append(1,active.next);
el('message').oninput = () => { el('send').disabled = !el('message').value.trim(); };
el('send').onclick = () => {
  append(0,el('message').value.trim());
  el('message').value = '';
  el('send').disabled = true;
  el('message').focus();
};
el('message').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    el('send').click();
  }
};
const first = open(0,false,true);
open(1,false,true);
open(2,false,true);
select(first,'sessionStart');

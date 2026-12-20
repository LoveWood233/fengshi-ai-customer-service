(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const profile = el('profile'), session = el('session'), stream = el('stream');
  const editor = el('editor'), submit = el('receive');
  const names = ['Mia','小森','Linh'];
  const examples = FS_SAMPLES.map(s => [...s.messages, s.next].filter(m => m.from === 'client').map(m => m.text));
  examples[0] = ['I have not received my package yet.', 'Where is my order?', 'I haven’t received a tracking number either.'];
  examples[1].unshift('注文した商品がまだ届きません。');
  examples[2].unshift('Tôi vẫn chưa nhận được hàng.');
  const sent = new Set(), translations = new Map(), bubbles = new Map();
  let sid = null, userId, cursor, snapshot, retry, busy = false;
  const post = data => { if (parent !== window) parent.postMessage(data, location.origin); };
  function next() {
    const texts = examples[Number(profile.value)-1];
    editor.value = texts[cursor++ % texts.length];
    submit.disabled = busy;
  }
  function reset() {
    if (sid) post({type:'sessionClose', from:'qiyu', sessionId:sid, userId});
    sid = userId = retry = snapshot = null;
    delete session.dataset.sessionId;
    delete session.dataset.userId;
    sent.clear();
    translations.clear();
    bubbles.clear();
    el('rows').replaceChildren();
    el('empty').hidden = false;
    el('status').textContent = '等待首条消息';
    el('error').textContent = '';
    cursor = 0;
    next();
  }
  function node(cls,text) {
    const n = document.createElement('div');
    n.className = cls;
    n.textContent = text;
    return n;
  }
  function append(row) {
    if (bubbles.has(row.messageId)) return;
    const name = names[Number(profile.value)-1];
    const article = document.createElement('article');
    article.dataset.from = 'client';
    article.dataset.messageId = row.messageId;
    const content = node('item',''), meta = node('meta',name);
    const time = document.createElement('time');
    time.textContent = new Date().toTimeString().slice(0,8);
    meta.append(time);
    const bubble = node('bubble',''), text = node('message-text',row.text);
    text.dir = 'auto';
    bubble.append(text);
    bubbles.set(row.messageId,bubble);
    content.append(meta,bubble);
    article.append(node('avatar',name[0]),content);
    el('empty').hidden = true;
    el('rows').append(article);
    stream.scrollTop = stream.scrollHeight;
  }
  function render() {
    if (!snapshot || !translations.size) return;
    const {version,data:{messages}} = snapshot;
    const follow = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 40;
    const result = bridge.dispatch({type:'captions',version,translations:messages.map(m=>translations.get(m.id) || '')});
    if (result.error) return;
    // 适配器只保留最近十条，对更早的本地气泡保留已匹配的译文。
    const active = new Set(messages.map(m=>m.id));
    for (const [id,zh] of translations) {
      const bubble = bubbles.get(id);
      if (!active.has(id) && bubble && !bubble.querySelector('.archive')) bubble.append(node('archive',zh));
    }
    if (follow) stream.scrollTop = stream.scrollHeight;
  }
  reset();
  const bridge = FSAdapter.connect({selectors:FS_SETTINGS.selectors,url:location.origin+location.pathname}, event => {
    const {data,version} = event;
    if (!data || data.sessionId !== sid || data.userId !== userId) { snapshot = null; return; }
    snapshot = event;
    for (const m of data.messages) {
      if (m.from !== 'client' || sent.has(m.id)) continue;
      sent.add(m.id);
      post({type:'detected',sessionId:sid,userId,messageId:m.id,text:m.text,version});
    }
    render();
  });
  window.addEventListener('message', e => {
    if (e.source !== parent || parent === window || e.origin !== location.origin) return;
    const d = e.data;
    if (d?.type !== 'translated' || d.sessionId !== sid || !sent.has(d.messageId) ||
        typeof d.zh !== 'string' || !d.zh.trim() || translations.get(d.messageId) === d.zh) return;
    translations.set(d.messageId,d.zh);
    render();
  });
  profile.onchange = el('new').onclick = reset;
  editor.oninput = () => { submit.disabled = busy || !editor.value.trim(); };
  el('composer').onsubmit = async e => {
    e.preventDefault();
    const text = editor.value.trim();
    if (!text || busy) return;
    busy = profile.disabled = submit.disabled = el('new').disabled = editor.readOnly = true;
    el('error').textContent = '';
    try {
      if (retry?.text !== text) retry = {profile:Number(profile.value),sessionId:sid,text,eventId:crypto.randomUUID()};
      const r = await fetch('/lab/receive',{method:'POST',mode:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json','X-Flow':'1'},body:JSON.stringify(retry),signal:AbortSignal.timeout(15000)});
      if (!r.ok) throw Error();
      const data = await r.json();
      if (![data.sessionId,data.userId,data.messageId].every(id=>typeof id==='string' && /^[1-9]\d*$/.test(id)) ||
          typeof data.text !== 'string' || !data.text.trim() ||
          (sid && (sid !== data.sessionId || userId !== data.userId))) throw Error();
      if (!sid) {
        sid = session.dataset.sessionId = data.sessionId;
        userId = session.dataset.userId = data.userId;
        el('status').textContent = '会话 ID  ' + sid + '　·　用户 ID  ' + userId;
        post({type:'sessionStart',from:'qiyu',sessionId:sid,userId});
      }
      append(data);
      retry = null;
      next();
    } catch { el('error').textContent = '接收失败，请重试。'; }
    finally { busy = profile.disabled = submit.disabled = el('new').disabled = editor.readOnly = false; }
  };
})();

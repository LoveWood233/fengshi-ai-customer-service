(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const framed = window.parent !== window;
  if (framed) document.body.classList.add('framed');

  const languages = {en:'英语', ja:'日语', vi:'越南语'};
  let serial = 9480000;
  function message({from, text}, time = Date.now()) {
    return {id:String(++serial), from, text, time:new Date(time).toTimeString().slice(0, 5)};
  }
  const sessions = globalThis.FS_SAMPLES.map((sample, i) => ({
    ...sample, userId:String(65001 + i), draftText:'',
    rows:sample.messages.map((m, n) => message(m, Date.now() - (3 - n) * 60000)),
    initials:sample.lang === 'ja' ? sample.name[0] : sample.name.split(' ').map(s => s[0]).join('')
  }));

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function avatar(s) {
    const icon = el('span', 'avatar ' + s.lang, s.initials);
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }
  function draw(s, stream, row) {
    const mine = row.from === 'staff';
    const item = el('article', 'row');
    item.dataset.from = row.from;
    item.dataset.messageId = row.id;
    const group = el('div', 'body');
    const meta = el('div', 'meta');
    meta.append(el('span', '', mine ? '我' : s.name), el('time', '', row.time));
    const bubble = el('div', 'bubble');
    const text = el('div', 'message-text', row.text);
    text.dir = 'auto';
    bubble.append(text);
    group.append(meta, bubble);
    item.append(mine ? el('span', 'avatar staff', '我') : avatar(s), group);
    stream.append(item);
  }
  let active;
  function select(s, start = false) {
    if (active === s) return;
    const type = active && !start ? 'sessionSwitch' : 'sessionStart';
    active = s;
    for (const other of sessions) other.button.setAttribute('aria-pressed', String(other === s));
    const section = $('#chat').content.querySelector('section').cloneNode(true);
    section.dataset.sessionId = s.id;
    section.dataset.userId = s.userId;
    const find = selector => section.querySelector(selector);
    find('h2').textContent = s.name;
    find('.language').textContent = languages[s.lang];
    find('.number').textContent = '#' + s.id;
    const stream = find('.stream');
    for (const row of s.rows) draw(s, stream, row);
    const editor = find('#editor'), send = find('#send'), example = find('#example');
    function draftChanged() {
      s.draftText = editor.value;
      send.disabled = !s.draftText.trim();
      example.disabled = !!s.draftText;
      s.button.classList.toggle('draft', !!s.draftText.trim());
    }
    editor.value = s.draftText;
    editor.oninput = draftChanged;
    draftChanged();
    example.onclick = () => {
      if (editor.value) return;
      editor.value = s.draft.zh;
      editor.dispatchEvent(new Event('input', {bubbles:true}));
      editor.focus();
    };
    function append(m) {
      const row = message(m);
      s.rows.push(row);
      draw(s, stream, row);
      observer.disconnect();
      observer.observe(stream.lastElementChild);
      pinned = true;
      stream.scrollTop = stream.scrollHeight;
      s.button.querySelector('time').textContent = row.time;
    }
    find('#incoming').onclick = () => append(s.next);
    send.onclick = () => {
      if (active !== s || !editor.value.trim()) return;
      append({from:'staff', text:editor.value.trim()});
      editor.value = '';
      draftChanged();
      editor.focus();
    };
    $('#conversation').replaceChildren(section);
    stream.scrollTop = stream.scrollHeight;
    // 插入译文后仅在原本靠近底部时跟随消息，避免打断客服回看记录。
    let pinned = true;
    stream.onscroll = () => { pinned = stream.scrollHeight - stream.clientHeight - stream.scrollTop < 32; };
    observer?.disconnect();
    observer = new ResizeObserver(() => { if (pinned) stream.scrollTop = stream.scrollHeight; });
    if (stream.lastElementChild) observer.observe(stream.lastElementChild);
    if (framed) window.parent.postMessage({type, from:'qiyu', sessionId:s.id, userId:s.userId},
      'http://127.0.0.1:8767');
  }

  let observer;
  $('#count').textContent = sessions.length;
  function addSession(s) {
    const button = el('button', 'person');
    button.type = 'button';
    const description = el('span', 'description');
    description.append(el('b', '', s.name), el('span', 'topic', s.subject || s.topic));
    button.append(avatar(s), description, el('time', '', s.rows.at(-1)?.time || '新'));
    button.onclick = () => select(s);
    s.button = button;
    $('#customers').append(button);
  }
  sessions.forEach(addSession);
  function start(byAgent) {
    const index = byAgent ? Number(active.id.at(-1))-1 : Number(active.id.at(-1))%3;
    const sample = sessions[index];
    const s = {...sample, draftText:'', subject:byAgent ? '客服发起' : '新会话',
      rows:byAgent ? [] : [message(sample.messages[0])],
      id:String(8400000 + sessions.length * 10 + index + 1)};
    sessions.push(s);
    addSession(s);
    $('#count').textContent = sessions.length;
    $('#customers').prepend(s.button);
    select(s,true);
    s.button.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  $('#new-in').onclick = () => start(false);
  $('#new-out').onclick = () => start(true);
  select(sessions[0]);
})();

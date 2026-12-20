// 只读当前可见会话。侧栏对 DOM 的写入仅限译文和客服明确选中的草稿。
(() => {
  'use strict';
  const numeric = s => /^[1-9]\d{0,18}$/.test(s || '') && BigInt(s) <= 9223372036854775807n;
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible'
    && !el.closest('[inert], [aria-hidden="true"], [hidden]');
  function one(root, selector) {
    const matches = Array.from(root.querySelectorAll(selector)).filter(visible);
    return matches.length === 1 ? matches[0] : null;
  }
  function read(s) {
    const root = one(document, s.root);
    const sessionId = root?.getAttribute(s.session);
    if (!numeric(sessionId)) return null;
    const userId = s.visitor && root.getAttribute(s.visitor);
    if (userId && !numeric(userId)) return null;
    const seen = new Set(), nodes = [], messages = [];
    for (const row of Array.from(root.querySelectorAll(s.row)).filter(visible).slice(-10)) {
      const isCustomer = row.matches(s.customer), isStaff = row.matches(s.staff);
      if (!isCustomer && !isStaff) continue;
      const textNode = one(row, s.text);
      if (!textNode) continue;
      const id = row.getAttribute(s.message);
      if (isCustomer === isStaff || !id || seen.has(id)) return null;
      const text = textNode.innerText.trim();
      if (!text) continue;
      if (text.length > 2000) return null;
      seen.add(id);
      messages.push({id, from:isCustomer ? 'client' : 'staff', text});
      nodes.push(textNode);
    }
    return {root, nodes, data:{sessionId, userId:userId || null, messages}};
  }
  function connect(config, notify) {
    const s = config.selectors;
    let closed = false, current, timer, version = 0, previous, replacement;
    const marks = new Map();
    // 页面有时先替换会话 ID，再更新消息。消息 ID 跨会话复用时宁可暂停。
    const owners = new Map();
    const clear = () => { for (const el of marks.values()) el.remove(); marks.clear(); };
    function scan() {
      if (closed) return;
      let next = null;
      try {
        if (location.origin + location.pathname === config.url) next = read(s);
        if (next) {
          const {sessionId, messages} = next.data;
          if (messages.some(m => owners.has(m.id) && owners.get(m.id) !== sessionId)) next = null;
          else for (const m of messages) {
            owners.set(m.id,sessionId);
            if (owners.size > 500) owners.delete(owners.keys().next().value);
          }
        }
      } catch { /* 选择器或页面布局变化时停止处理 */ }
      const key = JSON.stringify(next?.data);
      if (current?.root === next?.root && key === previous && version) {
        if (next) {
          current = next;
          for (const [i, mark] of marks) {
            const el = next.nodes[i];
            if (el.nextElementSibling !== mark) el.after(mark);
          }
        }
        return;
      }
      clear();
      current = next;
      previous = key;
      replacement = null;
      version++;
      notify({type:'snapshot', version, data:next?.data || null});
    }
    function dispatch({type, version:expected, text, translations, replace}) {
      scan();
      if (closed || !current || version !== expected) return {error:'会话或消息已变化，请重新选择。'};
      if (type === 'captions') {
        clear();
        current.nodes.forEach((node,i) => {
          if (current.data.messages[i].from !== 'client' || typeof translations?.[i] !== 'string' || !translations[i]) return;
          const mark = document.createElement('div');
          mark.setAttribute('data-fs-translation', '');
          mark.textContent = translations[i];
          Object.assign(mark.style, {fontSize:'13px',color:'#36538c',whiteSpace:'pre-wrap',
            padding:'7px 0 0',marginTop:'7px',borderTop:'1px solid #dce5f3',lineHeight:'1.55'});
          node.after(mark);
          marks.set(i, mark);
        });
        return {};
      }
      if (type !== 'fill' && type !== 'readDraft') return {error:'未知操作'};
      const editor = one(current.root, s.editor);
      const plain = editor instanceof HTMLTextAreaElement || (editor instanceof HTMLInputElement && editor.type === 'text');
      if (!editor || editor.disabled || editor.readOnly || (!plain && !editor.isContentEditable))
        return {error:'未找到可编辑的回复框，请手动复制。'};
      const value = plain ? editor.value : editor.innerText;
      if (type === 'readDraft') return {draft:value};
      if (typeof text !== 'string' || !text.trim() || /\[[A-Z]+_\d+\]/i.test(text) || text.length > 2000 ||
          (plain && editor.maxLength >= 0 && text.length > editor.maxLength))
        return {error:'回复为空或超出输入框长度。'};
      if (value.trim() && value !== text && !(replace && replacement?.value === value &&
          replacement.text === text && editor === replacement.editor)) {
        replacement = {editor, value, text};
        return {confirm:true};
      }
      replacement = null;
      if (plain) {
        const proto = editor instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(editor, text);
      } else {
        if (editor.querySelector('[contenteditable=false],img,video,button,a')) return {error:'输入框含富文本，请手动复制。'};
        editor.textContent = text;
      }
      editor.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'insertText', data:text}));
      return {filled:true};
    }
    const observer = new MutationObserver(() => {
      if (!timer) timer = setTimeout(() => { timer = null; scan(); }, 65);
    });
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
    function close() {
      closed = true;
      observer.disconnect();
      owners.clear();
      clearTimeout(timer);
      clear();
      window.removeEventListener('pagehide', leave);
      replacement = current = previous = null;
    }
    function leave() { close(); notify({type:'snapshot', version:++version, data:null}); }
    window.addEventListener('pagehide', leave);
    scan();
    return {dispatch, close};
  }
  globalThis.FSAdapter = {connect};
})();

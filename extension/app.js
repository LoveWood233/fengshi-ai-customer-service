(() => {
  'use strict';
  function el(tag, cls = '', text = '') {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = text;
    return n;
  }
  function button(text, action, cls = '') {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = action;
    return b;
  }
  function mount(root, config, open, reset) {
    const header = el('header');
    const brand = el('div','brand');
    brand.append(el('span','logo','✦'), el('h1','','丰实七鱼客服助手'));
    const status = el('span','mode',config.demo ? '离线示例' : '企业服务');
    header.append(brand,status);
    const sub = el('div','info');
    const panel = el('main'), feedback = el('div','feedback');
    feedback.setAttribute('role','status');
    const footer = el('footer');
    const stop = button('停止辅助', () => { destroy(); reset(); });
    footer.append(el('span','','填入后，请核对再发送'),stop);
    root.replaceChildren(header,sub,panel,feedback,footer);
    let call, bridge, state, task, draftTask, form, pending, history, historyId, auth = '', stopped = false;

    const tip = msg => { feedback.textContent = msg; };
    const note = msg => panel.replaceChildren(el('p','notice',msg));
    function cancel() {
      task?.abort();
      draftTask?.abort();
      pending = null;
      tip('');
    }
    function destroy() {
      stopped = true;
      cancel();
      auth = '';
      state = history = call = null;
      bridge?.close();
      root.replaceChildren();
    }
    function failed(err) {
      if (stopped) return;
      if ([401,403].includes(err.status)) {
        destroy();
        reset(err.message);
      } else tip(err.name === 'AbortError' ? '服务超时，请重试。' : err.message);
    }
    function connect(token) {
      auth = token;
      call = FSCore.gateway(config, FS_SETTINGS, auth);
      bridge = open(snap => {
        if (stopped || snap.type !== 'snapshot') return;
        const id = snap.data?.sessionId;
        if (state?.data?.sessionId !== id || state?.data?.userId !== snap.data?.userId) {
          history = historyId = null;
          form = null;
        }
        state = snap;
        analyze();
      });
    }
    function fillControls(text, snap) {
      const actions = el('div','actions');
      const copy = button('复制',async () => {
        try {
          await navigator.clipboard.writeText(text);
          if (state === snap) tip('已复制，请核对会话。');
        } catch { tip('复制不可用，请选中文字手动复制。'); }
      });
      const fill = button('填入', async () => {
        if (state !== snap || stopped) return;
        try {
          const reply = await bridge.dispatch({type:'fill',version:snap.version,text,replace:pending === fill});
          if (state !== snap || stopped) return;
          if (pending) pending.textContent = '填入';
          pending = null;
          if (reply.confirm) {
            pending = fill;
            fill.textContent = '确认覆盖';
            tip('已有草稿，再点一次将替换当前内容。');
          } else if (reply.error) tip(reply.error);
          else if (reply.filled) tip('已填入工作台，尚未发送。');
        } catch (e) { failed(e); }
      },'primary');
      if (/\[[A-Z]+_\d+\]/i.test(text)) {
        fill.disabled = copy.disabled = true;
        actions.append(el('span','warn','含脱敏标记，请手动编辑'));
      }
      actions.append(copy,fill);
      return actions;
    }
    function card(reply,snap) {
      const c = el('article','suggestion');
      const line = el('div','line');
      line.append(el('b','tone',reply.tone),fillControls(reply.text,snap));
      const foreign = el('p','foreign',reply.text);
      foreign.dir = 'auto';
      c.append(line,el('p','zh',reply.zh),foreign);
      return c;
    }
    function draftArea(snap, language, display) {
      const block = el('section','draft');
      const label = el('div','line');
      const input = el('textarea');
      input.setAttribute('aria-label','中文草稿');
      input.maxLength = 2000;
      input.rows = 3;
      input.placeholder = '输入中文或读取工作台草稿';
      input.value = form || '';
      const result = el('div','output');
      const change = () => {
        draftTask?.abort();
        form = input.value;
        result.replaceChildren();
        go.disabled = !form.trim();
        tip('');
      };
      const read = button('读取输入框',async () => {
        try {
          const x = await bridge.dispatch({type:'readDraft',version:snap.version});
          if (state !== snap) return;
          if (!x.draft?.trim()) return tip(x.error || '工作台输入框还是空的。');
          input.value = x.draft;
          change();
        } catch (e) { failed(e); }
      });
      const go = button('翻译成' + display,async () => {
        draftTask?.abort();
        const mine = draftTask = new AbortController();
        result.replaceChildren(el('p','muted','翻译中…'));
        go.disabled = true;
        tip('');
        try {
          const out = await call('translate',{sessionId:snap.data.sessionId,language,draft:input.value.trim()},mine.signal);
          if (mine.signal.aborted || state !== snap) return;
          const foreign = el('p','foreign',out.text);
          foreign.dir = 'auto';
          result.replaceChildren(foreign,fillControls(out.text,snap));
        } catch (err) {
          if (!mine.signal.aborted) { result.replaceChildren(); failed(err); }
        } finally { if (!mine.signal.aborted) go.disabled = false; }
      },'solid');
      go.disabled = !input.value.trim();
      input.oninput = change;
      label.append(el('h2','','草稿翻译'),read);
      const controls = el('div','line');
      if (config.demo) controls.append(button('使用示例',() => {
        input.value = FSCore.sample(snap.data.sessionId).draft.zh;
        change();
      }));
      controls.append(go);
      block.append(label,input,controls,result);
      return block;
    }
    function showHistory(box,data) {
      box.replaceChildren(el('summary','','过往服务 · ' + data.records.length));
      for (const row of data.records) {
        const kind = ({0:'在线',1:'电话',6:'工单'})[row.sessionType] || '其他';
        const date = row.startTime ? new Date(row.startTime).toLocaleDateString('zh-CN') : '';
        box.append(el('p','zh',[date,kind,row.workSheetTitle || row.categoryPath].filter(Boolean).join(' · ')));
      }
      for (const w of data.warnings || []) box.append(el('p','muted',w));
    }
    async function loadHistory(box,data,mine) {
      try {
        if (historyId !== data.sessionId) {
          box.append(el('summary','','正在查询过往服务…'));
          const record = await call('context',{sessionId:data.sessionId},mine.signal);
          if (mine.signal.aborted) return;
          if (record?.session?.id !== data.sessionId || (data.userId && record.session.userId !== data.userId)) {
            throw Object.assign(Error('会话与客户不一致，已暂停显示记录。'),{status:403});
          }
          history = record;
          historyId = data.sessionId;
        }
        showHistory(box,history);
      } catch (e) {
        if (mine.signal.aborted) return;
        box.replaceChildren(el('summary','','服务记录暂不可用'));
        failed(e);
      }
    }
    async function analyze() {
      cancel();
      const snap = state;
      const data = snap.data;
      sub.replaceChildren();
      if (!data) return note('等待唯一可识别的会话和客户消息。未匹配时，不会读取其他区域或填入回复。');
      const mine = task = new AbortController();
      const language = el('b','lang','识别中…');
      const reload = button('重新生成',analyze);
      sub.append(language, el('span','sid','会话 ' + data.sessionId),reload);
      const content = el('div');
      panel.replaceChildren(content);
      if (FS_SETTINGS.history || config.demo) {
        const historyBox = el('details');
        panel.append(historyBox);
        loadHistory(historyBox,data,mine);
      }
      if (!data.messages.some(m=>m.from === 'client')) {
        language.textContent = '等待来信';
        const choose = el('select');
        choose.setAttribute('aria-label','首条回复的语言');
        const formBox = el('div');
        for (const code of ['en','ja','vi','ko','fr','es','de','pt','th','id','ar','ru','zh-Hant']) {
          const opt = el('option','',new Intl.DisplayNames(['zh-Hans'],{type:'language'}).of(code));
          opt.value = code;
          choose.append(opt);
        }
        if (config.demo) choose.value = FSCore.sample(data.sessionId)?.lang || 'en';
        choose.onchange = () => {
          draftTask?.abort();
          formBox.replaceChildren(draftArea(snap,choose.value,choose.selectedOptions[0].textContent));
        };
        content.append(el('p','notice','暂时没有客户来信，请先选择首条回复的语言。'),choose,formBox);
        choose.onchange();
        return;
      }
      content.append(el('p','notice','正在翻译来信并准备回复…'));
      try {
        const out = await call('analyze',data,mine.signal);
        if (mine.signal.aborted || state !== snap) return;
        if (!Array.isArray(out.replies) || out.replies.length !== 3 || out.translations.length !== data.messages.length)
          throw Error('服务返回格式异常。');
        const display = new Intl.DisplayNames(['zh-Hans'],{type:'language'}).of(out.language);
        language.textContent = display + ' ⇄ 中文';
        const sent = await bridge.dispatch({type:'captions',version:snap.version,translations:out.translations});
        if (mine.signal.aborted || state !== snap) return;
        if (sent.error) throw Error(sent.error);
        const deck = el('div','deck');
        const suggestions = el('section','suggestions');
        const title = el('div','line');
        title.append(el('h2','','推荐回复'),el('span','muted',config.demo?'预设双语样例':'AI 生成，请核对'));
        suggestions.append(title,...out.replies.map(r=>card(r,snap)));
        const draft = draftArea(snap,out.language,display);
        const tabs = el('nav');
        const show = n => {
          suggestions.hidden = n === 1;
          draft.hidden = n !== 1;
          Array.from(tabs.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i === n)));
          panel.scrollTop = 0;
        };
        tabs.append(button('推荐回复',()=>show(0)),button('草稿翻译',()=>show(1)));
        const last = data.messages.findLastIndex(m => m.from === 'client');
        const excerpt = el('div','excerpt');
        excerpt.append(el('b','','客户来信'),el('p','',out.translations[last] || '本地示例没有对应的译文。'));
        deck.append(excerpt,tabs,suggestions,draft);
        content.replaceChildren(deck);
        show(form?.length ? 1 : 0);
      } catch (e) {
        if (mine.signal.aborted) return;
        content.replaceChildren(el('p','notice','未能生成回复，请检查服务或重新生成。'));
        failed(e);
      }
    }
    if (config.demo) connect('');
    else {
      const field = el('input');
      field.type = 'password';
      field.autocomplete = 'off';
      field.placeholder = '公司签发的短期授权码';
      field.setAttribute('aria-label',field.placeholder);
      const start = button('启用当前工作台',() => {
        if (!field.value.trim()) return tip('请先输入员工授权码。');
        try { connect(field.value.trim()); field.value = ''; }
        catch (e) { failed(e); }
      },'solid');
      panel.append(el('p','notice','启用后，最近 10 条文字消息将发至公司服务器，脱敏后调用模型。请勿输入模型密钥。'),field,start);
    }
    return destroy;
  }
  globalThis.FSPanel = {mount};
})();

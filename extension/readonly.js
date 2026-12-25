// 员工端助手。仅在用户点击自定义翻译时把单条文本交给指定的翻译服务。
(() => {
  'use strict';
  function el(tag, cls='', value='') {
    const item = document.createElement(tag);
    item.className = cls;
    item.textContent = value;
    return item;
  }
  function button(text, handler, cls='') {
    const b = el('button',cls,text);
    b.type = 'button';
    b.onclick = handler;
    return b;
  }
  const paths = {
    spark:'M10 3c0 5-3 8-8 8 5 0 8 3 8 9 0-6 3-9 8-9-5 0-8-3-8-8ZM19 2v5m-2.5-2.5h5M19 16v5m-2.5-2.5h5',
    shield:'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5L12 2Zm-3.5 9 2.5 2.5 5-5',
    copy:'M9 9h11v12H9zM5 15H3V3h11v2',
    edit:'m4 20 4-1L21 6l-3-3L5 16l-1 4Zm10-13 3 3',
    insert:'M12 2v12m-4-4 4 4 4-4M5 8H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-1M7 17h10',
    chat:'M3 4h18v13H10l-5 4v-4H3ZM8 9h8m-8 4h5',
    check:'m4 12 5 5L20 6',
    book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
    settings:'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z'
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path = document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',paths[name]);
    svg.append(path);
    return svg;
  }
  const labels = new Intl.DisplayNames(['zh-Hans'],{type:'language'});
  const states = {
    empty:'已连接七鱼工作台。当前没有选中的会话，可在下方粘贴虚构来信试用。',
    unknown:'无法确认唯一的当前会话，已暂停读取。可手动粘贴文本。',
    waiting:'等待可识别的客户文字消息。暂不处理图片、引用和撤回消息。',
    hidden:'工作台已隐藏，返回后将自动核对当前会话。'
  };
  function mount(root,config,open,reset) {
    const offline = config.offline === true;
    const provider = globalThis.FSTranslation;
    const knowledge = globalThis.FSBusiness;
    let useKnowledge = offline, api, notifySettings, unsubscribe;
    let bridge, state, active, capture, paused, stopped = false;
    // 气泡任务独立于最新来信的面板渲染。只有点过 API 翻译的单句才会进入这里。
    const bubbleJobs = new Map();
    let announced;
    function cancelBubble(token) {
      bubbleJobs.get(token)?.abort();
      bubbleJobs.delete(token);
    }
    function syncService() {
      if (!config.bubbles || !bridge || !state || stopped) return;
      const service = api?.ready ? {id:api.id,host:api.host} : null;
      if (announced === service?.id) return;
      for (const token of bubbleJobs.keys()) cancelBubble(token);
      announced = service?.id;
      Promise.resolve(bridge.dispatch({type:'bubbleService',service})).catch(()=>{ announced=undefined; });
    }
    async function translateBubble({token,text,serviceId}) {
      if (!config.bubbles || !Number.isSafeInteger(token) || token<1 || bubbleJobs.has(token) ||
          typeof text !== 'string' || !text.trim() || text.length>2000) return;
      const task = new AbortController();
      bubbleJobs.set(token,task);
      const valid = ()=>!stopped && !task.signal.aborted && api?.ready && serviceId === api.id;
      let result;
      try {
        if (!valid() || !(await bridge.dispatch({type:'bubbleCheck',token}))?.ok || !valid())
          throw Error('请重新核对会话和翻译设置。');
        const answer = await provider.translate(serviceId,text,'auto','zh',task.signal);
        if (valid()) result = {text:answer};
      } catch (err) {
        result = {error:/^[\u3400-\u9fff]/u.test(err?.message) ? err.message : '翻译失败，请检查翻译设置。'};
      } finally {
        if (bubbleJobs.get(token) === task) bubbleJobs.delete(token);
      }
      if (!stopped && !task.signal.aborted && result)
        await bridge.dispatch({type:'bubbleResult',token,...result});
    }
    const header = el('header'), brand = el('div','brand');
    header.className = 'reader-header';
    const logo = el('span','logo'), mode = el('span','mode',offline ? '离线样本' : '不代发');
    logo.append(icon('spark'));
    mode.prepend(icon('shield'));
    brand.append(logo,el('h1','','丰实助手'),mode);
    header.append(brand);
    if (provider) {
      const settings = button('翻译设置',provider.open,'preferences');
      settings.prepend(icon('settings'));
      header.append(settings);
      unsubscribe = provider.observe(data=>{
        api = data;
        syncService();
        notifySettings?.();
      });
    }
    const main = el('main','reader'), feedback = el('div','feedback'), footer = el('footer');
    feedback.setAttribute('role','status');
    // 浮层放在滚动区之外，靠近面板边缘时改为向内对齐。
    const tooltip = el('div','reply-tooltip');
    tooltip.setAttribute('role','tooltip');
    const hideTip = () => { tooltip.hidden = true; };
    hideTip();
    main.onscroll = hideTip;
    function iconButton(label, glyph, click, cls='') {
      const b = button('',click,('reply-action '+cls).trim());
      b.setAttribute('aria-label',label);
      b.append(icon(glyph));
      b.onmouseenter = b.onfocus = () => {
        if (!b.isConnected) return;
        tooltip.textContent = b.dataset.hint || label;
        tooltip.hidden = false;
        const panel = root.getBoundingClientRect(), rect = b.getBoundingClientRect();
        const width = tooltip.offsetWidth, height = tooltip.offsetHeight;
        const x = rect.left - panel.left + (rect.width-width)/2;
        const y = rect.top - panel.top - height - 6;
        tooltip.style.left = Math.max(5, Math.min(x,panel.width-width-5))+'px';
        tooltip.style.top = (y >= 5 ? y : rect.bottom - panel.top + 6)+'px';
      };
      b.onmouseleave = b.onblur = hideTip;
      b.onkeydown = event => { if (event.key === 'Escape') hideTip(); };
      return b;
    }
    function destroy() {
      if (stopped) return;
      stopped = true;
      for (const token of bubbleJobs.keys()) cancelBubble(token);
      active?.abort();
      unsubscribe?.();
      notifySettings = null;
      state = capture = paused = null;
      bridge?.close();
      root.replaceChildren();
    }
    footer.className = 'reader-footer';
    footer.append(el('span','','回复需人工核对并发送'),button('停止辅助',()=>{
      destroy();
      reset();
    }));
    root.replaceChildren(header,main,feedback,footer,tooltip);
    function render(snap) {
      // 恢复标记只针对上一版快照。漏掉中间版本时可能已换会话，不能沿用旧草稿。
      const data = snap.data;
      const consecutive = state && snap.version === state.version + 1;
      const restore = consecutive && data?.status === 'ready' && (data.resumed || data.sameSession || data.updated)
        ? (capture?.() ?? paused) : null;
      // 仅同一条来信可沿用已完成的结果。新来信只保留正在编辑的草稿和工具页签。
      const unchanged = data?.resumed && restore;
      paused = consecutive && data?.status === 'hidden' ? (capture?.() ?? paused) : null;
      capture = null;
      active?.abort();
      notifySettings = null;
      state = snap;
      const scope = active = new AbortController();
      const current = () => !stopped && state === snap && !scope.signal.aborted;
      const tip = message => { if (current()) feedback.textContent = message; };
      tip('');
      hideTip();
      main.replaceChildren();
      main.scrollTop = 0;
      if (!snap.data || snap.data.status === 'hidden') {
        main.append(el('p','notice',snap.data ? states.hidden : '页面已变更，请重新启用助手。'));
        return;
      }
      async function verify() {
        if (!current()) return false;
        try {
          const check = await bridge.dispatch({type:'check',version:snap.version});
          if (current() && check?.ok) return true;
        } catch { /* 连接丢失时禁止使用旧内容 */ }
        tip('会话正在变化，请等待工作台更新后再试。');
        return false;
      }
      const ready = !data.manual && data.status === 'ready';
      function profileControls(profile) {
        const section = el('div','profile-tools'), row = el('div','line');
        const status = el('div','profile-status');
        status.setAttribute('role','status');
        const warning = el('span','profile-warning',offline ? '仅限当前模拟会话' : '仅本会话 · 七鱼可能自动保存');
        let enabled = false;
        function sync(value) {
          enabled = value.enabled === true;
          toggle.setAttribute('aria-checked',String(enabled));
          const fields = value.fields?.length ? '已填入'+value.fields.join('、')+'。' : '';
          status.textContent = fields+(value.reason || '');
        }
        const toggle = button('自动填客户资料',async ()=>{
          if (!current() || toggle.disabled || !toggle.isConnected) return;
          toggle.disabled = true;
          const next = !enabled;
          try {
            if ((next && !await verify()) || !current()) return;
            const value = await bridge.dispatch({type:'autoProfile',version:snap.version,enabled:next});
            if (!current()) return;
            if (!value?.ok) return tip(value?.error || '未能切换自动填入，请核对当前会话。');
            sync(value);
            tip('');
          } catch {
            tip('未能确认自动填入状态，请检查当前会话。');
          } finally { toggle.disabled = false; }
        },'profile-toggle');
        toggle.setAttribute('role','switch');
        toggle.prepend(el('span','switch-track'));
        sync(profile);
        row.append(toggle,warning);
        section.append(row,status);
        return section;
      }
      const profile = data.profile && (ready || (!data.manual && data.status === 'waiting')) ?
        profileControls(data.profile) : null;
      function copy(reply) {
        const b = iconButton('复制回复','copy',async () => {
          hideTip();
          if (!await verify() || !current() || !reply.isConnected) return;
          tip('');
          try {
            await navigator.clipboard.writeText(reply.textContent);
            if (!current()) return;
            b.replaceChildren(icon('check'));
            tip('已复制回复。');
            b.disabled = true;
            setTimeout(()=>{
              if (!current() || !b.isConnected) return;
              b.replaceChildren(icon('copy'));
              b.disabled = false;
            },1800);
          } catch {
            // 部分浏览器不允许嵌入页写剪贴板。只选中本面板当前回复，不触碰七鱼编辑器。
            if (!current() || !await verify() || !current() || !reply.isConnected) return;
            const selection = document.getSelection?.();
            if (selection && reply.getClientRects().length) {
              selection.selectAllChildren(reply);
              tip('已选中回复，请按 Ctrl+C 或 ⌘C 复制。');
            } else tip('请手动选择回复文字并复制。');
          }
        });
        return b;
      }
      function insert(reply) {
        const allowed = ready && data.canFill === true;
        const b = iconButton('填入输入框','insert',async ()=>{
          hideTip();
          if (!allowed || !current() || b.disabled || !reply.isConnected) return;
          b.disabled = true;
          try {
            if (!await verify() || !current() || !reply.isConnected) return;
            const value = await bridge.dispatch({type:'fillReply',version:snap.version,text:reply.textContent});
            if (!current()) return;
            tip(value?.ok ? '已填入输入框，未发送。请核对后手动发送。' :
              value?.error || '未能填入，请检查当前会话和输入框。');
          } catch {
            tip('无法确认填入结果，请检查输入框。');
          } finally { b.disabled = false; }
        },'insert-reply');
        if (!allowed) {
          b.setAttribute('aria-disabled','true');
          b.dataset.hint = '填入输入框 · 仅限可核实的当前会话';
        }
        return b;
      }
      const text = snap.data.text;
      if (!text) {
        if (profile) main.append(profile);
        main.append(el('p','notice',states[snap.data.status] || states.unknown));
        const box = el('section','draft');
        const input = el('textarea');
        input.rows = 4;
        input.maxLength = 2000;
        input.placeholder = '输入或粘贴一条客户来信';
        input.setAttribute('aria-label','手动来信');
        const show = button('查看建议',async () => {
          const value = input.value.trim();
          if (value && await verify() && current()) render({...snap,data:{text:value,manual:true}});
        },'solid');
        show.disabled = true;
        input.oninput = () => { show.disabled = !input.value.trim(); };
        const examples = el('div','examples');
        if (knowledge) examples.append(button('优惠码示例',()=>{
          input.value = 'Where can I enter a coupon code?';
          input.oninput();
        }));
        for (const code of ['en','ja','vi']) {
          examples.append(button(labels.of(code)+'示例',()=>{
            input.value = FSDevice.example(code);
            input.oninput();
          }));
        }
        box.append(el('h2','','手动试用'),input,examples,show);
        main.append(box);
        return;
      }
      const excerpt = el('section','excerpt'), row = el('div','line incoming-heading');
      const heading = el('b','',snap.data.manual ? '手动来信' : '最新客户来信');
      heading.prepend(icon('chat'));
      row.append(heading);
      if (snap.data.manual) row.append(button('重新输入',()=>render({...snap,data:{status:'empty'}})));
      const original = el('p','original',text);
      original.dir = 'auto';
      const translated = el('p','translated','正在识别语言…');
      excerpt.append(row,original,translated);
      const tools = el('div','line local-tools');
      const lang = el('select');
      lang.setAttribute('aria-label','客户语言');
      function option(code) {
        if (!Array.from(lang.options).some(o=>o.value===code)) {
          const opt = el('option','',code === 'und' ? '选择语言' : labels.of(code));
          opt.value = code;
          lang.append(opt);
        }
      }
      for (const code of ['und','en','ja','vi','zh','zh-Hant','ko','fr','es','de','pt','th','id','ar','ru']) option(code);
      const suggestions = el('section','suggestions'), brief = el('section','business');
      const library = el('section','knowledge'), cards = el('section','reply-cards'), draft = el('section','draft');
      const tabs = el('nav'), field = el('textarea'), result = el('div','output');
      const history = el('section','chat-history');
      history.setAttribute('aria-label','当前聊天记录');
      let loadId = 0;
      async function readChat() {
        const ticket = ++loadId;
        history.replaceChildren(el('p','notice','正在读取当前聊天…'));
        const valid = () => current() && !history.hidden && ticket === loadId;
        try {
          const view = await bridge.dispatch({type:'transcript',version:snap.version});
          if (!valid() || !await verify() || !valid()) return;
          if (!view?.ok) throw Error();
          const head = el('div','line');
          head.append(el('b','','已加载 ' + view.messages.length + ' 条'),button('刷新',readChat));
          history.replaceChildren(head);
          if (view.session.id) {
            const sid = el('div','session-key');
            sid.append(el('span','',view.session.verified ? '会话 ID · 已核对' : '会话 ID · 选中卡片'),
              el('code','',view.session.id));
            history.append(sid);
          }
          history.append(el('p','muted','仅显示当前页面已加载的最近 50 条可识别文字。'));
          const log = el('ol','messages');
          for (const msg of view.messages) {
            const item = el('li',msg.from === 'visitor' ? 'visitor' : 'staff');
            const who = el('div','line');
            who.append(el('b','',msg.from === 'visitor' ? '访客' : '客服'),el('time','',msg.time));
            const body = el('p','',msg.text);
            body.dir = 'auto';
            item.append(who,body);
            log.append(item);
          }
          history.append(log);
          log.lastElementChild?.scrollIntoView({block:'nearest'});
        } catch {
          if (valid()) history.replaceChildren(el('p','notice','无法核对会话，请确认当前选择后重试。'));
        }
      }
      const draftHeading = el('h2','','中文草稿');
      const draftOrigin = el('p','muted draft-origin');
      const source = el('span','reply-source');
      tabs.setAttribute('aria-label','辅助工具');
      let selectedTab;
      function showTab(index) {
        selectedTab = index;
        suggestions.hidden = index !== 0;
        draft.hidden = index !== 1;
        history.hidden = index !== 2;
        library.hidden = index !== 3;
        history.replaceChildren();
        for (const tab of tabs.children) tab.setAttribute('aria-pressed',String(tab.dataset.index === String(index)));
        main.scrollTop = 0;
        if (index === 2) readChat();
      }
      function tab(label,index) {
        const b = button(label,()=>showTab(index));
        b.dataset.index = String(index);
        tabs.append(b);
      }
      tab('推荐回复',0);
      tab('草稿翻译',1);
      if (knowledge) tab('业务知识',3);
      if (!snap.data.manual) tab('聊天记录',2);
      showTab(restore?.tab ?? 0);
      if (snap.data.answered) row.append(el('span','updated','客服已回复'));
      if (snap.data.updated) {
        const changed = el('span','updated','来信已更新');
        changed.setAttribute('role','status');
        row.append(changed);
      }
      const ai = button('本机 AI 生成',async () => {
        if (!await verify() || !current()) return;
        const task = begin();
        ai.disabled = true;
        ai.textContent = '正在生成…';
        ai.setAttribute('aria-busy','true');
        try {
          const value = await FSLocalAI.analyze(text,task.signal);
          if (task.signal.aborted || !await verify() || task.signal.aborted) return;
          generated = value;
          incomingApi = apiReading = null;
          option(value.language);
          lang.value = value.language;
          translated.textContent = value.translation;
          replies(value.replies,'本机 AI');
          tip('本机 AI 已生成建议，请核对后使用。');
        } catch (err) { if (!task.signal.aborted) tip(err.message); }
        finally { if (!task.signal.aborted) idle(); }
      },'solid');
      ai.prepend(icon('spark'));
      ai.title = '仅在点击后，将当前来信交给本机 Ollama 生成建议';
      const langField = el('label','language-label','客户语言');
      langField.append(lang);
      tools.append(langField);
      const apiIncoming = button('API 翻译',translateIncoming,'primary api-translate');
      const apiDraft = button('API 翻译',()=>convert('api'),'solid api-translate');
      const destination = el('p','api-destination');
      const sourceRow = el('div','line source-row');
      const expand = button('',()=>{
        cards.hidden = !cards.hidden;
        updateLabel();
      },'show-common');
      let limited = !!snap.data.answered;
      function updateLabel() {
        expand.textContent = cards.hidden ? '展开通用话术' : '收起通用话术';
        expand.setAttribute('aria-expanded',String(!cards.hidden));
      }
      function limitGeneric(value) {
        limited = value || !!snap.data.answered;
        const collapse = limited && source.textContent === '本地话术';
        expand.hidden = !collapse;
        source.hidden = cards.hidden = collapse;
        updateLabel();
      }
      sourceRow.append(source,expand,ai);
      const replied = el('p','answered','这条来信已有客服回复，请先查看聊天记录。');
      replied.hidden = !snap.data.answered;
      suggestions.append(replied,brief,sourceRow,cards);
      tools.append(apiIncoming);
      excerpt.append(tools,destination);
      if (profile) excerpt.append(profile);
      main.append(excerpt,tabs,suggestions,draft,library,history);
      let running, writing, completedDraft, incomingApi, generated;
      scope.signal.addEventListener('abort',()=>{ running?.abort(); writing?.abort(); },{once:true});
      function idle() {
        ai.disabled = false;
        ai.removeAttribute('aria-busy');
        ai.replaceChildren(icon('spark'),'本机 AI 生成');
      }
      function begin() {
        running?.abort();
        apiIncoming.disabled = false;
        apiIncoming.textContent = 'API 翻译';
        idle();
        resetDraft();
        tip('');
        return running = new AbortController();
      }
      function useDraft(value,id) {
        if (!current()) return;
        if (field.value.trim() && field.value !== value) {
          showTab(1);
          tip('已有草稿，已保留原文。清空后可再次选用建议。');
          field.focus();
          return;
        }
        resetDraft();
        field.value = value;
        draftOrigin.textContent = id ? '演示问答 · '+id+' 中文参考，使用前请核对适用条件和译文。' : '';
        tip('');
        showTab(1);
        field.focus();
      }
      const searchQuery = knowledge?.create({
        el,button,icon,brief,library,text,current,answered:snap.data.answered,
        query:unchanged?.query,
        enabled:()=>useKnowledge,setEnabled:value=>{useKnowledge=value;},
        read:snap.data.manual ? null : ()=>Promise.resolve().then(()=>current() && bridge.dispatch({type:'reference',version:snap.version})),
        edit:useDraft,showLibrary:()=>showTab(3),limitGeneric
      });
      function replies(items,title) {
        hideTip();
        cards.replaceChildren();
        source.textContent = title;
        limitGeneric(limited);
        draftHeading.textContent = lang.value === 'und' ? '中文草稿' : '中文草稿 → ' + labels.of(lang.value);
        if (!items.length) cards.append(el('p','notice','此语言没有内置话术。可选择其他语言，或使用本机 AI。'));
        for (const item of items) {
          const card = el('article','suggestion'), line = el('div','line');
          const edit = iconButton('用作草稿','edit',()=>{
            hideTip();
            if (edit.isConnected) useDraft(item.zh);
          });
          const actions = el('div','actions');
          const foreign = el('p','foreign',item.text);
          foreign.dir = 'auto';
          actions.append(edit,copy(foreign),insert(foreign));
          line.append(el('span','tone',item.tone),actions);
          card.append(line);
          card.append(foreign);
          if (item.text !== item.zh) card.append(el('p','zh',item.zh));
          cards.append(card);
        }
      }
      async function local(code,download=false) {
        const task = begin();
        generated = incomingApi = apiReading = null;
        option(code);
        lang.value = code;
        replies(FSDevice.templates(code,text),'本地话术');
        if (code === 'und') {
          translated.textContent = '请手动选择客户语言，或使用本机 AI 识别。';
          return;
        }
        const phrase = FSDevice.phrase?.(text,code);
        if (phrase) {
          translated.replaceChildren(el('span','phrase-label','内置译文'),phrase);
          return;
        }
        translated.textContent = download ? '正在准备语言包…' : '翻译中…';
        try {
          const zh = await FSDevice.translate(text,code,'zh',task.signal,download);
          if (!task.signal.aborted) translated.textContent = code==='zh' ? '中文原文' : zh;
        } catch (err) {
          if (task.signal.aborted) return;
          translated.textContent = '';
          if (offline) translated.textContent = '此句没有可用的离线译文。';
          else if (err.code === 'download') translated.append(button('下载浏览器语言包并翻译',()=>local(code,true),'primary'));
          else translated.textContent = '浏览器翻译暂不可用，可试用本机 AI。';
        }
      }
      lang.onchange = () => local(lang.value);
      let apiReading, draftServiceId;
      notifySettings = () => {
        const ready = !!api?.ready;
        apiIncoming.hidden = !ready;
        const notice = ready ? 'API 翻译将提交单条文本至 ' + api.host + ' · ' + api.model :
          api ? 'API 密钥或主机授权已失效，请在翻译设置中重新配置。' : '';
        destination.textContent = notice;
        if (apiReading && (!ready || apiReading.id !== api.id)) {
          apiReading.task.abort();
          apiReading = null;
          local(lang.value);
        }
        if (draftServiceId && (!ready || draftServiceId !== api.id)) resetDraft();
      };
      notifySettings();
      async function translateIncoming() {
        const service = api;
        if (!service?.ready || apiIncoming.disabled || !await verify() || service !== api || !current()) return;
        const task = begin();
        apiReading = {task,id:service.id};
        apiIncoming.disabled = true;
        apiIncoming.textContent = '翻译中…';
        try {
          const answer = await provider.translate(service.id,text,lang.value === 'und' ? 'auto' : lang.value,'zh',task.signal);
          if (task.signal.aborted || !await verify() || task.signal.aborted) return;
          incomingApi = {answer,id:service.id};
          translated.replaceChildren(el('span','phrase-label','API 译文'),answer);
        } catch (err) {
          if (!task.signal.aborted) tip(err.message);
        } finally {
          if (task === running) {
            apiIncoming.disabled = false;
            apiIncoming.textContent = 'API 翻译';
          }
        }
      }
      field.rows = 4;
      field.placeholder = '输入中文草稿';
      field.autocomplete = 'off';
      field.maxLength = 2000;
      field.setAttribute('aria-label','中文草稿');
      function resetDraft() {
        writing?.abort();
        draftServiceId = null;
        completedDraft = null;
        apiDraft.disabled = false;
        hideTip();
        result.replaceChildren();
      }
      field.oninput = () => {
        if (!field.value.trim()) draftOrigin.textContent = '';
        resetDraft();
      };
      function showTranslation(answer,id) {
        draftServiceId = id;
        completedDraft = {answer,id};
        const output = el('p','foreign',answer);
        output.dir = 'auto';
        const heading = el('div','line'), actions = el('div','actions');
        actions.append(copy(output),insert(output));
        heading.append(el('span','muted',id ? 'API 译文 · 请核对后使用' : '本机译文'),actions);
        result.replaceChildren(heading,output);
      }
      async function convert(mode,download=false) {
        const useApi = mode === 'api';
        if (!current() || (useApi && apiDraft.disabled)) return;
        const value = field.value.trim(), target = lang.value;
        resetDraft();
        const task = writing = new AbortController();
        apiDraft.disabled = useApi;
        tip('');
        try {
          if (useApi) {
            // 每次点击重新核对会话密钥和授权。首次配置只打开设置，不在保存时提交草稿。
            const service = await provider.info();
            if (task.signal.aborted) return;
            if (!service?.ready) return provider.open();
            draftServiceId = service.id;
          }
          if (!value || !target || target === 'und') return tip('请填写草稿并选择客户语言。');
          if (useApi && (!await verify() || task.signal.aborted)) return;
          result.append(el('p','muted','翻译中…'));
          const preset = offline && !useApi && FSDevice.templates(target,text).find(item=>item.zh === value);
          const answer = preset ? preset.text : useApi ? await provider.translate(draftServiceId,value,'zh',target,task.signal) :
            await FSDevice.translate(value,'zh',target,task.signal,download);
          if (task.signal.aborted) return;
          const verified = await verify();
          if (task.signal.aborted) return;
          if (!verified) return resetDraft();
          showTranslation(answer,draftServiceId);
        } catch (err) {
          if (task.signal.aborted) return;
          result.replaceChildren(offline && !useApi ? el('p','muted','此草稿没有可用的离线译文。可用推荐回复试译。') : err.code === 'download' ?
            button('下载语言包并翻译',()=>convert('device',true)) : el('p','muted',err.message));
        } finally {
          if (task === writing) apiDraft.disabled = false;
        }
      }
      const buttons = el('div','line');
      buttons.append(button(offline ? '离线翻译' : '浏览器翻译',()=>convert('device'),'primary'));
      if (provider) buttons.append(apiDraft);
      draft.append(draftHeading,draftOrigin,field,buttons,result);
      if (data.status === 'ready') {
        capture = () => ({draft:field.value,origin:draftOrigin.textContent,tab:selectedTab,
          query:searchQuery?.(),language:running ? lang.value : '',completedDraft,incomingApi,generated});
      }
      if (restore?.draft) {
        field.value = restore.draft;
        draftOrigin.textContent = data.sameSession || data.updated ? '本会话有更新，使用草稿前请核对最新消息。' : restore.origin;
      }
      if (unchanged?.language) {
        // 恢复时重新绑定本版按钮，既不重发模型请求，也不复用上一版的处理函数。
        const {language,completedDraft:done,incomingApi:incoming} = unchanged;
        const validApi = id => api?.ready && api.id === id;
        if (unchanged.generated || (incoming && validApi(incoming.id))) {
          running = new AbortController();
          option(language);
          lang.value = language;
          generated = unchanged.generated;
          replies(generated?.replies || FSDevice.templates(language,text),generated ? '本机 AI' : '本地话术');
          if (incoming && validApi(incoming.id)) {
            incomingApi = incoming;
            apiReading = {task:running,id:incoming.id};
            translated.replaceChildren(el('span','phrase-label','API 译文'),incoming.answer);
          } else translated.textContent = generated.translation;
        } else local(language);
        if (done && (!done.id || validApi(done.id))) showTranslation(done.answer,done.id);
      } else FSDevice.detect(text,scope.signal).then(code=>{
        if (current() && !running) local(code);
      }).catch(()=>{ if (current() && !running) local('und'); });
    }
    bridge = open(msg => {
      if (stopped) return;
      if (msg.type === 'bubbleCancel') return cancelBubble(msg.token);
      if (msg.type === 'bubbleTranslate') return translateBubble(msg).catch(()=>{});
      if (msg.type !== 'snapshot' || (state && msg.version <= state.version)) return;
      render(msg);
      syncService();
    });
    return destroy;
  }
  globalThis.FSReadonly = {mount};
})();

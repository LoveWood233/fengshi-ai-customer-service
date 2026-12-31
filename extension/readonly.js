// 员工端助手。翻译和 MMOEXP 问答各自绑定当前消息，由坐席显式触发。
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
    refresh:'M20 5v5h-5M4 19v-5h5M5 9a7.5 7.5 0 0 1 13-2l2 3M19 15a7.5 7.5 0 0 1-13 2l-2-3',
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
    empty:'已连接七鱼工作台。请先选择客户会话。',
    unknown:'无法确认唯一的当前会话，已暂停读取。',
    waiting:'等待可识别的客户文字消息。暂不处理图片、引用和撤回消息。',
    hidden:'工作台已隐藏，返回后将自动核对当前会话。'
  };
  function mount(root,config,open,reset) {
    const offline = config.offline === true;
    const cs = FSCS.create(offline,config);
    const api = cs.enabled ? {id:'mmoexp',host:'MMOEXP',ready:true} : null;
    let bridge, state, active, capture, paused, updateOrders, clearLogs, stopped = false;
    // 气泡任务独立于最新来信的面板渲染。仅处理坐席点选的单句。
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
      let result,issue;
      try {
        if (!valid() || !(await bridge.dispatch({type:'bubbleCheck',token}))?.ok || !valid())
          throw Error('请重新核对当前会话。');
        const answer = await cs.translate(text,'zh',task.signal);
        if (valid()) result = {text:answer};
      } catch (err) {
        issue=err?.issue;
        result = {error:/^[\u3400-\u9fff]/u.test(err?.message) ? err.message : 'MMOEXP 翻译失败，请稍后重试。'};
      }
      try {
        if (stopped || task.signal.aborted || !result) return;
        const delivered = await bridge.dispatch({type:'bubbleResult',token,...result});
        if (valid() && delivered?.ok && issue) usage?.showIssue(issue);
        if (valid() && result.text && delivered?.ok) cs.record('bubble_translate');
      } finally {
        if (bubbleJobs.get(token) === task) bubbleJobs.delete(token);
      }
    }
    const header = el('header'), brand = el('div','brand');
    header.className = 'reader-header';
    const logo = el('span','logo'), mode = el('span','mode',offline ? '离线样本' : '不代发');
    logo.append(icon('spark'));
    mode.prepend(icon('shield'));
    brand.append(logo,el('h1','','丰实七鱼客服助手'),mode);
    const visitorHost = el('div','visitor-host');
    header.append(visitorHost,brand);
    header.append(el('span','mmo-label',cs.enabled ? 'MMOEXP' : '未授权'));
    if (globalThis.FSOrderSettings) {
      const settings = button('',()=>FSOrderSettings.open(settings),'preferences');
      settings.title = '订单号规则';
      settings.setAttribute('aria-label',settings.title);
      settings.setAttribute('aria-haspopup','dialog');
      settings.append(icon('settings'));
      header.append(settings);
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
      usage?.destroy();
      for (const token of bubbleJobs.keys()) cancelBubble(token);
      active?.abort();
      state = capture = paused = updateOrders = clearLogs = null;
      bridge?.close();
      root.replaceChildren();
    }
    footer.className = 'reader-footer';
    const usage = globalThis.FSFeedback?.mount({
      root, el, button, icon, config, authorized:cs.enabled && config.authorized===true && !offline,
      current:()=>state, dispatch:cmd=>bridge.dispatch(cmd),
      notify:message=>{ if (!stopped) feedback.textContent=message; }
    });
    if (usage) footer.append(usage.trigger);
    footer.append(el('span','reader-reminder','回复需人工核对并发送'),button('停止辅助',()=>{
      destroy();
      reset();
    }));
    root.replaceChildren(header,main,feedback,footer,tooltip);
    function render(snap) {
      // 恢复标记只针对上一版快照。漏掉中间版本时可能已换会话，不能沿用旧草稿。
      const data = snap.data;
      const consecutive = state && snap.version === state.version + 1;
      const restore = consecutive && (data?.status === 'ready' || data?.contextCounts) &&
        (data.resumed || data.sameSession || data.updated)
        ? (capture?.() ?? paused) : null;
      // 仅同一条来信可沿用已完成的结果。新来信只保留正在编辑的草稿和工具页签。
      const unchanged = data?.resumed && restore;
      paused = consecutive && data?.status === 'hidden' ? (capture?.() ?? paused) : null;
      capture = updateOrders = null;
      active?.abort();
      clearLogs = null;
      state = snap;
      usage?.changed();
      const scope = active = new AbortController();
      const current = () => !stopped && state === snap && !scope.signal.aborted;
      const tip = message => { if (current()) feedback.textContent = message; };
      tip('');
      hideTip();
      visitorHost.replaceChildren();
      main.replaceChildren();
      main.scrollTop = 0;
      if (!snap.data || snap.data.status === 'hidden') {
        main.append(el('p','notice',snap.data ? states.hidden : '页面已变更，请重新启用助手。'));
        return;
      }
      if (data.orderView?.source==='datacenter') usage?.showIssue(data.orderView.issue);
      async function verify() {
        if (!current()) return false;
        try {
          const check = await bridge.dispatch({type:'check',version:snap.version});
          if (current() && check?.ok) return true;
        } catch { /* 连接丢失时禁止使用旧内容 */ }
        tip('会话正在变化，请等待工作台更新后再试。');
        return false;
      }
      const ready = !data.manual && (data.status === 'ready' || !!data.contextCounts);
      let visitorScope;
      scope.signal.addEventListener('abort',()=>visitorScope?.abort(),{once:true});
      function renderVisitor() {
        if (!data.visitor || data.manual) return;
        visitorScope?.abort();
        visitorScope = new AbortController();
        visitorHost.replaceChildren();
        globalThis.FSVisitor?.mount({
          host:visitorHost,person:data.visitor,offline,view:data.orderView,el,button,signal:visitorScope.signal,
          watchLeave:bridge?.watchLeave,
          showOrders:ready && globalThis.FSOrders ? ()=>{
            if (!current()) return;
            showTab(4);
            tabs.querySelector('[data-index="4"]')?.focus({preventScroll:true});
          } : null
        });
      }
      renderVisitor();
      function profileControls(profile) {
        const section = el('div','profile-tools'), row = el('div','line');
        const status = el('div','profile-status');
        status.setAttribute('role','status');
        const warning = el('span','profile-warning',offline ? '仅限当前模拟会话' : '仅本会话 · 七鱼可能自动保存');
        let enabled = false;
        function sync(value) {
          enabled = value.enabled === true;
          toggle.setAttribute('aria-checked',String(enabled));
          warning.hidden = offline && !enabled;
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
            if (value.enabled === next) cs.record(next ? 'profile_on' : 'profile_off');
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
      // 暂不展示自动填资料整行，保留资料识别和手动填入回复。
      const profile = config.showAutoProfile === true && data.profile &&
        (ready || (!data.manual && data.status === 'waiting')) ?
        profileControls(data.profile) : null;
      function copy(reply,id='') {
        const b = iconButton('复制回复','copy',async () => {
          hideTip();
          if (!await verify() || !current() || !reply.isConnected) return;
          tip('');
          try {
            await navigator.clipboard.writeText(reply.textContent);
            if (!current()) return;
            cs.record(id==='' ? 'draft_copy' : 'copy',id);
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
      function insert(reply,id='') {
        const allowed = ready && data.canFill === true;
        const b = iconButton('填入输入框','insert',async ()=>{
          hideTip();
          if (!allowed || !current() || b.disabled || !reply.isConnected) return;
          b.disabled = true;
          try {
            if (!await verify() || !current() || !reply.isConnected) return;
            const value = await bridge.dispatch({type:'fillReply',version:snap.version,text:reply.textContent});
            if (!current()) return;
            if (value?.ok) cs.record(id==='' ? 'draft_insert' : 'insert',id);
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
      // 两个查看入口共用当前订单页的结果。日志不进入订单快照，也不跨会话保存。
      const logResults = new Map();
      async function loadLogs(orderNo,signal) {
        const denied = {error:'当前会话或订单已变化，请重新核对。'};
        const check = async ()=>{
          if (!current() || signal.aborted) return;
          const ref = await bridge.dispatch({type:'orderLogContext',version:snap.version,orderNo});
          if (current() && !signal.aborted && ref?.ok && ref.orderNo===orderNo) return ref;
        };
        const ref = await check();
        if (!ref) return denied;
        const key = JSON.stringify([ref.tenant,ref.session,orderNo]);
        const result = logResults.get(key) || await cs.orderLogs(ref,signal);
        const now = await check();
        if (!now || now.session!==ref.session || now.tenant!==ref.tenant) return denied;
        if (!result?.error && result?.orderNo===orderNo && Array.isArray(result.logs)) logResults.set(key,result);
        return result;
      }
      const createOrders = (expanded=false)=>globalThis.FSOrders?.create({offline,view:data.orderView,el,icon,expanded,
        loadLogs:!offline && config.authorized===true && cs.enabled ? loadLogs : undefined,
        refresh:offline || (config.authorized===true && cs.enabled) ? async ()=>{
          if (!current()) return;
          const response=await bridge.dispatch({type:'refreshOrders',version:snap.version});
          if (current()) return response;
        } : undefined,
        reviewIssue:usage?.reviewOrder,
        confirmEmail:async ()=>{
          if (!current()) return false;
          const confirmed = await bridge.dispatch({type:'confirmOrderEmail',version:snap.version});
          if (!current() || !confirmed?.ok) return false;
          cs.record('confirm_email');
          return true;
        }
      });
      // 订单查询只依赖已核实的会话资料。图片来信或暂无文字时也可以查看。
      let orders = (ready || data.orderView?.source === 'datacenter') && createOrders();
      clearLogs = ()=>{
        logResults.clear();
        orders?.clearLogs?.();
      };
      scope.signal.addEventListener('abort',clearLogs,{once:true});
      function refreshOrders(view) {
        if (!current() || !view || (!offline && view.source !== 'datacenter')) return false;
        clearLogs();
        const old = orders.root;
        const expanded = old.querySelector('.order-toggle')?.getAttribute('aria-expanded') === 'true';
        const open = old.querySelector('.order-card[open]')?.dataset.order;
        data.orderView = view;
        usage?.showIssue(view.issue);
        orders = createOrders(expanded);
        if (old.querySelector('.order-card') && (!open ||
            Array.from(orders.root.querySelectorAll('.order-card')).some(card=>!card.hidden && card.dataset.order===open))) {
          for (const card of orders.root.querySelectorAll('.order-card'))
            card.open = !card.hidden && card.dataset.order === open;
        }
        orders.root.hidden = old.hidden;
        old.replaceWith(orders.root);
        renderVisitor();
        return true;
      }
      const text = snap.data.text;
      if (!text && !ready) {
        if (profile) main.append(profile);
        if (orders) {
          main.append(orders.root);
          updateOrders = refreshOrders;
        }
        main.append(el('p','notice',states[snap.data.status] || states.unknown));
        return;
      }
      const tools = el('div','session-tools'), notices = el('div','session-notices');
      if (profile) tools.append(profile);
      else tools.hidden = true;
      const suggestions = el('section','suggestions'), draft = el('section','draft');
      const tabs = el('nav'), field = el('textarea'), result = el('div','output');
      const lang = el('select');
      lang.setAttribute('aria-label','译文语言');
      const langField = el('label','language-label','译文语言');
      for (const code of FSCS.languages) {
        const option = el('option','',labels.of(code));
        option.value = code;
        lang.append(option);
      }
      lang.value = restore?.language || 'en';
      langField.append(lang);
      let recommendation;
      tabs.setAttribute('aria-label','辅助工具');
      let selectedTab, shortcut;
      function showTab(index) {
        if (index !== 1 && !(index === 4 && orders)) index = 0;
        selectedTab = index;
        suggestions.hidden = index !== 0;
        draft.hidden = index !== 1;
        if (orders) {
          if (index !== 4) clearLogs();
          orders.root.hidden = index !== 4;
        }
        if (shortcut) shortcut.hidden = index === 4;
        tools.className = index === 4 ? 'session-tools order-context' : 'session-tools';
        for (const tab of tabs.children) tab.setAttribute('aria-pressed',String(tab.dataset.index === String(index)));
        main.scrollTop = 0;
      }
      function tab(label,index) {
        const b = button(label,()=>showTab(index));
        b.dataset.index = String(index);
        tabs.append(b);
      }
      function orderLabel() { return orders.count ? '订单 ' + orders.count : '订单'; }
      function orderShortcut() {
        shortcut?.remove();
        shortcut = null;
        if (orders.match) {
          shortcut = button('订单尾号 '+orders.match.slice(-4)+' 已置顶',()=>showTab(4),'order-shortcut');
          shortcut.setAttribute('aria-label','查看置顶订单，尾号 '+orders.match.slice(-4));
          shortcut.hidden = selectedTab === 4;
          notices.append(shortcut);
        }
      }
      if (orders) {
        tab(orderLabel(),4);
        orderShortcut();
        if (offline || data.orderView?.source === 'datacenter') updateOrders = view=>{
          const scroll = main.scrollTop;
          if (!refreshOrders(view)) return;
          tabs.querySelector('[data-index="4"]').textContent = orderLabel();
          orderShortcut();
          recommendation?.refresh(view);
          main.scrollTop = scroll;
        };
      }
      tab('推荐回复',0);
      tab('草稿翻译',1);
      showTab(restore?.tab ?? (orders ? 4 : 0));
      if (snap.data.updated) {
        const changed = el('span','updated','来信已更新');
        changed.setAttribute('role','status');
        notices.append(changed);
      }
      main.append(tabs,notices,tools,suggestions,draft);
      if (orders) main.append(orders.root);
      // 空串是普通草稿，null 是旧服务未提供归属编号的建议。改写即解除归属。
      let writing, completedDraft, draftId='';
      const draftOrigin = el('p','muted draft-origin');
      const convert = button('使用 MMOEXP 翻译',translate,'solid');
      const resetDraft = ()=>{
        writing?.abort();
        writing = completedDraft = null;
        convert.disabled = !cs.enabled;
        convert.textContent = '使用 MMOEXP 翻译';
        result.replaceChildren();
        hideTip();
      };
      scope.signal.addEventListener('abort',()=>writing?.abort(),{once:true});
      field.rows = 5;
      field.maxLength = 2000;
      field.autocomplete = 'off';
      field.placeholder = '输入或编辑草稿';
      field.setAttribute('aria-label','回复草稿');
      field.oninput = ()=>{
        resetDraft();
        draftId='';
        draftOrigin.textContent='';
      };
      lang.onchange = resetDraft;
      function showTranslation(answer) {
        completedDraft = answer;
        const output = el('p','foreign',answer);
        output.dir='auto';
        const line=el('div','line'),actions=el('div','actions');
        actions.append(copy(output,draftId),insert(output,draftId));
        line.append(el('span','muted','MMOEXP 译文'),actions);
        result.replaceChildren(line,output);
      }
      async function translate() {
        if (!current() || convert.disabled || !field.value.trim()) return tip('请填写要翻译的草稿。');
        const value = field.value.trim(),target=lang.value;
        resetDraft();
        const task = writing = new AbortController();
        convert.disabled=true;
        convert.textContent='正在翻译…';
        tip('');
        try {
          if (!await verify() || task.signal.aborted || !current()) return;
          const answer=await cs.translate(value,target,task.signal);
          if (!task.signal.aborted && current() && await verify() && !task.signal.aborted &&
              current() && field.value.trim()===value && lang.value===target) {
            showTranslation(answer);
            cs.record('draft_translate');
          }
        } catch (error) {
          if (!task.signal.aborted && current()) {
            result.replaceChildren(el('p','muted',error.message));
            usage?.showIssue(error.issue);
          }
        } finally {
          if (writing===task) {
            convert.disabled=false;
            convert.textContent='使用 MMOEXP 翻译';
          }
        }
      }
      convert.disabled=!cs.enabled;
      draft.append(langField,field,draftOrigin,convert,
        el('p','muted',cs.enabled?'点击翻译只提交这份草稿。请核对后再填入。':cs.unavailable),result);
      if (ready) {
        recommendation=cs.mount({el,button,icon,copy,insert,current,text,signal:scope.signal,view:data.orderView,
          onIssue:usage?.showIssue,
          language:data.visitor?.language,counts:data.contextCounts,
          context:options=>bridge.dispatch({type:'mmoContext',version:snap.version,...options}),
          edit:(value,target,id)=>{
            if (!current()) return;
            showTab(1);
            if (field.value.trim() && field.value!==value) return tip('已保留现有草稿，清空后可以带入建议。');
            resetDraft();
            field.value=value;
            draftId=id;
            if (target) lang.value=target;
            draftOrigin.textContent='来自 MMOEXP 推荐回复';
            field.focus();
            cs.record('draft',id);
          }});
        suggestions.append(recommendation.root);
      }
      capture = ()=>({draft:field.value,draftId,origin:draftOrigin.textContent,tab:selectedTab,language:lang.value,completedDraft});
      if (restore?.draft) {
        field.value=restore.draft;
        if (unchanged) draftId=restore.draftId;
        draftOrigin.textContent=data.sameSession || data.updated ? '本会话有更新，请核对草稿。' : restore.origin;
        if (unchanged?.completedDraft) showTranslation(unchanged.completedDraft);
      }
    }
    bridge = open(msg => {
      if (stopped) return;
      if (msg.type === 'dockFolded') return clearLogs?.();
      if (msg.type === 'bubbleCancel') return cancelBubble(msg.token);
      if (msg.type === 'bubbleTranslate') return translateBubble(msg).catch(()=>{});
      if (msg.type === 'orderUpdate' && state?.version === msg.version) return updateOrders?.(msg.view);
      if (msg.type !== 'snapshot' || (state && msg.version <= state.version)) return;
      render(msg);
      syncService();
    });
    return destroy;
  }
  globalThis.FSReadonly = {mount};
})();

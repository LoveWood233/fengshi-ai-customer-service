// 在扩展内部检索知识。已加载消息只用于本机判断，不交给回复或翻译服务。
(() => {
  'use strict';
  function create({el,button,icon,brief,library,text,enabled,setEnabled,read,current,edit,showLibrary,answered,limitGeneric,query=''}) {
    const toggle = button('',()=>{ setEnabled(!enabled()); refresh(); },'knowledge-toggle');
    const search = el('input','faq-search');
    search.type = 'search';
    search.value = query;
    search.autocomplete = 'off';
    search.placeholder = '搜索问题、关键词或题号';
    search.setAttribute('aria-label','搜索业务知识');
    const title = el('div','line');
    const status = el('p','muted');
    const results = el('div','faq-results');
    const intro = el('div','library-intro');
    title.append(el('b','','演示知识库'),toggle);
    intro.append(title,status);
    library.append(intro,search,results);
    let request = 0;
    function use(item) {
      return button('用作草稿',()=>edit(item.answer,item.id),'primary');
    }
    function entry(item,expanded) {
      const details = el('details','faq-item');
      const head = el('summary','');
      head.append(el('span','faq-id',item.id),el('span','',item.question));
      const body = el('div','faq-body');
      body.append(el('p','answer',item.answer),el('p','condition','适用 · ' + item.when),
        el('p','guard','核对 · ' + item.guard),use(item));
      details.append(head,body);
      details.open = expanded;
      return details;
    }
    function list() {
      const items = FSMmoexp.search(search.value);
      results.replaceChildren(...items.map(item=>entry(item,items.length===1)));
      if (!items.length) results.append(el('p','notice','没有对应条目，试试「优惠码」「退款」或题号。'));
    }
    search.oninput = list;
    function more(query='') {
      search.value = query;
      list();
      showLibrary();
    }
    function display(data) {
      const item = data.matches[0];
      const guarded = data.route === 'order' || data.route === 'human';
      limitGeneric(!!item || guarded);
      brief.className = 'business ' + (guarded ? 'review' : 'match');
      const row = el('div','line');
      const label = el('b','');
      label.append(icon(guarded ? 'shield':'book'), data.route === 'order' ? '需核单' :
        data.route === 'human' ? '建议人工核查' : '演示参考');
      row.append(label,button('查看知识库',()=>more(),'link'));
      brief.replaceChildren(row);
      if (data.topic) label.append(el('span','topic',data.topic));
      if (guarded) {
        brief.append(el('p','guard-copy',data.warning || '请先核实订单和用户授权，再答复客户。'));
        if (item) brief.append(button('相关参考 · '+item.id+'  '+item.question,()=>more(item.id),'related'));
      } else if (item) {
        const note = el('div','faq-mark');
        note.append(el('span','faq-id',item.id),item.exact ? '登记问法 · 中文参考' : '相关问题 · 请确认适用条件');
        const actions = el('div','line');
        actions.append(button('查看适用条件',()=>more(item.id),'link'),use(item));
        brief.append(note,el('p','answer',item.answer));
        if (data.warning) brief.append(el('p','condition',data.warning));
        brief.append(actions);
      } else if (data.warning) {
        brief.append(el('p','guard-copy',data.warning));
      } else {
        brief.replaceChildren();
      }
    }
    async function refresh() {
      const step = ++request;
      brief.replaceChildren();
      const active = enabled();
      toggle.textContent = active ? '暂停参考' : '启用参考';
      toggle.setAttribute('aria-pressed',String(active));
      status.textContent = active ?
        '17 条虚构问答，仅供练习。仅在本机分析当前页最近 8 条文字。' :
        '仅限模拟练习，不适用于真实客户。启用后在本次辅助期间使用本地知识库，不查询订单。';
      search.hidden = results.hidden = !active;
      if (!active) {
        limitGeneric(false);
        results.replaceChildren();
        search.value = '';
        return;
      }
      list();
      limitGeneric(true);
      if (answered) return;
      let view;
      if (read) {
        try { view = await read(); } catch { /* 页面不确定时仅允许手动查阅 */ }
        if (!current() || step !== request) return;
        if (!view?.ok || view.answered) {
          brief.className = 'business review';
          brief.append(el('p','guard-copy',view?.answered ? '客服已回复，请核对最新记录。' :
            '暂时无法核对当前会话，已暂停自动匹配。可在「业务知识」中手动检索。'));
          return;
        }
      }
      display(FSMmoexp.lookup(text,view?.messages || []));
    }
    refresh();
    return () => search.value;
  }
  globalThis.FSBusiness = {create};
})();

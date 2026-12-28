// 仅在扩展面板编辑规则。测试文本不读取当前来信，不保存或发送。
(() => {
  'use strict';
  function el(tag,cls='',text='') {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  }
  function button(text,handler,cls) {
    const node = el('button',cls,text);
    node.type = 'button';
    node.onclick = handler;
    return node;
  }

  async function open(trigger) {
    const root = trigger.closest('#fs-panel');
    if (!root || root.querySelector('.order-settings')) return;
    const dialog = el('dialog','order-settings');
    const title = el('h2','','订单号规则');
    title.id = 'order-settings-title';
    dialog.setAttribute('aria-labelledby',title.id);
    const head = el('div','line');
    const count = el('span','muted');
    head.append(title,count);
    const body = el('fieldset','order-editor');
    const list = el('div','order-rule-list');
    const add = button('添加规则',()=>{
      rows.push({pattern:'',enabled:true});
      renderRows(rows.length-1);
    },'primary');
    const reset = button('恢复默认',()=>{
      rows = FSOrderRules.defaults();
      renderRows(0);
    });
    const tools = el('div','line');
    tools.append(add,reset);
    const label = el('label','','测试文本');
    const sample = el('textarea','order-sample');
    sample.id = label.htmlFor = 'order-sample';
    sample.rows = 2;
    sample.maxLength = 2000;
    sample.placeholder = '输入虚构消息，实时预览匹配结果';
    sample.autocomplete = 'off';
    sample.spellcheck = false;
    const result = el('div','order-preview');
    result.setAttribute('role','status');
    const help = el('details');
    help.append(el('summary','','正则写法与资料填入'),
      el('p','','输入表达式本身，例如 ^FS-\\d{8}-\\d{3}$。可用字符类、分组、| 和数量词。'),
      el('p','','编号为 3–64 位英文字母、数字及中间的 - 或 _，至少含一位数字。8 位及以下纯数字或常见国内手机格式须有订单标签。'),
      el('p','','明确标注 Order ID 或订单号的旧格式仍可提取到客户资料。只有命中已启用规则的编号才用于匹配订单。'));
    body.append(el('p','muted','勾选启用。完整匹配任一规则即可识别，不区分大小写。'),
      list,tools,help,label,sample,result);
    const error = el('div','order-error');
    error.setAttribute('role','alert');
    const cancel = button('取消',()=>dialog.close());
    const save = button('保存',persist,'solid');
    const actions = el('div','line order-settings-actions');
    actions.append(el('span','muted','保存后在本浏览器生效'),cancel,save);
    dialog.append(head,body,error,actions);
    let rows, saving = false;
    dialog.oncancel = event=>{ if (saving) event.preventDefault(); };
    dialog.onclose = ()=>{
      sample.value = result.textContent = '';
      dialog.remove();
      if (trigger.isConnected) trigger.focus({preventScroll:true});
    };
    root.append(dialog);
    body.disabled = save.disabled = true;
    dialog.showModal();
    try {
      await FSOrderRules.ready;
      if (!dialog.open || !dialog.isConnected) return;
      rows = FSOrderRules.get();
      body.disabled = save.disabled = false;
      renderRows(0);
    } catch {
      error.textContent = '无法读取订单号规则，请重新打开助手。';
    }

    function renderRows(focusIndex) {
      list.replaceChildren();
      let focus;
      rows.forEach((row,index)=>{
        const name = '规则 '+(index+1);
        const item = el('div','order-rule');
        const enabled = el('input'), pattern = el('input');
        enabled.type = 'checkbox';
        enabled.checked = row.enabled;
        enabled.setAttribute('aria-label','启用'+name);
        enabled.onchange = ()=>{ row.enabled = enabled.checked; preview(); };
        pattern.type = 'text';
        pattern.value = row.pattern;
        pattern.autocomplete = 'off';
        pattern.spellcheck = false;
        pattern.placeholder = '^FS-\\d{8}-\\d{3}$';
        pattern.setAttribute('aria-label',name+' 正则表达式');
        pattern.oninput = ()=>{ row.pattern = pattern.value; preview(); };
        const remove = button('删除',()=>{
          rows.splice(index,1);
          renderRows(Math.min(index,rows.length-1));
        });
        remove.disabled = rows.length === 1;
        remove.setAttribute('aria-label','删除'+name);
        item.append(enabled,pattern,remove);
        list.append(item);
        if (focusIndex === index) focus = pattern;
      });
      add.disabled = rows.length >= FSOrderRules.limit;
      preview();
      focus?.focus();
    }
    function preview() {
      const active = rows.filter(row=>row.enabled).length;
      count.textContent = '已启用 '+active+' 项 · 最多 '+FSOrderRules.limit+' 项';
      result.textContent = error.textContent = '';
      try {
        const matcher = FSOrderRules.compile(rows);
        if (!active) result.textContent = '全部规则已停用。';
        else if (sample.value.trim()) {
          const hits = matcher.find(sample.value);
          result.textContent = hits.length ? '匹配到 '+hits.length+' 个编号\n'+hits.join('\n') : '未匹配到订单号。';
        }
        return true;
      } catch (err) {
        error.textContent = err.message;
        return false;
      }
    }
    sample.oninput = preview;
    async function persist() {
      if (saving || !preview()) return;
      saving = body.disabled = save.disabled = cancel.disabled = true;
      save.textContent = '保存中';
      try {
        await FSOrderRules.save(rows);
        dialog.close();
      } catch (err) {
        error.textContent = err.message || '保存失败，请重试。';
        saving = body.disabled = save.disabled = cancel.disabled = false;
        save.textContent = '保存';
        save.focus();
      }
    }
  }
  globalThis.FSOrderSettings = {open};
})();

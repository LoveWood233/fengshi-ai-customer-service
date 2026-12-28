// 只有页内助手可以创建此适配器。只操作指定表单内的控件，不触发按钮、键盘或提交事件。
(() => {
  'use strict';
  const labels = {
    mobile:/^(?:mobile(?: phone)?(?: number)?|手机号(?:码)?|手机|移动电话)$/i,
    phone:/^(?:phone(?: number)?|landline(?: number)?|telephone|固定电话|座机(?:号)?|电话(?:号码)?)$/i,
    email:/^(?:mail|e-?mail(?: address)?|邮箱|电子邮箱|电子邮件)$/i,
    order:/^(?:order(?: id| no\.?| number| #)|订单号|订单编号)$/i,
    notes:/^(?:visitor notes?|访客备注|客户备注|备注)$/i
  };
  const names = {mobile:'手机',phone:'电话',email:'邮箱',order:'订单号',notes:'访客备注'};
  const excluded = '.m-CreateForm,.m-service-record,.m-chat-session,.ant-modal,[role="dialog"]';
  const changed = '工作台已变化，未继续填入。请重新核对会话。';
  const openProfile = '请先在右侧打开「客户资料 / Client profile」，再启用自动填入。';
  function writable(node) {
    return node.isConnected && !node.disabled && !node.readOnly &&
      !node.closest(excluded+', [aria-disabled="true"],[aria-readonly="true"],[disabled]');
  }

  function assignInput(node, text) {
    const proto = node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    // 使用原生 setter，让受控表单收到 input 后同步，绝不模拟失焦或点击保存。
    Object.getOwnPropertyDescriptor(proto,'value').set.call(node,text);
    node.dispatchEvent(new Event('input',{bubbles:true}));
    return node.value === text;
  }

  function create({offline,one,visible,valid}) {
    function profile(context) {
      if (!context.id || !valid(context)) return null;
      const form = one(context.root,offline ? '[data-fs-profile-session]' :
        '.m-chat-helper .m-customer-profile .m-userInfo-personalInfo form.ant-form');
      if (!form || form.closest(excluded)) return null;
      if (offline && form.dataset.fsProfileSession !== context.id) return null;
      return form;
    }
    function inputs(form) {
      const fields = new Map();
      for (const node of form.querySelectorAll('input,textarea')) {
        if (!visible(node) || node.closest(excluded)) continue;
        if (node.tagName === 'INPUT' && !['text','tel','email'].includes(node.type)) continue;
        let key;
        if (offline) key = node.dataset.fsContact;
        else {
          const item = node.closest('.ant-form-item');
          const label = item?.querySelector('.ant-form-item-label label, label');
          const title = label?.textContent?.trim().replace(/[:：]$/,'').trim();
          key = Object.keys(labels).find(k=>labels[k].test(title||''));
          if (!key || (label.htmlFor && node.id && label.htmlFor !== node.id)) continue;
        }
        if (!Object.hasOwn(names,key)) continue;
        // 有多个相同字段时不猜测，也不能将已有值误判为「没有专栏」。
        fields.set(key,fields.has(key) ? null : node);
      }
      return fields;
    }
    function fillProfile(context, form) {
      if (!form || profile(context) !== form) return {fields:[],reason:openProfile};
      if (context.status !== 'ready') return {fields:[],reason:'正在等待访客文字来信。'};
      const values = FSContact.extract(context.text);
      const fields = inputs(form), notes = [], written = [];
      for (const key of ['phone','order']) {
        if (values[key] && !fields.has(key)) {
          notes.push(names[key]+'：'+values[key]);
          delete values[key];
        }
      }
      if (notes.length) values.notes = notes.join('\n');
      const planned = Object.entries(values);
      if (!planned.length) return {fields:[],reason:'这条来信没有可确定的联系方式或订单号。'};
      for (const [key,value] of planned) {
        if (profile(context) !== form) return {fields:written,reason:changed};
        const node = fields.get(key);
        if (!node || !writable(node) || !form.contains(node) || !visible(node) ||
            node === document.activeElement || node.value !== '' ||
            (node.maxLength >= 0 && value.length > node.maxLength)) continue;
        if (assignInput(node,value)) written.push(names[key]);
      }
      return {fields:written,reason:written.length < planned.length ? '已跳过非空、正在编辑或无法确定的字段。' : ''};
    }
    function fillReply(context, text) {
      if (typeof text !== 'string' || !text.trim() || text.length > 4000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
        return {error:'回复为空或过长，请手动核对。'};
      if (!context.id || (context.status !== 'ready' && !context.thread?.payload) || !valid(context)) return {error:changed};
      const editor = one(context.root,offline ? 'textarea[data-fs-reply]' :
        '.m-chat-pannel .m-chat-edotor-pannel .editwrap .quill .ql-editor[contenteditable="true"]');
      if (!editor || !writable(editor) || editor.closest('.m-chat-helper,.m-chat-pannel-list') ||
          (offline && editor.dataset.fsReplySession !== context.id))
        return {error:'未找到当前会话的可用回复框。'};
      const value = text.trim().replace(/\r\n?/g,'\n');
      if (offline) {
        if (editor.value.trim()) return {error:'输入框中已有草稿，请先处理已有内容。'};
        if (editor.maxLength >= 0 && value.length > editor.maxLength) return {error:'回复超出输入框长度。'};
        if (!assignInput(editor,value)) return {error:'请检查回复框中的内容。'};
        editor.focus({preventScroll:true});
        return {ok:true};
      }
      const blank = () => editor.classList.contains('ql-blank') && !editor.textContent.trim() &&
        !editor.querySelector('img,video,audio,iframe,object,[contenteditable="false"],.ql-mention');
      if (!blank()) return {error:'输入框中已有草稿，请先处理已有内容。'};
      editor.focus({preventScroll:true});
      if (!valid(context) || !editor.isConnected || document.activeElement !== editor || !blank()) return {error:changed};
      const selection = document.getSelection(), range = document.createRange();
      range.selectNodeContents(editor.firstElementChild || editor);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      // 只插入纯文本，由 Quill 的变更监听同步编辑器；不用粘贴板，不合成 Enter。
      if (!selection.anchorNode || !editor.contains(selection.anchorNode) || !valid(context) ||
          !document.execCommand('insertText',false,value) || !editor.textContent.trim())
        return {error:'浏览器未确认填入，请检查输入框或使用复制。'};
      return {ok:true};
    }
    return {profile,fillProfile,fillReply,openProfile};
  }
  globalThis.FSFields = {create};
})();

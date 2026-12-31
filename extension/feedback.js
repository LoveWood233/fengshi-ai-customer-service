// 面板与现场版后台共用校验。会话只在用户明确选择后读取，不写入浏览器存储。
(() => {
  'use strict';
  const size = text => Array.from(text).length;
  const maxText = 200;
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/;
  // 后台和面板都按固定错误码构造摘要。网关正文、异常详情和请求参数不能进入弹窗或反馈。
  const operations = {orders:'查询订单',recommend:'获取推荐回复',translate:'翻译',status:'检查服务版本',feedback:'提交使用反馈'};
  const descriptions = {
    invalid:'请求格式或长度不符合要求，请刷新工作台后重试。',
    not_found:'未找到插件接口，请联系管理员核对插件版本。',
    unauthorized:'插件授权未通过，请联系管理员核对插件授权和工作台站点。',
    sensitive:'内容可能含有敏感信息，请移除后重试或改为人工处理。',
    mismatch:'请求与当前会话不一致，请重新打开会话并核对客户信息。',
    expired:'会话已失效，请重新打开当前会话并核对订单。',
    conflict:'服务返回了冲突，未提供具体原因。请核对当前会话。',
    busy:'服务繁忙，请稍后重试。',
    auth:'订单服务授权未通过，请联系管理员核对查单权限。',
    network:'暂时无法连接订单服务，请稍后重新打开会话查单。',
    unavailable:'服务暂时不可用，请稍后重试。若仍失败，请联系管理员。',
    invalid_reply:'生成结果未通过校验，请重试或改为人工处理。',
    order_unavailable:'本次查单未成功，请重新打开会话并核对订单后再生成回复。',
    disconnected:'无法连接后台服务，请检查网络后重试。',
    timeout:'后台响应超时，请稍后重试。',
    invalid_response:'后台返回的数据格式异常，请稍后重试或联系管理员。',
    incompatible:'当前 MMOEXP 服务还不支持多轮推荐，请联系管理员更新服务。'
  };
  const specific = {
    orders:{
      invalid:'订单信息未通过校验，请核对邮箱和订单号后重新查单。',
      mismatch:'无法确认订单归属，请核对当前客户的邮箱和订单号。',
      busy:'查单服务繁忙，请稍后重新打开会话查单。'
    },
    recommend:{
      invalid:'推荐请求不完整或内容过长，请刷新工作台后重新生成。',
      invalid_reply:'推荐回复未通过校验，请重新生成或手动回复。',
      unavailable:'暂时无法生成推荐回复，请稍后重试或手动回复。'
    },
    translate:{
      invalid:'翻译请求无效，请检查文本长度和目标语言。',
      invalid_reply:'译文未通过校验，请分段重试或手动翻译。',
      unavailable:'翻译服务暂时不可用，请稍后重试或手动翻译。'
    },
    feedback:{
      invalid:'请填写不超过 200 字的反馈，并检查附带的会话内容。',
      busy:'反馈服务繁忙，请保留反馈内容，稍后重新提交。',
      unavailable:'暂时无法保存反馈，请保留反馈内容，稍后重新提交。'
    }
  };
  // 后台和面板分别核对操作、错误码和原因。只显示本地文案，不信任服务返回的任意字符串。
  const conflicts = {
    'orders/mismatch': {
      session_email:'本次邮箱与首次查单时的邮箱不同。请核对当前访客的客户资料。',
      row_invalid:'订单列表中有无法识别的记录。请将诊断信息交给管理员核对中台返回格式。',
      email_mismatch:'返回的订单中有邮箱缺失或与查询邮箱不一致的记录。请核对下单邮箱。',
      number_invalid:'有订单的单号缺失或不符合服务端规则。请联系管理员核对单号格式。',
      id_type:'订单内部 ID 是数字字符串，服务要求整数。请联系管理员核对接口格式。',
      id_invalid:'订单内部 ID 缺失或无效。请联系管理员核对订单数据。',
      id_duplicate:'订单列表中有重复的内部 ID。请联系管理员核对重复记录。',
      number_duplicate:'订单列表中有重复的订单号。请联系管理员核对重复记录。'
    },
    'recommend/mismatch': {
      context_mismatch:'当前推荐使用的订单信息与服务端会话不一致。请重新核对订单。',
      message_conflict:'同一消息的内容或坐席已变化。请确认当前会话和最新消息。',
      order_hint:'推荐所引用的订单不在服务端的订单列表中。请重新核对订单。'
    },
    'recommend/expired': {
      session_expired:'服务端找不到当前查单会话。请保存草稿，刷新工作台后重新核对订单。',
      turn_limit:'本次会话已达到服务端的推荐次数上限。请先人工处理。'
    }
  };
  function issue({action,code,status,request_id,message,reason}) {
    if (typeof action!=='string' || !Object.hasOwn(operations,action)) return null;
    if (typeof code!=='string' || !Object.hasOwn(descriptions,code)) code='unavailable';
    if (!Number.isInteger(status) || status<100 || status>599) status=0;
    if (typeof request_id!=='string' || !uuid.test(request_id) || !/[89ab]/.test(request_id[19]))
      request_id=crypto.randomUUID();
    const base={action,code,status,request_id};
    if (status===409) {
      const known=conflicts[action+'/'+code];
      if (known && typeof reason==='string' && Object.hasOwn(known,reason))
        return {...base,reason,message:known[reason]};
      if (action==='orders' && code==='mismatch')
        return {...base,message:'无法确认订单归属。服务未提供具体原因，请核对当前访客和下单邮箱。'};
      if (action==='recommend' && code==='mismatch')
        return {...base,message:'推荐与当前会话不一致。服务未提供具体原因，请核对最新消息和订单。'};
      return {...base,message:code==='expired' ? '会话已失效。服务未提供具体原因，请保存草稿后刷新工作台。' : descriptions.conflict};
    }
    const fallback=specific[action]?.[code] || descriptions[code];
    // 同一错误码可能来自公共网关或具体业务处理器，只接受这两种固定文案。
    return {...base,message:message===descriptions[code] ? message : fallback};
  }
  const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/u;
  const sensitive = /(?:\b(?:password|passwd|pwd|otp|cvv|pin|2fa|token|secret|bearer|authorization|api[ _-]?key|verification code|backup code)\b|密码|口令|验证码|校验码|备用码|密钥|私钥|令牌|-----BEGIN|(?:sk-|ghp_|csae_)[\w-]{10,})/i;
  function privateNote(text) {
    const value=text.normalize('NFKC');
    if (globalThis.FSOrderRules && FSOrderRules.redact(value)!==value) return true;
    return /[^\s@]+@[^\s@]+\.[^\s@]+|https?:\/\/|D\d{18}|(?:\+?\d[ ().-]*){7,}\d/i.test(value) ||
      /(?:password|passwd|token|otp|secret|api[ _-]?key|备[用份]码|密码|口令|验证码|密钥)\s*(?:是|为|[:=]|\bis\b)\s*\S+/i.test(value);
  }
  function redact(text) {
    if (sensitive.test(text.normalize('NFKC')) || controls.test(text)) return '[已隐藏敏感消息]';
    const plain=text.replace(/https?:\/\/[^\s<>]+/gi,'[链接]');
    const clean=/[@＠]/.test(plain) ? plain.replace(/[^\s@＠]+[@＠][^\s@＠]+/gu,'[邮箱]') : plain;
    return (globalThis.FSOrderRules?.redact(clean) ?? clean)
      .replace(/D[0-9]{18}/gi,'[订单号]')
      .replace(/(?:\+?\d[ \-().]*){7,}\d|\d{4,}/g,'[编号]')
      .replace(/[a-z0-9_-]{32,}/gi,'[已隐藏]');
  }
  const bytes = obj=>new TextEncoder().encode(JSON.stringify(obj)).length;
  function validText(text) {
    return typeof text==='string' && !!text.trim() && !controls.test(text) && size(text)<=maxText;
  }
  function validMessage(row) {
    return row && Object.keys(row).length===2 && ['visitor','staff'].includes(row.role) &&
      typeof row.text==='string' && !!row.text.trim() && size(row.text)<=2000 && !controls.test(row.text);
  }
  // 反向选择最近的完整消息，为 16 KiB 网关限制留出反馈正文和请求字段的空间。
  function preview(value) {
    if (!value?.ok || !Array.isArray(value.messages) || !value.messages.length) return null;
    let remaining=14000;
    const messages=[];
    for (let i=value.messages.length-1; i>=0 && messages.length<300; i--) {
      const row=value.messages[i];
      if (!validMessage(row)) return null;
      const entry={role:row.role,text:Array.from(redact(row.text)).slice(0,2000).join('')};
      remaining-=bytes(entry)+1;
      if (remaining<0) break;
      messages.push(entry);
    }
    if (!messages.length) return null;
    return {messages:messages.reverse(),clipped:!!value.clipped || messages.length<value.messages.length};
  }
  function payload({feedback_id,text,messages}) {
    if (typeof feedback_id!=='string' || !uuid.test(feedback_id) || !validText(text) || privateNote(text)) return null;
    const body={feedback_id,text:text.trim()};
    if (messages!==undefined) {
      if (!Array.isArray(messages) || !messages.length || messages.length>300 ||
          !messages.every(row=>validMessage(row) && redact(row.text)===row.text)) return null;
      body.messages=messages.map(({role,text})=>({role,text}));
    }
    return bytes(body)<=16384 ? body : null;
  }
  function mount({root,el,button,icon,config,authorized,current,dispatch,notify}) {
    let dialog, refresh, dispose;
    async function submitFeedback(body) {
      return chrome.runtime.sendMessage({
        type:'mmoexp',action:'feedback',requestId:crypto.randomUUID(),offline:false,...body,
        ...(Number.isInteger(config.tabId) ? {tabId:config.tabId} : {})
      });
    }
    const seen = new Set(), pending = new Map();
    let activeIssue;
    function showIssue(value,reopen=false) {
      if (!authorized || !value) return;
      const info=issue(value);
      if (!info || (!reopen && seen.has(info.request_id))) return;
      seen.add(info.request_id);
      if (seen.size>128) seen.delete(seen.values().next().value);
      // 同一查单结果会随会话快照重复发送。并发失败按功能只保留最新一条。
      pending.set(info.action,info);
      nextIssue();
    }
    function nextIssue() {
      if (activeIssue || !pending.size) return;
      const {action,code,status,request_id:id,message,reason}=pending.values().next().value;
      pending.delete(action);
      const sheet=activeIssue=el('dialog','usage-dialog issue-dialog');
      sheet.setAttribute('aria-labelledby','issue-title');
      sheet.setAttribute('aria-describedby','issue-message');
      const head=el('div','usage-head'), mark=el('span','usage-mark','!');
      const title=el('h2','',operations[action]+'失败');
      title.id='issue-title';
      head.append(mark,title);
      const body=el('div','usage-body'), description=el('p','issue-message',message);
      description.id='issue-message';
      const fault=(status ? 'HTTP '+status+' · '+code : code)+(reason ? ' · '+reason : '');
      const ref='编号 '+id.slice(0,4)+'·'+id.slice(4,8);
      const detail=el('p','issue-code');
      detail.append(el('span','',fault),el('span','issue-ref',ref));
      const note=el('p','usage-status');
      note.setAttribute('role','status');
      body.append(description);
      if (status===409 && action==='orders')
        body.append(el('p','usage-info issue-retry','切换会话不会重新查单。如需重查，请先保存草稿，再刷新工作台。'));
      body.append(detail);
      let summary='【请求报错】'+title.textContent+'\n'+message+'\n'+fault+' · '+ref;
      if (status===409) {
        const version=globalThis.chrome?.runtime?.getManifest?.()?.version;
        if (typeof version==='string' && /^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(version)) {
          detail.append(el('span','','插件 '+version));
          summary+=' · 插件 '+version;
        }
        const copy=button('复制诊断',async()=>{
          try {
            await navigator.clipboard.writeText(summary);
            note.textContent='已复制诊断信息，未提交反馈。';
          } catch {
            note.textContent='无法写入剪贴板，请手动复制上方的错误信息。';
          }
        },'issue-copy');
        head.append(copy);
      }
      body.append(el('p','usage-info','反馈仅提交上述错误信息，不附带会话或客户资料。'),note);
      const actions=el('div','usage-actions');
      const close=button('关闭',()=>sheet.close()), report=button('反馈问题',send,'solid');
      actions.append(close,report);
      sheet.append(head,body,actions);
      // 完整请求编号作为现有反馈主键。网络中断后重试也不会产生两条记录。
      const data=payload({feedback_id:id,text:summary});
      async function send() {
        if (report.disabled || activeIssue!==sheet || !sheet.open) return;
        report.disabled=true;
        report.textContent='提交中…';
        note.textContent='';
        try {
          if (!data) throw Error();
          const result=await submitFeedback(data);
          if (activeIssue!==sheet || !sheet.open) return;
          if (result?.ok===true) {
            sheet.close();
            notify('问题已提交，可在使用反馈中查看。');
            return;
          }
          note.textContent='反馈未提交。'+(result?.issue && issue(result.issue)?.message || '请稍后重试。');
        } catch {
          note.textContent='未能确认提交结果，请检查连接后重试。';
        } finally {
          report.disabled=false;
          report.textContent='反馈问题';
        }
      }
      sheet.onclose=()=>{
        sheet.remove();
        if (activeIssue===sheet) { activeIssue=null; nextIssue(); }
      };
      root.append(sheet);
      sheet.showModal();
      close.focus();
    }
    const trigger=button('使用反馈',open,'usage-trigger');
    trigger.prepend(icon('chat'));
    trigger.setAttribute('aria-haspopup','dialog');
    function open() {
      if (dialog) return;
      const sheet=dialog=el('dialog','usage-dialog');
      sheet.setAttribute('aria-labelledby','usage-title');
      const title=el('h2','','使用反馈');
      title.id='usage-title';
      const mark=el('span','usage-mark');
      mark.append(icon('chat'));
      const head=el('div','usage-head');
      head.append(mark,title);
      const label=el('label','usage-label','遇到了什么问题，或希望改进什么？');
      const input=el('textarea','usage-text');
      input.id='usage-note';
      input.rows=5;
      input.autocomplete='off';
      input.placeholder='例如，切换会话后，推荐回复没有及时更新。';
      input.setAttribute('aria-describedby','usage-limit');
      label.htmlFor=input.id;
      const hint=el('div','usage-limit'), count=el('span','usage-count');
      hint.id='usage-limit';
      hint.append(el('span','','请勿填写密码、验证码或个人信息'),count);
      const attach=el('input'), option=el('label','usage-option');
      attach.type='checkbox';
      option.append(attach,el('span','','附带当前会话记录'));
      const info=el('p','usage-info'), history=el('div','usage-history');
      history.hidden=true;
      history.tabIndex=0;
      history.setAttribute('aria-label','待提交的会话记录');
      const status=el('p','usage-status');
      status.setAttribute('role','status');
      const cancel=button('取消',()=>sheet.close()), submit=button('提交反馈',send,'solid');
      const actions=el('div','usage-actions');
      actions.append(cancel,submit);
      const body=el('div','usage-body');
      body.append(label,input,hint,option,info,history,status);
      sheet.append(head,body,actions);
      let busy=false, reading=false, serial=0, selected=null, requestId, ticket;
      function sync() {
        const canAttach=authorized && ['ready','waiting'].includes(current()?.data?.status);
        attach.disabled=busy || !canAttach;
        input.disabled=busy;
        cancel.disabled=busy;
        count.textContent=size(input.value)+' / '+maxText;
        submit.disabled=busy || !authorized || reading || !validText(input.value) || (attach.checked && !selected);
        submit.textContent=busy ? '提交中…' : '提交反馈';
        if (!attach.checked) info.textContent=!authorized ? '请在已授权的七鱼现场工作台提交反馈。' :
          canAttach ? '可选。勾选后可预览已加载的双向文字，提交给插件维护人员。' :
            '未检测到可用会话，可以单独提交反馈。';
      }
      function clearAttachment(message='') {
        serial++;
        selected=null;
        ticket=null;
        reading=attach.checked=false;
        requestId=null;
        history.hidden=true;
        history.replaceChildren();
        status.textContent=message;
        sync();
      }
      refresh=()=>{
        if (attach.checked && current()!==ticket) clearAttachment('会话已更新，请重新勾选并核对记录。');
        else sync();
      };
      function edit() {
        const chars=Array.from(input.value);
        if (chars.length>maxText) input.value=chars.slice(0,maxText).join('');
        status.textContent=chars.length>maxText ? '最多输入 200 字，超出部分未保留。' : '';
        requestId=null;
        sync();
      }
      input.oninput=e=>{ if (!e.isComposing) edit(); };
      input.oncompositionend=edit;
      async function read(snap) {
        if (!snap || snap!==current()) return null;
        try { return preview(await dispatch({type:'feedbackHistory',version:snap.version})); }
        catch { return null; }
      }
      attach.onchange=async ()=>{
        if (!attach.checked) return clearAttachment();
        const turn=++serial;
        ticket=current();
        reading=true;
        requestId=null;
        status.textContent='';
        info.textContent='正在核对当前会话…';
        sync();
        const result=await read(ticket);
        if (turn!==serial || dialog!==sheet) return;
        if (!result || current()!==ticket)
          return clearAttachment('没有可核实的会话文字。可以重试或仅提交反馈。');
        selected=result;
        reading=false;
        info.textContent=(result.clipped ? '记录较长或有省略，已选最近 ' : '已选 ')+result.messages.length+
          ' 条。仅附带下方预览，请核对是否含有隐私信息。';
        for (const row of result.messages) {
          const line=el('p','usage-row');
          line.append(el('b','',row.role==='visitor'?'客户':'客服'),el('span','',row.text));
          history.append(line);
        }
        history.hidden=false;
        sync();
      };
      async function send() {
        if (submit.disabled || busy || !validText(input.value)) return;
        if (privateNote(input.value)) {
          status.textContent='请移除反馈中的联系方式、编号、链接或凭据后再提交。';
          input.focus();
          return;
        }
        busy=true;
        const turn=serial, attachment=selected;
        sync();
        status.textContent='';
        try {
          if (attach.checked) {
            const check=await read(ticket);
            if (turn!==serial || dialog!==sheet) return;
            if (!attachment || ticket!==current() || !check || JSON.stringify(check)!==JSON.stringify(attachment))
              return clearAttachment('会话记录已变化，本次未提交。请重新勾选并核对。');
          }
          requestId ||= crypto.randomUUID();
          const body=payload({feedback_id:requestId,text:input.value,messages:attachment?.messages});
          if (!body) throw Error();
          const response=await submitFeedback(body);
          if (dialog!==sheet) return;
          if (response?.ok!==true) {
            status.textContent=response?.error || '反馈未提交，请稍后重试。';
            showIssue(response?.issue);
            return;
          }
          sheet.close();
          notify('反馈已提交，感谢你的建议。');
        } catch {
          status.textContent='未能确认提交结果。请保留当前内容并重试。';
        } finally {
          busy=false;
          if (dialog===sheet) sync();
        }
      }
      dispose=()=>{
        serial++;
        sheet.remove();
        dialog=dispose=refresh=null;
      };
      sheet.oncancel=e=>{ if (busy) e.preventDefault(); };
      sheet.onclose=dispose;
      root.append(sheet);
      sync();
      sheet.showModal();
      input.focus();
    }
    return {trigger,showIssue,reviewOrder:authorized ? value=>showIssue(value,true) : null,changed:()=>{
      const data=current()?.data;
      if (!data?.sameSession && !data?.resumed && !data?.updated) pending.clear();
      refresh?.();
    },destroy:()=>{
      pending.clear();
      activeIssue?.remove();
      activeIssue=null;
      dispose?.();
    }};
  }
  globalThis.FSFeedback={mount,payload,issue};
})();

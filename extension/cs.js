// 只在坐席点击后请求 MMOEXP。会话和消息再次核实后才显示建议。
(() => {
  'use strict';
  // 客户语言与草稿翻译共用 MMOEXP 支持的目标语言。
  const languages = ['en','zh','ja','vi','ko','fr','es','de','pt','it','th','id','ar','ru','tr','nl','pl'];
  const names = new Intl.DisplayNames(['zh-Hans'],{type:'language'});
  const english = new Intl.DisplayNames(['en'],{type:'language'});
  function languageCode(value) {
    if (typeof value !== 'string') return '';
    const name = value.normalize('NFKC').trim().toLowerCase().replace(/_/g,'-').replace(/\s*\(.*\)$/,'');
    const base = name.split('-')[0];
    if (languages.includes(base) && /^[a-z]{2}(?:-[a-z0-9]{2,8})*$/.test(name)) return base;
    if (['简体中文','繁体中文','简体','繁体','汉语','中文'].includes(name)) return 'zh';
    return languages.find(c=>[names.of(c),names.of(c).replace(/语$/,'文'),english.of(c).toLowerCase()].includes(name)) || '';
  }
  async function detectLanguage(text) {
    // 在浏览器内识别，不把来信或访客资料作为翻译参数。纯单号、网址和邮箱不猜语言。
    const sample = text.replace(/\[(?:已隐藏敏感消息|已隐藏|邮箱|订单号|链接|地址|身份信息|编号)\]/g,' ')
      .replace(/https?:\/\/\S+|\S+@\S+|\b[A-Z0-9_-]*\d[A-Z0-9_-]*\b/gi,' ').trim();
    if (!/\p{L}/u.test(sample)) return '';
    if (/[\u3041-\u3096\u30a1-\u30fa]/u.test(sample)) return 'ja';
    if (/\p{Script=Hangul}/u.test(sample)) return 'ko';
    if (/\p{Script=Han}/u.test(sample)) return 'zh';
    if (/\p{Script=Thai}/u.test(sample)) return 'th';
    try {
      const result = await globalThis.chrome?.i18n?.detectLanguage?.(sample);
      const best = result?.languages?.[0];
      if (best?.language && best.language !== 'und' && best.percentage >= 80 &&
          (result.isReliable || sample.length >= 16)) return languageCode(best.language);
    } catch { /* 浏览器无法识别时仍可由坐席选语言。 */ }
    if (/\b(?:hola|gracias|mi pedido)\b/i.test(sample)) return 'es';
    if (/\b(?:bonjour|merci|ma commande)\b/i.test(sample)) return 'fr';
    if (/\b(?:danke|meine bestellung|guten tag)\b/i.test(sample)) return 'de';
    if (/\b(?:ciao|grazie|mio ordine)\b/i.test(sample)) return 'it';
    if (/\b(?:obrigad[oa]|meu pedido)\b/i.test(sample)) return 'pt';
    if (/(?:xin chào|cảm ơn|đơn hàng)/iu.test(sample)) return 'vi';
    if (/\b(?:where|please|hello|thanks|thank you|my order|could you|can you|how long|order (?:id|number))\b/i.test(sample))
      return 'en';
    return '';
  }
  function create(offline,config={}) {
    // 仅在当前面板内按会话记忆语种，纯订单号可以沿用此前识别的语言。
    const chosen = new Map(), detected = new Map();
    // 只在面板内短暂保留已生成的建议和译文。索引为请求摘要，不保存客户正文。
    const replies = new Map();
    const field = globalThis.chrome?.runtime?.getManifest?.().background?.service_worker === 'site-worker.js';
    const enabled = field && config.authorized !== false;
    const reporting = enabled && config.authorized === true && !offline;
    // 事件不携带消息、邮箱、订单或会话。失败不影响坐席当前操作。
    function record(event,id='') {
      if (!reporting || id===null) return;
      try {
        chrome.runtime.sendMessage({type:'mmoexp',offline:false,requestId:crypto.randomUUID(),
          action:'event',event,recommendation_id:id,
          ...(Number.isInteger(config.tabId) ? {tabId:config.tabId} : {})}).catch(()=>{});
      } catch { /* 扩展重载或后台已断开 */ }
    }
    const unavailable = field ? '此工作台未绑定 MMOEXP，无法查单、获取推荐或翻译。' : '请加载已授权的 MMOEXP 现场版。';
    async function request(input,signal) {
      if (!enabled) throw Error(unavailable);
      signal.throwIfAborted();
      const requestId = crypto.randomUUID();
      const cancel = ()=>{
        try { chrome.runtime.sendMessage({type:'mmoexpCancel',requestId}).catch(()=>{}); }
        catch { /* 扩展可能已重新加载 */ }
      };
      signal.addEventListener('abort',cancel,{once:true});
      let result;
      try {
        result = await chrome.runtime.sendMessage({type:'mmoexp',offline,requestId,...input,
          ...(Number.isInteger(config.tabId) ? {tabId:config.tabId} : {})});
      } catch {
        signal.throwIfAborted();
        const error=Error('MMOEXP 后台连接已断开，请重新启用助手。');
        error.issue=globalThis.FSFeedback?.issue?.({action:input.action,code:'disconnected'});
        throw error;
      }
      finally { signal.removeEventListener('abort',cancel); }
      signal.throwIfAborted();
      if (!result || result.error) {
        const error=Error(result?.error || 'MMOEXP 未返回结果。');
        error.issue=result ? result.issue : globalThis.FSFeedback?.issue?.({action:input.action,code:'invalid_response'});
        throw error;
      }
      return result;
    }
    async function translate(text,target,signal) {
      return (await request({action:'translate',text,target},signal)).text;
    }
    async function orderLogs({session,tenant,orderNo},signal) {
      if (!enabled || offline || config.authorized !== true) return {error:unavailable};
      try {
        return await request({action:'order-logs',session,tenant,orderNo},signal);
      } catch (err) {
        signal.throwIfAborted();
        return {error:err.message};
      }
    }
    function mount({el,button,icon,copy,insert,context,current,signal,text,edit,view,language,counts,onIssue}) {
      const box=el('section','cs-service'), head=el('div','line'), title=el('b','','MMOEXP 推荐回复');
      title.prepend(icon('chat'));
      const note=el('p','cs-note'), status=el('p','cs-status'), result=el('div','cs-result');
      status.setAttribute('role','status');
      const ask=button('获取推荐回复',run,'solid');
      const quota=el('span','cs-quota');
      quota.setAttribute('aria-live','polite');
      head.append(title,quota);
      box.append(head,note,ask,status,result);
      let coverage, reference;
      if (counts) {
        const parts=[counts.incoming===0 ? (counts.history ? '主动跟进' : '主动问候') :
          counts.incoming>1 ? '合并 '+counts.incoming+' 条来信' : '1 条来信'];
        if (counts.history) parts.push(counts.history+' 条对话');
        if (counts.summary) parts.push(counts.summary+' 条早期摘录');
        reference=parts.join(' · ');
        coverage=el('p','cs-context','点击后提交脱敏内容 · '+reference);
        box.insertBefore(coverage,ask);
      }
      let busy=false, used=counts?.used || 0, displayed;
      const limit=counts?.limit || 3;
      signal.addEventListener('abort',()=>displayed?.abort(),{once:true});
      function update(value) {
        const exhausted=used>=limit;
        ask.disabled=!enabled || !!value?.conflict || busy || exhausted;
        ask.textContent=busy ? '正在生成…' : exhausted ? '本轮已生成 '+limit+' 次' :
          used ? '重新生成' : '获取推荐回复';
        quota.textContent=enabled ? '本轮剩余 '+(limit-used)+' / '+limit+' 次' : '';
        note.textContent=!enabled ? unavailable : value?.conflict ? '客户身份信息不一致，请重新核对。' :
          exhausted ? '客户或客服有新发言后，可再次生成。' : offline ?
          '离线样本 · 点击后在线生成并按客户语言翻译，不查询真实订单。' :
          value?.verified && value.orders.length ? '结合已核对的订单生成建议，并按客户语言翻译。' :
          value?.pending ? '订单核对中，现在生成只参考对话。' :
          value?.candidate ? '现在生成只参考对话。如需关联订单，请在订单页核对邮箱。' :
          '未关联订单，本次只参考对话。';
      }
      function refresh(value) {
        if (value?.refreshing && displayed && result.querySelector('.cs-original')) {
          // 旧建议可能引用刷新前的状态。保留坐席手写草稿和本轮次数，只清除旧建议。
          displayed.abort();
          displayed=null;
          result.replaceChildren();
          status.textContent='订单已重新查询，请核对最新状态后再生成建议。';
        }
        view=value;
        update(value);
      }
      update(view);
      function sameMessage(now,ref) {
        return now?.ok && now.session===ref.session && now.messageId===ref.messageId &&
          now.tenant===ref.tenant && now.text===text && now.context===ref.context &&
          JSON.stringify(now.prepared)===JSON.stringify(ref.prepared);
      }
      function showReply({value,target,source,translations},ref,restored=false) {
        displayed?.abort();
        displayed=new AbortController();
        const signal=displayed.signal;
        if (coverage) coverage.textContent='已使用脱敏内容 · '+reference;
        const id=typeof value.recommendation_id==='string' && /^[a-f0-9]{32}$/.test(value.recommendation_id)
          ? value.recommendation_id : null;
        const actionsFor = (node,code)=>{
          const actions = el('div','actions');
          actions.append(copy(node,id),button('用作草稿',()=>{
            if (current() && node.isConnected) edit(node.textContent,code || picker.value,id);
          }),insert(node,id));
          return actions;
        };
        const line=el('div','line'), reply=el('p','foreign cs-original',value.reply);
        reply.dir='auto';
        const section=el('section','cs-translation'), picker=el('select'), output=el('div','cs-translation-body');
        picker.setAttribute('aria-label','客户语言');
        if (!target) {
          const empty=el('option','','选择语言');
          empty.value='';
          empty.disabled=true;
          picker.append(empty);
        }
        for (const code of languages) {
          const option=el('option','',names.of(code));
          option.value=code;
          picker.append(option);
        }
        picker.value=target;
        const label=el('label','cs-language','客户语言');
        label.append(picker);
        const progress=el('p','cs-progress');
        progress.setAttribute('role','status');
        section.append(label,progress,output);
        line.append(el('b','',value.source==='datacenter' ? '已关联中台订单' :
          value.count>1 ? '多笔订单 · 需确认' : '未引用订单'),actionsFor(reply));
        result.replaceChildren(line,reply,section,el('p','cs-caution','请核实订单、发货和退款信息，确认后手动发送。'));
        // 切到其他工具页时返回的建议，等原文首次进入可见区域再计一次。
        if (!restored && reporting && id && typeof IntersectionObserver==='function') {
          let seen=false, visible=false;
          const shown=()=>{
            if (seen || !visible || document.hidden || !current() || signal.aborted ||
                !reply.isConnected || !reply.getClientRects().length || reply.closest('[hidden]')) return;
            seen=true;
            observer.disconnect();
            document.removeEventListener('visibilitychange',shown);
            record('shown',id);
          };
          const observer=new IntersectionObserver(entries=>{
            const entry=entries.at(-1);
            visible=entry.isIntersecting && entry.intersectionRatio>0;
            shown();
          },{threshold:0.001});
          observer.observe(reply);
          document.addEventListener('visibilitychange',shown,{signal});
          signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
        }
        let task;
        signal.addEventListener('abort',()=>task?.abort(),{once:true});
        async function renderTranslation() {
          if (!current() || signal.aborted) return;
          task?.abort();
          const job=task=new AbortController(), code=picker.value;
          const valid=()=>current() && !signal.aborted && !job.signal.aborted && task===job;
          output.replaceChildren();
          if (!code) {
            progress.textContent='未能识别客户语言，请选择译文语言。';
            return;
          }
          if (code===source) {
            progress.textContent='推荐原文已是'+names.of(code)+'。';
            return;
          }
          progress.textContent='正在翻译为'+names.of(code)+'…';
          async function check() {
            const now=await context({chatOnly:ref.context==='unlinked'});
            if (!valid()) return false;
            if (sameMessage(now,ref)) return true;
            result.replaceChildren();
            status.textContent='会话或来信已变化，已丢弃旧建议。';
            return false;
          }
          try {
            if (!await check() || !valid()) return;
            let answer=translations.get(code);
            if (!answer) {
              answer=await translate(value.reply,code,job.signal);
              if (!valid() || !await check() || !valid()) return;
              if (typeof answer !== 'string' || !answer.trim()) throw Error('未收到译文。');
              translations.set(code,answer);
            }
            if (answer.trim()===value.reply.trim()) {
              progress.textContent='译文与推荐原文相同，请核对客户语言。';
              return;
            }
            progress.textContent='';
            const translated=el('p','foreign cs-translated',answer);
            translated.dir='auto';
            translated.lang=code;
            output.append(translated,actionsFor(translated,code));
          } catch (error) {
            if (!valid()) return;
            progress.textContent='翻译失败，'+(error.message || '请稍后重试。');
            onIssue?.(error.issue);
            output.append(button('重试翻译',renderTranslation,'cs-retry'));
          }
        }
        picker.onchange=()=>{
          if (!current() || !languages.includes(picker.value)) return;
          chosen.set(ref.session,picker.value);
          renderTranslation();
        };
        // 切回会话不自动请求翻译，也不重复上报展示。
        if (restored && target && target!==source && !translations.has(target))
          output.append(button('翻译建议',renderTranslation,'cs-retry'));
        else renderTranslation();
      }
      async function requestKey(ref,attempt) {
        // 同一次失败重试复用幂等键。只有成功后人工重新生成才切换到下一个序号。
        const key=JSON.stringify([ref.session,ref.messageId,ref.context,ref.prepared || {text},attempt]);
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
        return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      }
      async function restoreReply() {
        const ref=await context();
        if (!current() || !ref?.ok || ref.text!==text || ref.used!==used) return;
        const cached=replies.get(await requestKey(ref,used));
        if (!cached || !current() || busy || displayed) return;
        const now=await context();
        if (current() && !busy && !displayed && sameMessage(now,ref))
          showReply({...cached,target:chosen.get(ref.session) || cached.target},ref,true);
      }
      if (enabled && used && replies.size) restoreReply().catch(()=>{});
      async function run() {
        if (busy || used>=limit || ask.disabled || !current()) return;
        busy=true;
        update(view);
        status.textContent='';
        try {
          const ref=await context();
          if (!current()) return;
          if (!ref?.ok || ref.text!==text || !ref.session || !ref.messageId)
            throw Error(ref?.error || '对话已变化，请等待当前会话加载。');
          const {tenant,session,context:mode}=ref;
          if (config.authorized===true && !ref.prepared)
            throw Error('未能核对对话上下文，请刷新工作台后重试。');
          if (Number.isInteger(ref.used)) used=ref.used;
          if (used>=limit) return;
          const attempt=used+1, chatOnly=mode==='unlinked';
          const input=ref.prepared || {text};
          const message=await requestKey(ref,attempt);
          if (!current()) return;
          const before=await context({chatOnly});
          if (!sameMessage(before,ref) || before.used!==ref.used) throw Error('对话记录已更新，请核对后重试。');
          if (!current()) return;
          const value=await request({action:'recommend',tenant,session,message,context:mode,
            text:input.text,conversation:input.conversation},signal);
          if (!current()) return;
          const sample=counts?.incoming===0 ?
            input.conversation.history.findLast(row=>row.role==='visitor')?.text || '' : input.text;
          const target=chosen.get(session) || languageCode(language) || await detectLanguage(sample) || detected.get(session) || '';
          const source=await detectLanguage(value.reply);
          if (!current()) return;
          const now=await context({chatOnly,complete:attempt,expectedSession:session});
          if (!current()) return;
          if (!sameMessage(now,ref)) throw Error('会话或来信已变化，已丢弃旧建议。');
          used=attempt;
          if (target) detected.set(session,target);
          const saved={value,target,source,translations:new Map()};
          replies.set(message,saved);
          if (replies.size>72) replies.delete(replies.keys().next().value);
          showReply(saved,ref);
        } catch (error) {
          if (current() && !signal.aborted) {
            status.textContent=error.message;
            onIssue?.(error.issue);
          }
        } finally {
          busy=false;
          update(view);
        }
      }
      return {root:box,refresh};
    }
    return {enabled,unavailable,translate,mount,record,orderLogs};
  }
  globalThis.FSCS={create,languages};
})();

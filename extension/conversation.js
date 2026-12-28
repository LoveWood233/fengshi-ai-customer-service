// 在授权工作台的隔离环境中整理推荐上下文。后台只接收核对过的脱敏字段。
(() => {
  'use strict';
  if (globalThis.FSConversation) return;
  const recent = 20, maxBytes = 14900;
  const followUp='[Staff follow-up] Draft a brief follow-up without repeating the last staff reply.';
  const opening='[Staff opening] Draft a short welcome and offer to help.';
  // 限额按当前工作台页面、完整会话和最后一条已发消息隔离，不随补载历史或查单更新重置。
  const rounds=new Map(), limit=3;
  function round(id,anchor) {
    const key=JSON.stringify([id,anchor]);
    if (!rounds.has(key)) rounds.set(key,{used:0,limit});
    return rounds.get(key);
  }
  const bytes = v=>new TextEncoder().encode(JSON.stringify(v)).length;
  const hidden = '[已隐藏敏感消息]';
  const secret = /(?:\b(?:password|passwd|pwd|passcode|otp|cvv|cvc|pin|2fa|mfa|token|secret|bearer|authorization|api[ _-]?key|verification code|backup code)\b|\b(?:sk-|ghp_|csae_|AKIA)[\w-]{10,}|\bBasic\s+[a-z0-9+/=_-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|密码|口令|验证码|校验码|动态码|安全码|备用码|密钥|私钥|令牌|-----BEGIN)/i;
  const question = /[?？]|(?:未解决|没收到|未到|还没|未完成|怎么办|退款|催单|待处理)|\b(?:still|not yet|missing|waiting|problem|refund|please|didn't|haven't|never received|not received|pending)\b/iu;
  const commitment = /(?:我会|我们会|承诺|尽快|跟进|稍后|预计|安排|小时内|分钟内|请等待|已催)|\b(?:will|shall|promis\w*|follow[ -]?up|within|escalat\w*|please wait|investigat\w*|check back)\b|(?:I|we)['’]ll\b/iu;
  const solved = /(?:已解决|已经收到|解决了|不用了)|\b(?:resolved|received it|got it|all sorted|fixed it)\b/i;
  const safeCut = (s,n)=>s.length<=n ? s : s.slice(0,n-1).replace(/[\ud800-\udbff]$/,'')+'…';
  function redact(raw) {
    if (!raw || raw.length>2000) return hidden;
    let text=raw.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,'').trim();
    if (!text || /[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]/u.test(text) || secret.test(text)) return hidden;
    text=text.replace(/(?:https?:\/\/|www\.)[^\s<>]+/gi,'[链接]');
    if (text.includes('@')) text=text.replace(/[^\s@]+@[^\s@]+/gu,'[邮箱]');
    text=text.replace(/(?:\b(?:my name is|user(?:name| id)|customer id|account id|nickname|gamertag|uid|player id|character name)|姓名|用户名|角色名|会员号|访客ID)[ \t]*[:=]?[ \t]*[\w\u3400-\u9fff@.+-]+(?: [A-Z][a-z]+)?/gi,'[身份信息]');
    return safeCut(FSOrderRules.redact(text)
      .replace(/(?:[DR]\d{18}|T\d{19})/gi,'[订单号]')
      .replace(/((?:\border\s*(?:id|number|no\.?)?|订单号)\s*[:=#]?\s*)(?=[\w-]*\d)[a-z0-9_-]{3,}/gi,'$1[订单号]')
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g,'[地址]')
      .replace(/(?:\+?\d[ \t().-]*){6,}\d|\d{4,}/g,'[编号]')
      .replace(/[a-z0-9_-]{32,}/gi,'[已隐藏]'),2000);
  }
  // 只传当前中台快照里的位置，不能借聊天中的单号访问其他客户的订单。
  function orderHint(id,rows,offline) {
    const refs=new Set();
    for (const {role,text} of rows) {
      if (role!=='visitor' || text.length>2000 || secret.test(text)) continue;
      let plain=text.normalize('NFKC').replace(/(?:https?:\/\/|www\.)\S+/gi,' ');
      if (plain.includes('@')) plain=plain.replace(/\S+@\S+/g,' ');
      const remaining=FSOrderRules.replace(plain,value=>{
        refs.add(value.toUpperCase());
        return ' ';
      });
      if (/\b(?:[DR]\d{18}|T\d{19})\b|(?:\border\b\s*(?:id|number|no\.?|#)?|订单号)\s*[:=#]?\s*(?=[\w-]*\d)[a-z0-9_-]{3,}/i.test(remaining)) return -1;
    }
    if (!refs.size) return 0;
    if (refs.size>1 || offline) return -1;
    return FSOrderData.orderIndex(id,[...refs][0]);
  }
  // 从较早消息中摘录问题和承诺，不把片段推断成订单状态或已履约事实。
  function excerpts(rows) {
    const result=[], seen=new Set(), counts={visitor:0,staff:0};
    for (let i=rows.length-1; i>=0 && result.length<4; --i) {
      const {role,text}=rows[i];
      if (role==='visitor' && solved.test(text) && !question.test(text)) break;
      if (counts[role]===2 || seen.has(text) || !(role==='visitor'?question:commitment).test(text)) continue;
      seen.add(text);
      counts[role]++;
      result.unshift({role,text:safeCut(text,180)});
    }
    return result;
  }
  function prepare(id,rows,offline) {
    // 无新来信时，任务占用本轮位置，最后一条客服原话仍以 staff 身份留在历史中。
    const incoming=rows.at(-1)?.role==='visitor';
    const tail=rows.slice(incoming ? -recent : 1-recent);
    let first=incoming ? tail.length-1 : tail.length;
    while (incoming && first && tail[first-1].role==='visitor' && !tail[first].boundary) --first;
    let hint=orderHint(id,tail.slice(first),offline);
    for (let i=first-1; i>=0 && !hint; --i) {
      if (tail[i+1]?.boundary) break;
      if (tail[i].role==='visitor') {
        let start=i;
        while (start && tail[start-1].role==='visitor' && !tail[start].boundary) --start;
        hint=orderHint(id,tail.slice(start,i+1),offline);
        i=start;
      }
    }
    const clean=({role,text})=>({role,text:redact(text)});
    const messages=tail.map(clean);
    const latest=messages.at(-1)?.text;
    if (incoming && latest===hidden) return {blocked:true};
    let start=incoming ? messages.length-1 : messages.length;
    let text=incoming ? latest : messages.length ? followUp : opening;
    while (start>first) {
      const combined=messages[start-1].text+'\n'+text;
      if (combined.length>2000) break;
      text=combined;
      --start;
    }
    // 客户恰好发来相同的保留文案时，按引文处理，不能把来信误作坐席操作。
    if (incoming && (text===followUp || text===opening)) text='"'+text+'"';
    const history=messages.slice(0,start);
    const summary=excerpts(rows.slice(0,rows.length-tail.length).slice(-60).map(clean));
    const conversation={history,summary,orderHint:hint};
    const payload={text,conversation};
    while (bytes(payload)>maxBytes && (summary.length || history.length))
      (summary.length ? summary : history).shift();
    return {payload,counts:{incoming:messages.length-start,history:history.length,summary:summary.length}};
  }
  // 消息经过面板转发后再次限制结构、大小和内容，不允许附加客户档案或订单数据。
  function valid(text,value,mode) {
    const keys=(v,fields)=>v && typeof v==='object' && !Array.isArray(v) &&
      Object.keys(v).sort().join(',')===fields;
    const clean=(s,n)=>typeof s==='string' && !!s.trim() && s.length<=n && s.split('\n').every(line=>!line.trim() || redact(line)===line.trim());
    const list=(rows,limit,n)=>Array.isArray(rows) && rows.length<=limit && rows.every(row=>
      keys(row,'role,text') && ['visitor','staff'].includes(row.role) && clean(row.text,n));
    return keys(value,'history,orderHint,summary') && clean(text,2000) &&
      Number.isInteger(value.orderHint) && value.orderHint>=-1 && value.orderHint<=(mode==='linked'?100:0) &&
      list(value.history,19,2000) && list(value.summary,4,180) && bytes({text,conversation:value})<=maxBytes;
  }
  globalThis.FSConversation={prepare,valid,round};
})();

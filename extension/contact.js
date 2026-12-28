// 输入限定为当前访客的一条文字。只在内存中提取，不能推断的字段留空。
(() => {
  'use strict';
  const correction = /\b(?:wrong|incorrect|mistake|ignore|instead|typo|correction|old|previous|changed? to|never used?|do not use|don['’]t use|not (?:my|this|the)|is not|was not|isn['’]t)\b|不是|有误|错误|错了|写错|填错|发错|作废|别用|不要用|请勿|更正|改为|改成|换成|旧的?|之前的|間違|訂正/i;
  const unrelated = /\b(?:account|user(?:name)?|login|tracking|invoice|payment|card|ticket|transaction|password|otp|pin|verification|security|passcode|code|price|amount|usd|cny|eur|gbp|order)\b|账号|帐号|账户|登录|密码|验证码|口令|追踪|快递|运单|物流|订单|交易|工单|卡号|金额|价格|[#$¥£€]/i;
  const mail = /(?<![a-z0-9.!#$%&'*+/=?^_@{|}~-])[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{3,253}(?![a-z0-9._@+-])/gi;
  const order = /(?:订单(?:编号|号码?|id)?|訂單(?:編號|號碼?|id)?|注文(?:番号|id)|mã đơn hàng|\border(?![a-z])(?:[ \t_-]*(?:number|num|no|id|code|ref)\b\.?)?)[ \t]*(?:(?:is\b|是|为|為|は|là)[ \t]*)?(?:[:=#]{1,2}[ \t]*)?(?:#[ \t]*)?([a-z0-9][a-z0-9_-]{2,63})(?![a-z0-9_@/-]|\.\d)/gi;
  const mobile = /(?:手机号?码?|手機號?碼?|移动(?:电话|号码)|携帯(?:電話)?(?:番号)?|di động|\b(?:(?:mobile|cell)(?: ?phone)?|whatsApp))$/i;
  const phone = /(?:固定电话|电话号?码?|電話(?:號碼?|番号)?|座机|固话|联系方式|联系电话|điện thoại|\b(?:phone|telephone|tel\.?|landline|call me(?: at| on)?))$/i;
  const number = /(?<![a-z0-9_+%@#$¥£€/().-])\+?[ \t]*\(?\d[\d() .\t-]{5,35}\d(?![a-z0-9_+%@/-]|\.\d)/gi;
  const date = /^(?:\d{4}[.-]\d\d?[.-]\d\d?|\d\d?[.-]\d\d?[.-]\d{4})$/;

  function validMail(value) {
    const [name,domain] = value.split('@');
    return value.length <= 254 && !name.startsWith('.') && !name.endsWith('.') && !name.includes('..') &&
      /\.[a-z]{2,63}$/i.test(domain) &&
      domain.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
  }

  function extract(text) {
    if (typeof text !== 'string' || text.length > 2000 || /[\p{Cf}\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(text))
      return {};
    const view = text.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0))
      .replace(/[\u00a0\u3000]/g,' ').replace(/(?:https?:\/\/|www\.)[^\s<>，。；]+/gi,'▢');
    if (correction.test(view)) return {};
    const hits = {mobile:new Set(),phone:new Set(),email:new Set(),order:new Set()};
    const prefix = (s,i)=>s.slice(Math.max(0,i-60),i).split(/[\r\n,;。!?▢]/).pop().trim();
    const otherUse = tail=>/^\s*(?:是(?:我的?)?|is (?:my |the )?)(?:账号|帐号|订单|物流|验证码|追踪|account|tracking|order|verification|login|otp)/i.test(tail);

    // 先遮住邮箱和订单范围。即使其中有形似手机号的数字，也不能写入电话栏。
    const rules = globalThis.FSOrderRules;
    const configured = rules?.find(view) || [];
    let masked = view.replace(mail,(raw,index,s)=>{
      const value = raw.replace(/\.$/,'');
      if (validMail(value) && !unrelated.test(prefix(s,index)) && !otherUse(s.slice(index+value.length)))
        hits.email.add(value);
      return '▢';
    }).replace(order,(raw,value,index,s)=>{
      if (!/\d/.test(value)) return raw; // 不吃掉 order tracking、order total 等排除条件。
      const tail = s.slice(index+raw.length);
      if (!rules?.excluded(value) && !/[-_]$/.test(value) && !date.test(value) &&
          !/^\s*(?:usd\b|cny\b|eur\b|gbp\b|元|美元|[¥$€£%]|(?:and\b|or\b|或者?|、|,)\s*#?[a-z_-]*\d{3})/i.test(tail) &&
          !/(?:tracking|invoice|ticket|物流|快递|工单)\s*$/i.test(prefix(s,index)))
        hits.order.add(value);
      return '▢';
    });
    // 明确标注的旧格式仍可用于资料栏。裸号须命中启用规则，冲突不选、重复只计一次。
    if (configured.length) {
      masked = rules.replace(masked,()=>'▢');
      const values = new Map();
      for (const value of [...hits.order,...configured]) values.set(value.toUpperCase(),value);
      hits.order = new Set(values.values());
    }
    for (const item of masked.matchAll(number)) {
      const raw = item[0].trim();
      const lead = prefix(masked,item.index).replace(/[ \t:=#]*$/,'')
        .replace(/(?:\bis|是|为|為|は|là)$/i,'').trim()
        .replace(/\b(?:number|no\.?)$/i,'').trim();
      const tail = masked.slice(item.index + item[0].length);
      if (unrelated.test(lead) || date.test(raw) || otherUse(tail) ||
          /^\s*(?:usd\b|cny\b|eur\b|gbp\b|元|美元|[¥$€£%]|验证码|账号|订单号)/i.test(tail) ||
          !/^\+?[\d .\t-]*(?:\(\d{1,5}\)[\d .\t-]*)?$/.test(raw)) continue;
      const value = raw.replace(/[ \t().-]/g,'');
      if (!/^(?:\+[1-9]\d{6,14}|\d{7,15})$/.test(value)) continue;
      const cnMobile = /^(?:(?:\+|00)?86)?1[3-9]\d{9}$/.test(value);
      if (!lead && /▢\s*[,、]\s*$/.test(masked.slice(0,item.index)) && !value.startsWith('+'))
        continue;
      if (mobile.test(lead) || cnMobile) hits.mobile.add(value);
      else if (phone.test(lead) || value.startsWith('+')) hits.phone.add(value);
    }
    const result = {};
    for (const [field,values] of Object.entries(hits))
      if (values.size === 1) result[field] = values.values().next().value;
    if (result.mobile && result.mobile === result.phone) delete result.phone;
    return result;
  }
  globalThis.FSContact = {extract};
})();

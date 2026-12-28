// 配置只保存在本机扩展存储。受限正则按完整单号匹配，不在主线程运行用户提供的回溯表达式。
(() => {
  'use strict';
  if (globalThis.FSOrderRules) return;
  const key = 'fsOrderRulesV1', limit = 12;
  const defaults = () => [
    {pattern:'D\\d{18}',enabled:true},
    {pattern:'R\\d{18}',enabled:false},
    {pattern:'T\\d{19}',enabled:false}
  ];
  const valid = value=>typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{1,62}[a-z0-9]$/i.test(value) && /\d/.test(value);
  // 只让单个字符类经过原生正则编译。每一步合并相同的输入位置，重复次数受单号长度约束。
  function parse(input) {
    const slash = /^\/(.+)\/[ig]*$/.exec(input);
    const pattern = (slash?.[1] || input).replace(/^\^|\$$/g,'').replace(/^\\b|\\b$/g,'');
    let pos = 0;
    function fail() { throw Error('请使用字母、数字、短横线、下划线、字符类、分组或重复次数。'); }
    function sequence(depth) {
      if (depth > 6) fail();
      const branches = [];
      do {
        if (branches.length) ++pos;
        const parts = [];
        while (pos < pattern.length && !'|)'.includes(pattern[pos])) {
          if (pattern[pos] === '(') {
            pos += pattern.startsWith('(?:',pos) ? 3 : 1;
            const group = sequence(depth+1);
            if (pattern[pos++] !== ')') fail();
            const optional = pattern[pos] === '?';
            if (optional) ++pos;
            parts.push((text,start)=>{
              const next = group(text,start);
              if (optional) for (const i of start) next.add(i);
              return next;
            });
            continue;
          }
          const token = /^(?:[a-zA-Z0-9_-]|\\[dw_-]|\[(?:[a-zA-Z0-9_-]|\\[dw_-])+\])/.exec(pattern.slice(pos));
          if (!token) fail();
          pos += token[0].length;
          let atom;
          try { atom = new RegExp(token[0],'i'); } catch { fail(); }
          let min = 1, max = 1;
          const count = /^(?:([+*?])|\{(\d{1,2})(,(\d{0,2}))?\})/.exec(pattern.slice(pos));
          if (count) {
            pos += count[0].length;
            if (count[1]) {
              min = count[1] === '+' ? 1 : 0;
              max = count[1] === '?' ? 1 : 64;
            } else {
              min = Number(count[2]);
              max = count[3] ? Number(count[4] || 64) : min;
            }
            if (min > max || max > 64 || !max) throw Error('重复次数范围不正确，最大为 64。');
          }
          parts.push((text,start)=>{
            const next = new Set();
            for (const i of start) {
              if (!min) next.add(i);
              for (let j=i;j<text.length && j<i+max && atom.test(text[j]);++j)
                if (j+1-i >= min) next.add(j+1);
            }
            return next;
          });
        }
        if (!parts.length) fail();
        branches.push(parts);
      } while (pattern[pos] === '|');
      return (text,start)=>{
        const result = new Set();
        for (const parts of branches) {
          let positions = start;
          for (const step of parts) {
            positions = step(text,positions);
            if (!positions.size) break;
          }
          for (const i of positions) result.add(i);
        }
        return result;
      };
    }
    const check = sequence(0);
    if (pos !== pattern.length) fail();
    const match = text=>check(text,new Set([0])).has(text.length);
    if (match('')) throw Error('不能匹配空字符串。');
    return match;
  }

  // 区分完整单号和链接、邮件、电话、口令或金额中的片段。保留原始大小写用于展示。
  const identifiers = /(?:https?:\/\/|www\.)[^\s<>，。；]+|[^\s<>,，;；@]+@[^\s<>,，;；@]+|[a-z0-9_-]+/gi;
  const privateLead = /(?:\b(?:mobile|phone|tel|otp|pin|cvv|code|password|verification|ticket|tracking|invoice|card|account|login|amount|price)|验证码|密码|手机|电话|卡号|工单|跟踪号|运单号|账号|金额)(?:\s*(?:number|no\.?|id|is|是|为))?[\s:=#-]*$/i;
  function compile(rows) {
    if (!Array.isArray(rows) || !rows.length || rows.length > limit)
      throw Error('请保留 1 至 '+limit+' 条规则。');
    const tests = [], disabled = [];
    const clean = rows.map((row,i)=>{
      try {
        if (typeof row?.pattern !== 'string' || typeof row.enabled !== 'boolean' ||
            !row.pattern.trim() || row.pattern.length > 128) throw Error('请填写 1 至 128 个字符的正则。');
        const pattern = row.pattern.trim();
        const match = parse(pattern);
        (row.enabled ? tests : disabled).push(match);
        return {pattern,enabled:row.enabled};
      } catch (error) { throw Error('第 '+(i+1)+' 条规则，'+error.message); }
    });
    const test = value=>valid(value) && tests.some(fn=>fn(value));
    const excluded = value=>valid(value) && !test(value) && disabled.some(fn=>fn(value));
    // 反馈脱敏不依赖来信语境，禁用或疑似其他用途的同形编号也不保留。
    const all = [...tests,...disabled];
    const redact = text=>text.replace(/[a-z0-9_-]+/gi,value=>
      valid(value) && all.some(fn=>fn(value)) ? '[订单号]' : value);
    function replace(text,fn) {
      if (typeof text !== 'string' || text.length > 2000 || !tests.length) return text;
      return text.replace(identifiers,(value,index)=>{
        if (!test(value) || /^(?:sk-|ghp_|csae_|AKIA)[a-z0-9_-]{10,}$/i.test(value)) return value;
        const before = text.slice(Math.max(0,index-60),index);
        const after = text.slice(index+value.length);
        const labeled = /(?:\border(?:\s*(?:id|no\.?|number|code))?|订单(?:号|编号)?)[\s:=#-]*$/i.test(before);
        if ((!labeled && /^(?:\d{1,8}|1[3-9]\d{9})$/.test(value)) ||
            /[+/@$¥£€%]$/.test(before) || /^(?:[@/%]|\.\d)/.test(after) ||
            /^\d{4}-\d\d?-\d\d?$/.test(value) || /^\s*(?:usd\b|cny\b|eur\b|gbp\b|元)/i.test(after) ||
            (privateLead.test(before) && !labeled)) return value;
        return fn(value);
      });
    }
    function find(text) {
      const hits = new Map();
      replace(text,value=>{
        if (!hits.has(value.toUpperCase())) hits.set(value.toUpperCase(),value);
        return value;
      });
      return [...hits.values()];
    }
    return {rows:clean,test,find,replace,excluded,redact};
  }

  let active = compile(defaults()), revision = 0, loaded = false;
  const listeners = new Set(), storage = globalThis.chrome?.storage;
  function apply(value) {
    let next;
    try { next = compile(value ?? defaults()); }
    catch { next = compile(defaults()); }
    ++revision;
    if (JSON.stringify(active.rows) === JSON.stringify(next.rows)) return;
    active = next;
    for (const notify of listeners) notify();
  }
  storage?.onChanged?.addListener((changes,area)=>{
    if (area === 'local' && Object.hasOwn(changes,key)) apply(changes[key].newValue);
  });
  const ready = (async()=>{
    try {
      if (storage?.local) {
        const saved = await storage.local.get(key);
        if (!revision) apply(saved[key]);
      }
    } catch { /* 扩展存储不可用时只沿用内建规则。 */ }
    finally { loaded = true; }
  })();
  async function save(rows) {
    const clean = compile(rows).rows;
    await ready;
    const prior = revision;
    try { await storage.local.set({[key]:clean}); }
    catch { throw Error('无法写入本机扩展存储，请重新打开助手。'); }
    if (prior === revision) apply(clean);
  }
  globalThis.FSOrderRules = {
    limit,defaults,compile,valid,ready,save,
    get loaded(){ return loaded; },
    get:()=>active.rows.map(row=>({...row})),
    excluded:value=>active.excluded(value), redact:text=>active.redact(text),
    find:text=>active.find(text), test:value=>active.test(value), replace:(text,fn)=>active.replace(text,fn),
    subscribe(fn){ listeners.add(fn); return ()=>listeners.delete(fn); }
  };
})();

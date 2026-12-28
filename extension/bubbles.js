// 仅在可核实的当前工作台挂载。原气泡和时间保持原样，控件和译文各自隔离。
(() => {
  'use strict';
  function create({notify, inspectRow, valid}) {
    const entries = new Map(), pending = new Map();
    let seq = 0, service, session, list;
    const styles = new CSSStyleSheet();
    styles.replaceSync(`
      :host {all:initial; font:13px/1.55 "Segoe UI","Microsoft YaHei UI",sans-serif;
        color:#32466f; direction:ltr; text-align:left; overflow-wrap:anywhere; box-sizing:border-box}
      :host([hidden]), [hidden] {display:none!important}
      button {font:inherit; font-size:12px; cursor:pointer; color:#4658c8; border:0;
        background:transparent; border-radius:5px; padding:1px 4px; vertical-align:middle}
      button:hover {background:#e4ebff; color:#233cae}
      button:focus-visible {outline:2px solid #6578e2; outline-offset:1px}
      button:disabled {cursor:default; color:#7783a4}
      .toggle {display:inline-flex; align-items:center; gap:4px; white-space:nowrap}
      svg {width:14px; height:14px; flex:none; stroke:currentColor; stroke-width:1.7;
        fill:none; stroke-linecap:round; stroke-linejoin:round}
      .translation {display:block; box-sizing:border-box; margin:5px 0 1px; width:fit-content;
        max-width:95%; padding:7px 11px; background:#eef2ff; border-left:2px solid #91a2ec;
        border-radius:2px 9px 9px 2px; line-height:1.65; font-size:14px}
      .caption {display:flex; align-items:center; flex-wrap:wrap; gap:5px 9px; font-size:12px; color:#5566a1}
      .caption button {text-align:left; overflow-wrap:anywhere; max-width:100%; background:#fff}
      .answer {white-space:pre-wrap; user-select:text; color:#233b69}
      .error {font-size:13px; color:#87511c}
    `);
    function element(tag,cls,text) {
      const el=document.createElement(tag);
      el.className=cls;
      if (text) el.textContent=text;
      return el;
    }
    function view(host) {
      const root=host.attachShadow({mode:'closed'});
      root.adoptedStyleSheets=[styles];
      for (const name of ['click','pointerdown','mousedown','keydown','keyup'])
        root.addEventListener(name,event=>event.stopPropagation());
      return root;
    }
    function button(label,run) {
      const b=element('button','',label);
      b.type='button';
      b.onclick=event=>{ if (event.isTrusted && !b.disabled) run(); };
      return b;
    }
    function mount({row,host,footer,node,key}) {
      const anchor=element('span',''), block=element('div','');
      const toggle=button('',flip), label=element('span','','查看翻译');
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      const path=document.createElementNS(svg.namespaceURI,'path');
      svg.setAttribute('viewBox','0 0 24 24');
      svg.setAttribute('aria-hidden','true');
      path.setAttribute('d','M3 5h12M9 3v2m3 0c-1 5-4 8-9 10m2-7c1 3 3 5 6 6m1 7 5-12 5 12m-8-4h6');
      svg.append(path);
      toggle.className='toggle';
      toggle.setAttribute('aria-expanded','false');
      toggle.append(svg,label);
      view(anchor).append(toggle);
      const card=element('div','translation'), caption=element('div','caption');
      const source=element('span',''), answer=element('div','answer');
      answer.dir='auto';
      answer.setAttribute('role','status');
      const retry=button('重试',()=>{ if (!retry.hidden) translate(); });
      caption.append(source,retry);
      card.append(caption,answer);
      view(block).append(card);
      block.hidden=true;
      const bubble=node.closest('.msg-bubble');
      function indent(target) {
        const left=bubble.getBoundingClientRect().left-host.getBoundingClientRect().left;
        target.style.marginLeft=Math.max(0,Math.min(80,Math.round(left)))+'px';
        target.style.display='block';
      }
      if (!footer) indent(anchor);
      (footer || host).append(anchor);
      host.append(block);
      let text, token, timeout, cached, open=false;
      function matches(item) {
        return item?.node===node && item.host===host && item.key===key && item.footer===footer &&
          anchor.parentNode===(footer || host) && block.parentNode===host &&
          (!text || node.innerText.trim()===text);
      }
      function current() {
        return entries.get(row)===entry && valid(session,list,row) && matches(inspectRow(row));
      }
      function cancel() {
        if (token) {
          pending.delete(token);
          clearTimeout(timeout);
          const cancelled=token;
          token=null;
          notify({type:'bubbleCancel',token:cancelled});
        }
      }
      function show(origin,value='',error=false) {
        source.textContent=origin;
        answer.textContent=value;
        answer.className=error?'error':'answer';
        retry.hidden=!error || !service?.id || text.length>2000;
        // 只在用户展开的这一条靠近底边时让译文露出，不跳到聊天末尾。
        const scroller=host.closest('.m-chat-pannel-list-scroll');
        if (open && scroller) {
          const box=scroller.getBoundingClientRect(), rect=block.getBoundingClientRect();
          if (rect.top>=box.top && rect.top<=box.bottom+6 && rect.bottom>box.bottom)
            scroller.scrollTop+=Math.min(rect.bottom-box.bottom+8,Math.max(0,rect.top-box.top-64));
        }
      }
      function collapse() {
        open=false;
        cancel();
        block.hidden=true;
        toggle.setAttribute('aria-expanded','false');
        label.textContent='查看翻译';
      }
      function flip() {
        if (open) return collapse();
        if (!current()) return;
        text=node.innerText.trim();
        if (!text) return;
        open=true;
        toggle.setAttribute('aria-expanded','true');
        label.textContent='收起翻译';
        indent(block);
        block.hidden=false;
        if (cached) return show('MMOEXP 译文',cached);
        translate();
      }
      // 只有坐席点击本条的查看或重试才提交。服务连接或切换不自动翻译。
      function translate() {
        if (!open || token || !current()) return;
        if (text.length>2000) return show('MMOEXP 翻译','单条来信最多支持 2,000 个字符。',true);
        if (!service?.id) return show('MMOEXP 翻译','请先在助手连接 MMOEXP 翻译服务。',true);
        token=++seq;
        pending.set(token,entry);
        timeout=setTimeout(()=>{
          cancel();
          if (open && current()) show('MMOEXP 翻译','翻译超时，请重试。',true);
        },52000);
        show('MMOEXP 翻译中…');
        notify({type:'bubbleTranslate',token,text,serviceId:service.id});
      }
      const entry={matches,current,remove(){
        collapse();
        anchor.remove();
        block.remove();
      },settings(){
        collapse();
        cached=null;
        answer.textContent='';
      },finish(cmd){
        pending.delete(token);
        clearTimeout(timeout);
        token=null;
        if (open && current()) {
          if (typeof cmd.text==='string' && cmd.text.trim()) {
            cached=cmd.text;
            show('MMOEXP 译文',cached);
          } else show('MMOEXP 翻译',cmd.error || '翻译失败，请重试。',true);
        }
      }};
      return entry;
    }
    function clear() {
      for (const entry of entries.values()) entry.remove();
      entries.clear();
      session=list=null;
    }
    function sync(context,rows) {
      if (!rows || session!==context.id || list!==context.list) clear();
      if (!rows) return;
      session=context.id;
      list=context.list;
      // 先读取整批行的可见性，再统一挂载，避免加载长记录时逐行触发布局。
      const live=new Set(), added=[];
      for (const row of rows) {
        const item=inspectRow(row);
        if (!item) continue;
        live.add(row);
        const existing=entries.get(row);
        if (!existing?.matches(item)) added.push(item);
      }
      for (const [row,entry] of entries) if (!live.has(row)) {
        entry.remove();
        entries.delete(row);
      }
      for (const item of added) {
        entries.get(item.row)?.remove();
        entries.set(item.row,mount(item));
      }
    }
    function dispatch(cmd) {
      if (cmd.type==='bubbleService') {
        if (service?.id!==cmd.service?.id) {
          service=cmd.service;
          for (const entry of entries.values()) entry.settings();
        }
      } else {
        const entry=pending.get(cmd.token);
        if (!entry || !entry.current()) return {ok:false};
        if (cmd.type==='bubbleResult') entry.finish(cmd);
      }
      return {ok:true};
    }
    return {sync,dispatch,clear};
  }
  globalThis.FSBubbles={create};
})();

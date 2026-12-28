'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

test('推荐回复按客户语言翻译，隔离迟到结果', {timeout:45000}, async t => {
  const browser = await chromium.launch({
    headless:true, chromiumSandbox:true, executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());
  const context = await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:320,height:900}});
  const page = await context.newPage(), failures = [];
  page.setDefaultTimeout(3000);
  page.on('pageerror',error=>failures.push(error.message));
  // 内存页面提供 Web Crypto 所需的安全上下文。所有请求均由测试拦截。
  const url = 'https://assistant.invalid/';
  await context.route('**/*',route=>{
    if (route.request().url() === url && route.request().isNavigationRequest())
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="fs-panel"><main class="reader"></main></div>'});
    failures.push('意外网络请求');
    return route.abort();
  });
  await page.goto(url);
  const asset = file=>path.resolve(__dirname,'../extension',file);
  await page.addStyleTag({path:asset('panel.css')});
  await page.addScriptTag({path:asset('cs.js')});
  const original = '我会为您核实订单进度。', english = 'I will check the progress of your order.';
  const japanese = 'ご注文の進捗を確認いたします。';
  const result = page.locator('.cs-result'), translation = result.locator('.cs-translated');
  const language = result.locator('select[aria-label="客户语言"]');
  const targets = ()=>page.evaluate(()=>window.fake.calls.map(m=>m.target || m.action));
  const respond = (value,index=0)=>page.evaluate(async ({value,index})=>{
    window.fake.pending[index](value);
    await new Promise(resolve=>setTimeout(resolve,0));
  },{value,index});
  async function start(lang='英语',text='Could you please check my order?') {
    await page.evaluate(({lang,text,original})=>{
      window.fake?.scope.abort();
      const state = window.fake = {scope:new AbortController(),pending:[],calls:[],actions:[],
        ref:{ok:true,session:'test-a',messageId:'m1',tenant:'offline',context:'offline',text}};
      window.chrome ||= {};
      Object.defineProperty(window.chrome,'runtime',{configurable:true,value:{
        getManifest:()=>({background:{service_worker:'site-worker.js'}}),
        async sendMessage(msg) {
          if (msg.type==='mmoexpCancel') return {ok:true};
          state.calls.push(msg);
          if (msg.action==='recommend') return {reply:original,count:0};
          return new Promise(resolve=>state.pending.push(resolve));
        }
      }});
      function el(tag,cls='',content='') {
        const node=document.createElement(tag);
        node.className=cls;
        node.textContent=content;
        return node;
      }
      function button(label,action,cls) {
        const node=el('button',cls,label);
        node.onclick=action;
        return node;
      }
      const action=label=>node=>button(label,()=>state.actions.push(node.textContent),'reply-action');
      const {root}=FSCS.create(true).mount({
        el,button,icon:()=>el('span'),copy:action('复制'),insert:action('填入'),edit:value=>state.actions.push(value),
        current:()=>!state.scope.signal.aborted,signal:state.scope.signal,context:async()=>({...state.ref}),
        text,language:lang,view:{orders:[]}
      });
      document.querySelector('main').replaceChildren(root);
    },{lang,text,original});
    await page.getByRole('button',{name:'获取推荐回复'}).click();
    await result.getByText(original,{exact:true}).first().waitFor();
  }
  const pending = n=>page.waitForFunction(n=>window.fake.pending.length===n,n);
  await start();
  await pending(1);
  assert.deepEqual(await targets(),['recommend','en']);
  assert.equal(await page.evaluate(()=>window.fake.calls[1].text),original);
  await respond({text:english});
  assert.equal(await translation.innerText(),english);
  assert.equal(await page.locator('.reader').evaluate(n=>n.scrollWidth<=n.clientWidth),true);
  assert.deepEqual(await page.evaluate(()=>window.fake.actions),[]);
  for (const name of ['复制','填入','用作草稿']) await result.getByRole('button',{name,exact:true}).last().click();
  assert.deepEqual(await page.evaluate(()=>window.fake.actions),[english,english,english]);

  await start('','My order is [订单号].\nCould you please check it?');
  await pending(1);
  assert.deepEqual(await targets(),['recommend','en']);
  await respond({text:english});

  await start('ja-JP','注文の状況を確認してもらえますか？');
  await pending(1);
  await respond({error:'模拟翻译失败'});
  assert.ok((await result.innerText()).includes(original));
  await result.getByRole('button',{name:'重试翻译'}).click();
  await pending(2);
  await respond({text:japanese},1);
  assert.deepEqual(await targets(),['recommend','ja','ja']);
  assert.equal(await translation.innerText(),japanese);

  await start();
  await pending(1);
  await language.selectOption('ja');
  await pending(2);
  await respond({text:japanese},1);
  await respond({text:english});
  assert.equal(await translation.innerText(),japanese);
  assert.ok(!(await result.innerText()).includes(english));

  // 换回已成功的译文不再请求，迟到的响应不能占用目标语言缓存。
  await language.selectOption('en');
  await pending(3);
  await respond({text:english},2);
  await language.selectOption('ja');
  await page.waitForFunction(()=>document.querySelector('.cs-translated')?.lang==='ja');
  assert.deepEqual(await targets(),['recommend','en','ja','en']);
  assert.equal(await translation.innerText(),japanese);

  await start('','Where is my order?');
  await pending(1);
  assert.equal(await language.inputValue(),'en');
  await start('','D000000000000000604');
  assert.deepEqual(await targets(),['recommend']);
  assert.equal(await language.inputValue(),'');
  await language.selectOption('ja');
  await pending(1);
  assert.deepEqual(await targets(),['recommend','ja']);
  await respond({text:japanese});
  assert.equal(await translation.innerText(),japanese);

  for (const field of ['session','messageId']) {
    await start();
    await pending(1);
    await page.evaluate(key=>{window.fake.ref[key]='changed';},field);
    await respond({text:english});
    assert.ok(!(await result.innerText()).includes(english));
  }
  await start('中文','请帮我查询一下订单进度。');
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
  if (await page.evaluate(()=>window.fake.pending.length)) await respond({text:original});
  assert.equal((await result.innerText()).split(original).length,2);
  assert.deepEqual(failures,[]);
});

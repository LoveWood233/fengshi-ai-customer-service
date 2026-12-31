'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

const numbers=['D123456789012345678','Ab-0023_xY','R123456789012345678','pQ'+('0123456789'.repeat(6))+'x7'];
const button=(root,name)=>root.getByRole('button',{name,exact:true});

test('订单卡片和弹窗复制完整原号，不改变订单展开状态或客服草稿',{timeout:60000},async t=>{
  const browser=await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());
  const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:320,height:568}});
  const page=await context.newPage(), url='https://assistant.invalid/', errors=[];
  page.setDefaultTimeout(4000);
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',route=>{
    const req=route.request();
    if (req.url()===url && req.isNavigationRequest() && req.method()==='GET')
      return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+
        '<div id="fs-panel"><main class="reader"></main><textarea>模拟未发送草稿</textarea></div>'});
    errors.push('意外网络请求');
    return route.abort();
  });
  await page.goto(url);
  const asset=name=>path.resolve(__dirname,'../extension',name);
  await page.addStyleTag({path:asset('panel.css')});
  await page.addScriptTag({path:asset('orders.js')});
  await page.evaluate(numbers=>{
    const state=window.fake={copies:[],events:[],mode:'allow'};
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      async writeText(text) {
        if (state.mode==='hold') return new Promise((_,reject)=>{state.deny=()=>reject(Error('blocked'));});
        if (state.mode==='deny') throw Error('blocked');
        state.copies.push(text);
      }
    }});
    const el=(tag,cls='',value='')=>{
      const node=document.createElement(tag);
      node.className=cls;
      node.textContent=value;
      return node;
    };
    const orders=numbers.map(orderNo=>({orderNo,product:'模拟商品',label:'发货中',tone:'active',
      status:31,paid:'USD 123.45',listOnly:true}));
    const {root}=FSOrders.create({el,offline:true,view:{orders,total:orders.length,match:numbers[0]}});
    document.querySelector('main').append(root);
    root.addEventListener('click',e=>{
      if (e.target.closest('.order-copy')) state.events.push('复制事件冒泡');
    });
    const editor=document.querySelector('textarea');
    for (const type of ['input','change','paste']) editor.addEventListener(type,()=>state.events.push(type));
    document.execCommand=()=>{state.events.push('意外编辑命令'); return false;};
  },numbers);

  const cards=page.locator('.order-card');
  const copy=node=>button(node,'复制订单号');
  const selected=()=>page.evaluate(()=>document.getSelection().toString());
  const opened=()=>page.locator('.order-card[open] .order-id').allTextContents();
  const fits=async node=>{
    assert.deepEqual(await node.evaluate(root=>{
      const id=root.querySelector('.order-id'), copy=root.querySelector('.order-copy');
      const a=id.getBoundingClientRect(), b=copy.getBoundingClientRect();
      const bad=[root,...root.querySelectorAll('.order-number,.order-id,.order-copy-status,.order-detail-body')]
        .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className);
      if (a.right>b.left+1 || b.right>innerWidth || b.bottom<a.top || b.top>a.bottom) bad.push('复制图标未在单号右侧');
      return bad;
    }),[]);
  };
  assert.equal(await copy(page).count(),3);
  assert.deepEqual(await opened(),[numbers[0]]);
  await copy(page.locator('.is-pinned')).click();
  await cards.first().getByText('已复制订单号',{exact:true}).waitFor();
  await fits(cards.first());
  await copy(cards.nth(1)).press('Enter');
  await cards.nth(1).getByText('已复制订单号',{exact:true}).waitFor();
  assert.deepEqual(await opened(),[numbers[0]]);
  assert.deepEqual(await page.evaluate(()=>fake.copies),numbers.slice(0,2));

  await button(page,'展开其余 1 单').click();
  assert.equal(await copy(page).count(),4);
  await copy(cards.last()).press('Space');
  await cards.last().getByText('已复制订单号',{exact:true}).waitFor();
  await fits(cards.last());
  assert.deepEqual(await opened(),[numbers[0]]);
  assert.deepEqual(await cards.locator('.order-id').allTextContents(),numbers);
  await button(page.locator('.order-entry').last(),'订单详情').click();
  const dialog=page.getByRole('dialog',{name:'订单详情'});
  await copy(dialog).click();
  await dialog.getByText('已复制订单号',{exact:true}).waitFor();
  assert.equal(await dialog.locator('.order-id').textContent(),numbers[3]);
  await fits(dialog);
  assert.deepEqual(await page.evaluate(()=>fake.copies),[numbers[0],numbers[1],numbers[3],numbers[3]]);

  // 浏览器拒绝写入时只选中原单号，不选中提示、金额、按钮或编辑框。
  await page.evaluate(()=>{fake.mode='deny';});
  await copy(dialog).click();
  await dialog.getByText(/已选中订单号.*Ctrl\+C/).waitFor();
  assert.equal(await selected(),numbers[3]);
  await fits(dialog);
  await button(dialog,'关闭订单详情').click();
  await copy(cards.nth(2)).click();
  await cards.nth(2).getByText(/已选中订单号.*Ctrl\+C/).waitFor();
  assert.equal(await selected(),numbers[2]);
  await fits(cards.nth(2));
  assert.deepEqual(await opened(),[numbers[0]]);

  // 用户已回到输入框时，迟到的写入拒绝不能抢走焦点或替换原来的选区。
  await page.evaluate(()=>{fake.mode='hold';});
  await copy(cards.last()).click();
  const editor=page.locator('textarea');
  await editor.evaluate(node=>{node.focus(); node.setSelectionRange(1,3); fake.deny();});
  assert.deepEqual(await editor.evaluate(node=>[document.activeElement===node,node.selectionStart,node.selectionEnd,node.value]),
    [true,1,3,'模拟未发送草稿']);
  assert.equal(await cards.last().getByText(/已选中订单号/).count(),0);
  await button(page,'收起其余订单').click();
  assert.equal(await copy(page).count(),3);
  assert.deepEqual(await page.evaluate(()=>fake.events),[]);
  assert.deepEqual(errors,[]);
});

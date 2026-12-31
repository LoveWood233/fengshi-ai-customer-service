'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {chromium} = require('playwright');

const extension = path.resolve(__dirname,'../extension');
const longName = 'LimitedEditionChampionshipCollectorsPack (100+20 Bonus)';
const legacy = {name:'Classic Pack',quantity:3};
const orders = [
  {
    paid:'USD 10.00',area:'Server 7',
    items:[{name:longName,quantity:2},{name:'Season Pass',quantity:1}],
    content:{game:'Test Game',area:'PC West',items:[
      {name:longName,quantity:2,amount:'$9.90'},
      {name:'Season Pass',quantity:1,amount:'$2.95'}
    ]}
  },
  {items:[legacy]},
  {content:'<img src="https://example.invalid/unsafe" onerror="window.injected=true">RAW-HTML'},
  {listOnly:true,product:'2026-12-25 12:01 下单',content:{game:'Test Game',area:'East',items:[
    {name:'Expansion',quantity:4,amount:'$29.80'}
  ]}},
  {product:'AnUnusuallyLongGameNameWithoutSpaces',area:'ExtremelyLongRealmNameWithoutSpaces-RegionalServer-123'},
  {product:'Test Game',area:'<img onerror=window.injected=true>',content:{area:'Unsafe',items:[{name:'Bad',quantity:0,amount:'$3'}]}}
].map((fields,index)=>({
  orderNo:'D'+String(index+1).padStart(18,'0'),product:'Test Game',status:21,
  label:'验证通过',tone:'active',paymentLabel:'已支付',...fields
}));

async function fits(page) {
  const clipping = await page.evaluate(()=>Array.from(document.querySelectorAll(
    '#fs-panel, main, .fs-orders, .order-card[open], .order-heading, .order-heading *, .order-card[open] .order-body, .order-card[open] .order-goods, .order-card[open] .order-goods *'
  )).filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1)
    .map(el=>[el.className||el.tagName,el.scrollWidth,el.clientWidth]));
  assert.deepEqual(clipping,[],'明细应换行显示，不横向溢出或裁剪商品名');
}

test('订单详情安全展示中台商品明细，并兼容旧版和列表摘要',{timeout:40000},async t=>{
  const browser=await chromium.launch({
    headless:true,chromiumSandbox:true,executablePath:process.env.FS_TEST_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  t.after(()=>browser.close());
  for (const width of [320,420]) await t.test(width+'px',async t=>{
    const context=await browser.newContext({viewport:{width,height:750},offline:true,serviceWorkers:'block'});
    t.after(()=>context.close());
    const errors=[];
    await context.route('**/*',route=>{errors.push('意外请求');return route.abort();});
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(3000);
    await page.setContent('<!doctype html><meta charset="utf-8"><div id="fs-panel"><main class="reader"></main></div>');
    await page.addStyleTag({path:path.join(extension,'panel.css')});
    await page.addScriptTag({path:path.join(extension,'orders.js')});
    await page.evaluate(rows=>{
      function el(tag,cls='',text='') {
        const node=document.createElement(tag);
        node.className=cls;
        node.textContent=text;
        return node;
      }
      const view={source:'datacenter',orders:rows,total:rows.length};
      document.querySelector('main').append(FSOrders.create({offline:false,view,el}).root);
    },orders);
    const cards=page.locator('details.order-card');
    assert.equal(await page.locator('details.order-card:visible').count(),3);
    const first=cards.first(), goods=first.locator('.order-goods');
    assert.equal(await goods.isVisible(),true);
    const text=await goods.innerText();
    assert.match(text,/购买明细/);
    assert.match(await first.innerText(),/Test Game/);
    assert.match(text,/PC West/);
    assert.equal(text.split(longName).length,2,'同一商品不应因两种格式并存而重复展示');
    assert.match(text,/×\s*2/);
    assert.match(text,/\$9\.90/);
    assert.match(text,/Season Pass/);
    assert.match(text,/×\s*1/);
    assert.match(text,/\$2\.95/);
    const summary=first.locator('summary');
    assert.equal(await summary.locator('.order-area').innerText(),'Server 7');
    assert.doesNotMatch(text,/Test Game|Server 7/);
    assert.equal(await cards.nth(1).locator('.order-area').count(),0);
    const placement=await summary.locator('.order-identity').evaluate(group=>{
      const [game,area]=group.children;
      const a=game.getBoundingClientRect(),b=area.getBoundingClientRect();
      return b.left>=a.right && b.top<a.bottom &&
        parseFloat(getComputedStyle(area).fontSize)<parseFloat(getComputedStyle(game).fontSize);
    });
    assert.ok(placement,'区服紧邻游戏名右侧，字号小于游戏名');
    assert.match(await summary.innerText(),/实付\s*USD 10\.00/);
    assert.doesNotMatch(await summary.innerText(),/9\.90|2\.95/);
    await fits(page);
    await summary.locator('.order-product').click();
    assert.equal(await goods.isVisible(),false);
    assert.ok(await summary.locator('.order-area').isVisible());
    await summary.locator('.order-product').click();
    assert.equal(await goods.innerText(),text);

    await cards.nth(1).locator('summary .order-product').click();
    const older=await cards.nth(1).locator('.order-goods').innerText();
    assert.match(older,/Classic Pack/);
    assert.match(older,/×\s*3/);
    assert.doesNotMatch(older,/undefined|null|\$9\.90/);
    await cards.nth(2).locator('summary .order-product').click();
    assert.doesNotMatch(await cards.nth(2).innerText(),/RAW-HTML|onerror/);
    assert.equal(await cards.locator('img,script').count(),0);
    assert.equal(await page.evaluate(()=>!!window.injected),false);

    const toggle=page.locator('.order-toggle');
    await toggle.click();
    const fourth=cards.nth(3);
    await fourth.locator('summary .order-product').click();
    const extra=await fourth.locator('.order-goods').innerText();
    assert.match(extra,/Expansion/);
    assert.equal(await fourth.locator('summary .order-product').innerText(),'Test Game');
    assert.equal(await fourth.locator('summary .order-area').innerText(),'East');
    assert.doesNotMatch(extra,/Test Game|East/);
    assert.match(extra,/×\s*4/);
    assert.match(extra,/\$29\.80/);
    assert.doesNotMatch(extra,/9\.90|Season Pass/);
    await fits(page);
    await cards.nth(4).locator('summary .order-product').click();
    assert.doesNotMatch(await cards.nth(4).innerText(),/undefined|null|Expansion/);
    assert.equal(await cards.nth(4).locator('summary .order-area').innerText(),orders[4].area);
    assert.equal(await cards.nth(5).locator('.order-area,img').count(),0);
    assert.doesNotMatch(await cards.nth(5).innerText(),/Unsafe|onerror/);
    await fits(page);
    await toggle.click();
    assert.equal(await fourth.isVisible(),false);
    assert.deepEqual(errors,[]);
  });
});

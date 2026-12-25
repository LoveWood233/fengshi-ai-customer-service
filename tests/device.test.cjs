'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../extension/device.js'), 'utf8');

// 不提供 DOM、网络或扩展 API，以隔离本机翻译和所有页面操作。
function load(env = {}) {
  const context = vm.createContext(env);
  vm.runInContext(source, context);
  return context.FSDevice;
}
const click = {navigator:{userActivation:{isActive:true}}};
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

test('无浏览器模型仍可识别常见客服短句，保留中文原文，不伪造翻译', async () => {
  const device = load();
  for (const [text,code] of [['Where is my order?', 'en'],['订单', 'zh'],['届きません', 'ja'],
    ['Tôi vẫn chưa nhận được hàng.', 'vi'],['안녕하세요','ko'],['ABC-123','und'],['123','und']])
    assert.equal(await device.detect(text), code);
  assert.equal(await device.translate('您好','zh-CN','zh'), '您好');
  await assert.rejects(device.translate('Hello','en','zh'), {code:'unavailable'});
  await assert.rejects(device.translate('123','und','zh'), {code:'unavailable'});
});

test('仅在语言检测器已就绪时使用，低置信度不猜测，完成后释放', async () => {
  let state = 'downloadable', confidence = 0.9, created = 0, destroyed = 0;
  const LanguageDetector = {
    availability:async () => state,
    create:async () => {
      created++;
      return {detect:async () => [{detectedLanguage:'fr-FR',confidence}], destroy(){ destroyed++; }};
    }
  };
  const device = load({...click,LanguageDetector});
  assert.equal(await device.detect('Bonjour'), 'und');
  assert.equal(created,0);
  state = 'available';
  assert.equal(await device.detect('Bonjour'), 'fr');
  confidence = 0.12;
  assert.equal(await device.detect('Bonjour'), 'und');
  assert.equal(created,2);
  assert.equal(destroyed,2);
});

test('双向翻译正确传递语言和取消信号，调用失败时不显示原始错误', async () => {
  const {signal} = new AbortController();
  const pairs = [];
  let destroyed = 0;
  const device = load({Translator:{
    availability:async pair => { pairs.push([pair.sourceLanguage,pair.targetLanguage]); return 'available'; },
    create:async options => {
      assert.equal(options.signal,signal);
      return {async translate(text, opt) {
        assert.equal(opt.signal,signal);
        if (text === 'bad') throw Error('private error');
        return text === 'Hi' ? ' 你好 ' : 'Hello';
      },destroy(){ destroyed++; }};
    }
  }});
  assert.equal(await device.translate('Hi','en-US','zh',signal), '你好');
  assert.equal(await device.translate('您好','zh-Hans','en',signal), 'Hello');
  assert.deepEqual(pairs,[['en','zh-Hans'],['zh-Hans','en']]);
  await assert.rejects(device.translate('bad','en','zh',signal), error =>
    error.code === 'unavailable' && !error.message.includes('private'));
  assert.equal(destroyed,3);
});

test('仅同时具备明确授权和用户点击时可创建待下载翻译器', async () => {
  let created = 0, state = 'downloadable';
  const Translator = {
    availability:async () => state,
    create:async () => {
      created++;
      return {translate:async () => '你好',destroy(){}};
    }
  };
  const device = load({...click, Translator});
  const run = (d, allow) => d.translate('Hello','en','zh',undefined,allow);
  for (state of ['downloadable','downloading']) {
    await assert.rejects(run(device), {code:'download'});
    await assert.rejects(run(load({Translator}),true), {code:'download'});
  }
  state = 'unavailable';
  await assert.rejects(run(device,true), {code:'unavailable'});
  assert.equal(created,0);
  state = 'downloadable';
  assert.equal(await run(device,true), '你好');
  assert.equal(created,1);
});

test('检查、创建或推理过程中取消均立即退出，未完成的创建也能释放', async () => {
  for (const stage of ['availability','create','translate','detect']) {
    let resume, destroyed = 0, started = 0;
    const pending = new Promise(resolve => { resume = resolve; });
    const api = {
      availability:async () => stage === 'availability' ? pending : 'available',
      create:async () => {
        started++;
        if (stage === 'create') await pending;
        return {translate:() => pending,detect:() => pending,destroy(){ destroyed++; }};
      }
    };
    const device = load({LanguageDetector:api, Translator:api});
    const ctl = new AbortController();
    const task = stage === 'detect' ? device.detect('Bonjour',ctl.signal)
      : device.translate('Hello','en','zh',ctl.signal);
    await nextTurn();
    ctl.abort();
    await assert.rejects(task,{name:'AbortError'});
    await assert.rejects(device.detect('Hi',ctl.signal),{name:'AbortError'});
    await assert.rejects(device.translate('Hi','en','en',ctl.signal),{name:'AbortError'});
    if (stage === 'translate' || stage === 'detect') assert.equal(destroyed,1);
    resume('available');
    await nextTurn();
    assert.equal(started, stage === 'availability' ? 0 : 1);
    assert.equal(destroyed,started);
  }
});

test('物流、退换货及通用各有三种本地话术，不回显访客输入或猜测未知语种', () => {
  const {templates} = load();
  for (const [lang,shipping,returns] of [
    ['zh','包裹在哪','退货'],['en','Where is my order?', 'I want to return my order'],
    ['ja','商品が届きません','返品したい'],['vi','giao hàng','hoàn tiền']
  ]) {
    const replies = [shipping,returns,'Hi'].map(msg => templates(lang, msg + ' PRIVATE'));
    assert.match(replies[0][0].zh,/配送/);
    assert.match(replies[1][0].zh,/退货/);
    assert.match(replies[2][0].zh,/您好/);
    for (const rows of replies) {
      assert.deepEqual(Array.from(rows,r=>r.tone),['简洁','专业','安抚']);
      assert(rows.every(r=>r.zh && r.text && !r.text.includes('PRIVATE')));
      assert.equal(new Set(rows.map(r=>r.text)).size,3);
    }
  }
  assert.equal(templates('und','Hello').length, 0);
  assert.equal(templates('fr','Hello').length, 0);
});

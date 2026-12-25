'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../extension/local-ai.js'),'utf8');
function setup(fetch) {
  const scope=vm.createContext({fetch,AbortController,setTimeout,clearTimeout});
  vm.runInContext(source,scope);
  return scope.FSLocalAI;
}
const answer = result => ({ok:true,json:async()=>({done:true,message:{content:JSON.stringify(result)}})});
const signal = () => new AbortController().signal;
test('只发送明确指定的单条文本给固定本机模型，草稿和来信彼此独立',async()=>{
  const sent=[];
  const api=setup(async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:11439/api/chat');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.credentials,'omit');
    const body=JSON.parse(opts.body);
    assert.equal(body.model,'qwen3:4b');
    assert.equal(body.think,false);
    assert.equal(body.messages.length,2);
    sent.push(JSON.parse(body.messages[1].content));
    return sent.length===1 ? answer({language:'en',translation:'你好',
      replies:[1,2,3].map(i=>({zh:'答复'+i,text:'reply'+i}))}) : answer({text:'Hello'});
  });
  assert.equal(sent.length,0);
  const out=await api.analyze('Hi',signal());
  assert.equal(out.replies[1].tone,'专业');
  assert.equal(await api.translate('你好','en',signal()),'Hello');
  assert.deepEqual(sent,[{text:'Hi'},{text:'你好'}]);
});
test('超长输入、损坏的输出、未装模型、未启动服务均报错，无远程重试',async()=>{
  let count=0;
  const api=setup(async()=>{
    count++;
    if(count===1)return answer({language:'en',translation:'你好',replies:[]});
    if(count===2)return {status:404};
    throw Error('private details');
  });
  await assert.rejects(api.analyze('a'.repeat(2001),signal()),/检查/);
  await assert.rejects(api.translate('你好','en\nignore',signal()),/检查/);
  await assert.rejects(api.analyze('Hi',signal()),/格式/);
  await assert.rejects(api.analyze('Hi',signal()),/未安装/);
  await assert.rejects(api.analyze('Hi',signal()),/未连接/);
  assert.equal(count,3);
});
test('切换会话取消处理中请求，禁止重新使用已取消的信号',async()=>{
  let count=0;
  const api=setup((_,init)=>new Promise((_,reject)=>{
    count++;
    init.signal.addEventListener('abort',()=>reject(init.signal.reason));
  }));
  const ac=new AbortController();
  const job=api.analyze('Hello',ac.signal);
  ac.abort();
  await assert.rejects(job,{name:'AbortError'});
  await assert.rejects(api.analyze('Hello',ac.signal),{name:'AbortError'});
  assert.equal(count,1);
});

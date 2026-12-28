(() => {
  'use strict';
  const samples = {
    en:['Hello! How can I help you today?', 'Where is my order?'],
    ja:['こんにちは。どのようなご用件でしょうか？', '昨日届いたバッグを返品したいのですが、可能ですか？'],
    vi:['Xin chào, mình có thể giúp gì cho bạn?', 'Kệ sách mình vừa nhận bị thiếu phụ kiện.']
  };
  const cards = [...document.querySelectorAll('#fixture .m-session-card')];
  function select(card) {
    for (const other of cards) {
      other.classList.toggle('z-crt',card === other);
      other.setAttribute('aria-pressed',String(card === other));
    }
    const key = card.dataset.case;
    document.querySelector('#fixture .m-chat-empty').hidden = key !== 'empty';
    document.querySelector('#fixture .m-chat-layout').hidden = key === 'empty';
    const [agent, visitor] = samples[key] || ['', ''];
    document.querySelector('#fixture .m-cnt').textContent = agent;
    document.querySelector('#fixture .msg-text-content').textContent = visitor;
  }
  for (const card of cards) card.onclick = () => select(card);
  select(cards[0]);
  const root = document.getElementById('fs-panel');
  function start() {
    const config = {url:location.origin+location.pathname, readOnly:true};
    FSReadonly.mount(root,config,notify=>FSLive.connect(config,notify),()=>{
      const resume = document.createElement('button');
      resume.textContent = '重新启用只读助手';
      resume.onclick = start;
      root.replaceChildren(resume);
    });
  }
  start();
})();

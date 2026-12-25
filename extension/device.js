// 扩展面板和工作台的隔离脚本共用本机翻译。消息、译文和草稿均不落盘。
(() => {
  'use strict';
  // 只认完整原句。短句无法检测语种时，气泡也能直接使用已知译文。
  const samples = [
    ['en','Where is my order?', '我的订单到哪里了？'],
    ['en','I have not received my package yet.', '我还没收到包裹。'],
    ['en','Where can I enter a coupon code?', '在哪里可以填写优惠码？'],
    ['en','Can I combine two coupon codes?', '可以同时使用两个优惠码吗？'],
    ['en','Where can I find my order number?', '在哪里能找到我的订单号？'],
    ['en','Hi! I ordered a desk lamp last week.', '你好！我上周订了一盏台灯。'],
    ['en','It says “In transit”.', '上面显示“运输中”。'],
    ['en','Three days ago. It was due yesterday.', '三天前。原本应该昨天送到。'],
    ['en','Could you check my order?', '可以帮我查一下订单吗？'],
    ['ja','昨日届いたバッグを返品したいのですが、可能ですか？', '我想退掉昨天收到的包，可以吗？'],
    ['ja','注文した商品がまだ届きません。', '我订购的商品还没送到。'],
    ['ja','こんにちは。', '你好。'],
    ['ja','商品のタグは付いたままです。返品方法を教えてください。', '商品的吊牌还在，请告诉我如何退货。'],
    ['vi','Kệ sách mình vừa nhận bị thiếu phụ kiện.', '我刚收到的书架缺少配件。'],
    ['vi','Tôi vẫn chưa nhận được hàng.', '我还没有收到货。'],
    ['vi','Mình cần hỗ trợ lắp ráp.', '我需要安装方面的帮助。']
  ];
  const phrase = (text,code) => samples.find(([lang,line])=>line === text && (!code || code === lang))?.[2];
  const example = code => samples.find(([lang])=>lang === code)?.[1];
  const failure = code => Object.assign(new Error(code === 'download'
    ? '请点击下载所需的浏览器语言包。' : '此浏览器暂不支持该语言的本机翻译。'), {code});
  function language(code) {
    try {
      const tag = new Intl.Locale(code);
      if (tag.language !== 'zh') return tag.language || 'und';
      return tag.maximize().script === 'Hant' ? 'zh-Hant' : 'zh';
    } catch { return 'und'; }
  }

  // availability 不接受 signal。中途取消立即退出，迟到的实例仍需释放。
  async function use(api, options, signal, allowDownload, run) {
    signal?.throwIfAborted();
    if (!api) throw failure('unavailable');
    let model, cancel;
    const aborted = new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal?.addEventListener('abort', cancel, {once:true});
    });
    try {
      const state = await Promise.race([api.availability(options), aborted]);
      signal?.throwIfAborted();
      if (state !== 'available') {
        if (state !== 'downloadable' && state !== 'downloading') throw failure('unavailable');
        if (allowDownload !== true || !globalThis.navigator?.userActivation?.isActive)
          throw failure('download');
      }
      const ready = api.create({...options,signal}).then(instance => {
        if (signal?.aborted) instance.destroy();
        else model = instance;
      });
      await Promise.race([ready, aborted]);
      signal?.throwIfAborted();
      const result = await Promise.race([run(model), aborted]);
      signal?.throwIfAborted();
      return result;
    } finally {
      signal?.removeEventListener('abort', cancel);
      model?.destroy();
    }
  }

  function shortText(text) {
    const clean = text.toLowerCase().normalize('NFC').replace(/https?:\/\/\S+|\S+@\S+/gu, ' ');
    if (/[ぁ-ゖァ-ヺ]/u.test(clean)) return 'ja';
    if (/[가-힣]/u.test(clean)) return 'ko';
    if (/[\u3400-\u9fff]/u.test(clean)) return 'zh';
    if (/[ạ-ỹơưđ]|xin chào|cảm ơn|hoàn tiền|giao hàng/u.test(clean)) return 'vi';
    if (/\b(?:hello|hi|thanks|thank you|order|tracking|shipping|shipment|delivery|refund|exchange|return|package|parcel|received|please|where|when|could|would|coupons?|coins?|discount|payment|promo code|checkout|how do i|can i)\b/.test(clean)) return 'en';
    return 'und';
  }
  async function detect(text, signal) {
    signal?.throwIfAborted();
    if (typeof text !== 'string' || !/\p{Letter}/u.test(text)) return 'und';
    const known = samples.find(([,line])=>line === text);
    if (known) return known[0];
    const fallback = shortText(text);
    if (fallback !== 'und' && text.length < 32) return fallback;
    try {
      const [best] = await use(globalThis.LanguageDetector, {}, signal, false,
        model => model.detect(text,{signal}));
      const tag = language(best?.detectedLanguage);
      if (best?.confidence >= 0.65 && tag !== 'und') return tag;
    } catch { signal?.throwIfAborted(); }
    return fallback;
  }
  async function translate(text, source, target, signal, allowDownload = false) {
    signal?.throwIfAborted();
    const from = language(source), to = language(target);
    if (typeof text !== 'string' || !text.trim() || from === 'und' || to === 'und')
      throw failure('unavailable');
    if (from === to) return text;
    const options = {sourceLanguage:from === 'zh' ? 'zh-Hans' : from,
      targetLanguage:to === 'zh' ? 'zh-Hans' : to};
    try {
      const value = await use(globalThis.Translator, options, signal, allowDownload,
        model => model.translate(text,{signal}));
      if (typeof value === 'string' && value.trim()) return value.trim();
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.code === 'download') throw failure('download');
    }
    throw failure('unavailable');
  }

  // 按语气排列的固定话术。仅使用关键词分类，不将来信拼接到回复中。
  const tones = ['简洁','专业','安抚'];
  const phrases = {
    shipping: {
      zh:['请问您想查发货时间还是配送进度？','方便告知订单页显示的最新物流状态吗？无需提供个人信息。','理解您想尽快收到包裹的心情。请问物流多久没有更新了？'],
      en:['Are you checking the shipping date or delivery progress?', 'What is the latest tracking status on your order page? Please omit any personal details.', 'I understand you’re eager to receive your package. How long has it been since the last tracking update?'],
      ja:['発送日と配送状況のどちらをご確認されたいですか？','注文ページに表示されている最新の配送状況を教えていただけますか？個人情報は不要です。','早くお受け取りになりたいお気持ち、お察しします。配送状況が更新されなくなってどのくらいですか？'],
      vi:['Bạn muốn kiểm tra ngày gửi hàng hay tiến độ giao hàng?', 'Bạn có thể cho biết trạng thái vận chuyển mới nhất trên trang đơn hàng không? Vui lòng không gửi thông tin cá nhân.', 'Mình hiểu bạn đang mong nhận được hàng. Đã bao lâu rồi trạng thái vận chuyển chưa được cập nhật?']
    },
    returns: {
      zh:['请问您想退货、换货还是查询退款？','请简要说明商品情况和您希望的处理方式。','理解您的顾虑。您在退换货或退款的哪一步遇到了困难？'],
      en:['Would you like to return an item, exchange it, or check a refund?', 'Could you briefly describe the condition of the item and how you’d like to resolve this?', 'I understand your concern. Which step of the return, exchange or refund process are you having trouble with?'],
      ja:['返品、交換、返金の確認のどれをご希望ですか？','商品の状態とご希望の対応を簡単にお聞かせいただけますか？','ご心配なお気持ち、お察しします。返品・交換・返金のお手続きのどの段階でお困りですか？'],
      vi:['Bạn muốn trả hàng, đổi hàng hay kiểm tra khoản hoàn tiền?', 'Bạn có thể mô tả ngắn gọn tình trạng sản phẩm và cách bạn muốn giải quyết không?', 'Mình hiểu bạn đang lo lắng. Bạn gặp khó khăn ở bước nào khi đổi trả hàng hoặc nhận tiền hoàn?']
    },
    general: {
      zh:['您好，有什么可以帮您？','请简要说明您遇到的问题以及期望的结果。','感谢您的联系。您最希望先解决哪个问题？'],
      en:['Hello, how can I help?', 'Could you briefly describe the issue and the outcome you’d like?', 'Thank you for reaching out. Which issue would you like to address first?'],
      ja:['こんにちは。どのようなご用件でしょうか？','お困りの点とご希望を簡単にお聞かせいただけますか？','お問い合わせありがとうございます。まずどの点から解決したいですか？'],
      vi:['Xin chào, mình có thể giúp gì cho bạn?', 'Bạn có thể mô tả ngắn gọn vấn đề và kết quả mong muốn không?', 'Cảm ơn bạn đã liên hệ. Bạn muốn giải quyết vấn đề nào trước?']
    }
  };
  function templates(code, text = '') {
    const lang = language(code);
    const topic = /\b(?:returns?|returning|refunds?|exchange[sd]?)\b|退[货貨換换款]|换货|換貨|交換|返[品金]|trả hàng|đổi hàng|hoàn tiền/iu.test(text)
      ? phrases.returns : /\b(?:track(?:ing)?|ship(?:ping|ped|ment)?|delivery|deliver(?:ed)?|parcel|package|order)\b|物流|运单|配送|快递|发货|包裹|到货|発送|配達|追跡|届[いきくか]|荷物|giao hàng|nhận được hàng|đơn hàng|vận chuyển/iu.test(text)
        ? phrases.shipping : phrases.general;
    if (!Object.hasOwn(topic,lang)) return [];
    return tones.map((tone,i) => ({tone, zh:topic.zh[i], text:topic[lang][i]}));
  }
  globalThis.FSDevice = Object.freeze({detect,translate,templates,phrase,example});
})();

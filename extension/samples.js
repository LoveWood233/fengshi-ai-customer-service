// 仅供离线演示。会话、人物、译文和建议回复均为预设示例。
globalThis.FS_SAMPLES = [
  {
    id: '8310001', name: 'Mia Ellis', lang: 'en', topic: '订单未发货',
    messages: [
      { from: 'client', text: 'I ordered a desk lamp three days ago. Has it shipped yet?', zh: '我三天前订了一盏台灯，发货了吗？' },
      { from: 'staff', text: 'What status do you see on the order page?', zh: '请问订单页面上显示的状态是什么？' },
      { from: 'client', text: 'It still says “Processing”. I need it by Friday.', zh: '还是显示“处理中”。我周五前就要用。' }
    ],
    next: { from: 'client', text: 'I haven’t received a tracking number either.', zh: '我也还没收到物流单号。' },
    replies: [
      { tone: '简洁', zh: '能提供一下订单号吗？我帮您查一下发货进度。', text: 'Could you share your order number so I can check the shipping status?' },
      { tone: '专业', zh: '请提供订单号，我可以帮您核实发货状态，看看是否已有预计送达日期。', text: 'Please send your order number so I can check whether it has shipped and if there’s an estimated delivery date.' },
      { tone: '安抚', zh: '抱歉让您久等了。我知道您周五前就要用，方便发一下订单号让我帮您查查吗？', text: 'I’m sorry for the wait. I know you need it by Friday. Could you send me your order number so I can look into it?' }
    ],
    draft: { zh: '请发一下订单号，我帮您核实物流信息。', text: 'Please send me your order number so I can check the tracking details.' }
  },
  {
    id: '8310002', name: '小森 結衣', lang: 'ja', topic: '退货咨询',
    messages: [
      { from: 'client', text: '昨日届いたバッグを返品したいのですが、可能ですか？', zh: '我想退掉昨天收到的包，可以吗？' },
      { from: 'staff', text: '差し支えなければ、返品の理由をお聞かせいただけますか？', zh: '方便的话，可以说一下退货原因吗？' },
      { from: 'client', text: '思っていたより小さくて、まだ使っていません。', zh: '比想象中小，还没用过。' }
    ],
    next: { from: 'client', text: 'タグも付いたままです。送料は自己負担ですか？', zh: '吊牌也还在。退货运费要自己承担吗？' },
    replies: [
      { tone: '简洁', zh: '请提供订单号，我帮您确认退货条件和运费。', text: '返品条件と返送料を確認しますので、注文番号を教えていただけますか？' },
      { tone: '专业', zh: '退货条件和运费承担方式需根据订单核实。方便提供订单号吗？', text: '返品の可否と返送料のご負担について、ご注文内容をもとに確認いたします。注文番号をお知らせいただけますか？' },
      { tone: '安抚', zh: '很遗憾尺寸不合您的预期。方便提供订单号吗？我帮您核实退货手续和运费。', text: 'サイズがご期待に沿えず申し訳ございません。返品手続きと返送料を確認しますので、注文番号をお伺いできますか？' }
    ],
    draft: { zh: '方便提供订单号吗？我帮您确认能否退货。', text: '返品が可能か確認しますので、注文番号を教えていただけますか？' }
  },
  {
    id: '8310003', name: 'Linh An', lang: 'vi', topic: '产品缺件',
    messages: [
      { from: 'client', text: 'Kệ sách mình vừa nhận bị thiếu phụ kiện.', zh: '我刚收到的书架缺了配件。' },
      { from: 'staff', text: 'Bạn cho mình biết cụ thể thiếu phụ kiện nào được không?', zh: '能告诉我具体缺了什么配件吗？' },
      { from: 'client', text: 'Thiếu hai con ốc vít nên mình chưa lắp được kệ.', zh: '少了两颗螺丝，所以书架还没法装。' }
    ],
    next: { from: 'client', text: 'Trong hướng dẫn, hai con vít này có ký hiệu B.', zh: '说明书上这两颗螺丝的编号是 B。' },
    replies: [
      { tone: '简洁', zh: '请发一下订单号，我帮您核实缺少的螺丝。', text: 'Bạn gửi mình mã đơn hàng để mình kiểm tra hai con vít bị thiếu nhé.' },
      { tone: '专业', zh: '请提供订单号和说明书中配件清单的照片，以便核对型号和补寄方式。', text: 'Bạn vui lòng gửi mã đơn hàng và ảnh danh sách phụ kiện trong hướng dẫn để mình kiểm tra loại vít và phương án gửi bổ sung nhé.' },
      { tone: '安抚', zh: '很抱歉缺少螺丝耽误您安装了。请发一下订单号，我帮您看看能否补寄。', text: 'Rất tiếc vì thiếu vít khiến bạn chưa lắp được kệ. Bạn gửi mình mã đơn hàng để mình kiểm tra xem có thể gửi bổ sung không nhé.' }
    ],
    draft: { zh: '请发一下订单号和配件清单照片。', text: 'Bạn vui lòng gửi mã đơn hàng và ảnh danh sách phụ kiện nhé.' }
  }
];

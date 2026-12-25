// 虚构培训样例，仅用于本机验证匹配和上下文处理。
// 本地检索不读取浏览器或页面，不调用外部服务，也不代替正式发布校验。
(() => {
  'use strict';
  const catalog = [
    {
      "id": "A03",
      "question": "练习页面的安全码如何保管？",
      "aliases": [
        "演示验证码应该给谁看？",
        "安全练习中的备用码放哪里？"
      ],
      "answer": "练习时请用虚构占位符，真实安全码应由本人保管。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "A15",
      "question": "练习市场入口为什么是灰色？",
      "aliases": [
        "沙盒里的市场在哪开启？"
      ],
      "answer": "可在练习角色的权限页切换市场入口的显示状态。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "C01",
      "question": "体验商店怎样选金币包？",
      "aliases": [
        "演示币从什么地方选？",
        "如何找到练习金币商品？"
      ],
      "answer": "请在练习商店选择金币包，再检查预览中的数量。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "C02",
      "question": "练习券可以加在什么位置？",
      "aliases": [
        "模拟结算如何录入优惠码？",
        "在哪里输入一张练习券？"
      ],
      "answer": "在模拟结算页展开练习券选项，输入示例代码即可预览折扣。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "C13",
      "question": "演示页上的风险颜色怎么看？",
      "aliases": [
        "模拟角色风险标识有什么用？",
        "练习模式的风险提示是什么？"
      ],
      "answer": "颜色仅用于说明训练场景，无法推断实际账号的状态。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "C16",
      "question": "模拟收银台提供哪些付款选项？",
      "aliases": [
        "练习付款从哪里选择渠道？"
      ],
      "answer": "请使用演示收银台的模拟渠道，不要录入真实支付信息。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "C21",
      "question": "练习供货入口在哪页？",
      "aliases": [
        "模拟供应商去哪里登记？",
        "如何查看供货练习表格？"
      ],
      "answer": "请从演示目录打开供应商练习表，只使用虚构资料。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "C25",
      "question": "练习包里的 K 和 M 怎样换算？",
      "aliases": [
        "10K 代表多少点数？",
        "100K 对应多少点数？",
        "练习积分的 M 是多少？"
      ],
      "answer": "在本练习中 K 表示千，M 表示百万，100K 表示十万点。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "C26",
      "question": "哪里能预览会员标记？",
      "aliases": [
        "怎么切换模拟会员类型？"
      ],
      "answer": "演示账户可从角色面板预览会员标签。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "E03",
      "question": "练习道具从哪里挑选？",
      "aliases": [
        "怎样在模拟商店选装备？"
      ],
      "answer": "打开示例货架的道具页，选择一件装备预览信息。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "R19",
      "question": "语言演练能切换语种吗？",
      "aliases": [
        "练习时如何更换提问语言？"
      ],
      "answer": "请切换到不同语言的示例访客，再查看该条消息的译文。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "R20",
      "question": "教学用角色编号在哪里？",
      "aliases": [
        "如何查看沙盒玩家编号？",
        "练习用的用户标记在哪看？"
      ],
      "answer": "打开虚构角色卡，在头像右侧查看演示编号。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "R25",
      "question": "示例订单的单号在哪里查看？",
      "aliases": [
        "演练清单如何找订单号？",
        "练习小票的编号放在哪？"
      ],
      "answer": "请在练习小票的标题下方查看示例编号。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "T03",
      "question": "练习时钟显示的是预计时间吗？",
      "aliases": [
        "怎样理解模拟完成时间？"
      ],
      "answer": "练习时钟仅用于演示时间变化，不代表实际交付安排。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "T10",
      "question": "如何练习处理处罚后的退款咨询？",
      "aliases": [
        "模拟补偿流程可以演练吗？"
      ],
      "answer": "请记录练习场景并由培训人员核对，不作实际补偿承诺。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "T12",
      "question": "两轮练习之间需要等待多久？",
      "aliases": [
        "练习订单可重复创建吗？"
      ],
      "answer": "可重置当前样本再开始下一次练习。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    },
    {
      "id": "T19",
      "question": "演练中遇到可疑邮件怎么办？",
      "aliases": [
        "怎么识别练习用的登录通知？"
      ],
      "answer": "请向培训人员确认演示入口，勿点击未知链接或填写个人资料。",
      "when": "仅限虚构的客服培训场景。",
      "guard": "请勿把演示答案用于真实客户。"
    }
  ];

  // 检索词不是发布别名。多组线索须同时出现，避免只凭「账号」或「订单」推荐某个答案。
  const rules = {
    A03:['安全验证', /验证码|双重认证|备用码|两步验证|\b(?:2fa|otp|verification code|backup code|two.factor|(?:give|share|send|post|paste).{0,24}password)\b|認証コード|二段階認証|mã xác minh|mã otp/],
    A15:['市场权限', /交易市场|转会市场|\b(?:transfer market|trading market|market access)\b|移籍市場|thị trường chuyển nhượng/],
    C01:['购买游戏币', /购买|买|下单|\b(?:buy|order|purchase|get|buying)\b|購入|買|mua/, /金币|游戏币|\b(?:coins?|gold|gil|game currency|credits)\b|コイン|ゴールド|vàng|tiền game|mua xu/],
    C02:['优惠与折扣', /优惠码|折扣码|优惠券|代金券|优惠叠加|\b(?:coupons?|vouchers?|promo(?:tion(?:al)?)? codes?|discounts?|discount codes?)\b|クーポン|割引コード|mã giảm giá|mã khuyến mãi/],
    C13:['账号风险', /封号|封禁|封停|\b(?:bans?|banned|suspension)\b|アカウント停止|khóa tài khoản/, /概率|风险|保证|会不会|会被|\b(?:risks?|chance|odds|likely|guarantee|can i|will i)\b|リスク|確率|nguy cơ|đảm bảo/],
    C16:['付款渠道', /付款方式|支付方式|支付渠道|怎么付款|怎么支付|可以用.{0,12}付款|\b(?:payment (?:options?|methods?)|pay (?:by|with|using|via)|how (?:do|can) i pay|do you accept)\b|支払い方法|決済方法|phương thức thanh toán|thanh toán bằng/],
    C21:['联系采购', /供货|联系采购|出售|卖金币|卖游戏币|\b(?:sell|selling|supplier|procurement)\b|売りたい|売却|bán (?:xu|vàng|vật phẩm)/],
    C25:['数量与单位', /(?:\d\s*[km](?![a-z])|(?:^|[^a-z])k\s*(?:和|与|、|及|[\/&]|and|or|と|và)\s*m(?![a-z]))/, /单位|多少|意思|代表|换算|\b(?:mean|means|stand for|how many|how much|equal|units?)\b|意味|いくら|何枚|nghĩa|bao nhiêu/],
    C26:['FC Points 会员', /\bfc\s*points?\b|fc点数|fcポイント/, /会员|会員|\b(?:members?|membership|ea play)\b|thành viên/],
    E03:['购买道具', /购买|买|下单|\b(?:buy|order|purchase|buying)\b|購入|買|mua/, /道具|装备|\b(?:items?|gear|equipment)\b|アイテム|vật phẩm/],
    R19:['咨询语言', /熟悉的语言|自己的语言|能用.{1,5}语|可以用.{1,5}语|\b(?:my (?:own )?language|what languages|(?:speak|chat|write|talk) (?:in )?(?:english|chinese|japanese|vietnamese|spanish|french|german))\b|日本語で|ngôn ngữ|tiếng việt/],
    R20:['Monopoly GO 用户 ID', /monopoly\s*go|大富翁\s*go|モノポリー/, /\bid\b|用户id|ユーザーid|user\s*id|邀请链接|invite link|mã người dùng/],
    R25:['查找订单号', /订单号|单号|\border (?:number|id|no)\b|注文番号|mã đơn hàng/, /哪里|哪儿|查找|找不到|在哪|怎么看|\b(?:find|locate|where|see|look up)\b|どこ|確認方法|ở đâu|tìm/],
    T03:['预计时间', /预计时间|预计.{0,6}完成时间|估计时间|\b(?:estimated (?:time|delivery|completion)|delivery estimate|eta)\b|予定時間|予定時刻|thời gian dự kiến/],
    T10:['处罚与补偿', /处罚|封号|封禁|封停|\b(?:bans?|banned|penalty|suspension|suspended)\b|アカウント停止|khóa tài khoản/, /退款|赔偿|补偿|\b(?:refund\w*|compensat\w*|money back)\b|返金|補償|hoàn tiền|bồi thường/],
    T12:['再次下单间隔', /下单间隔|冷却|再次下单|再下单|两次下单|\b(?:cooldown|cool.down|between (?:orders|purchases)|order again|before (?:placing )?(?:another|my next) order)\b|再注文|クールダウン|đặt (?:hàng )?lại/],
    T19:['邮件验证', /邮件|邮箱|\be-?mail\b|メール|thư điện tử/, /登录|资料|密码|凭据|\b(?:login|credentials|password|account details|log in)\b|ログイン|パスワード|mật khẩu|đăng nhập/]
  };

  // 短关键词只用于手动检索，不为一句宽泛的来信做自动推荐。
  const keywords = {
    A03:'security 2fa otp password 安全認証 bảo mật',
    A15:'transfer market access quyền truy cập',
    C01:'buy purchase coins currency gold 購入 コイン mua xu vàng',
    C02:'coupon code discount promo voucher 割引 giảm giá',
    C13:'ban banned risk account リスク rủi ro',
    C16:'pay payment methods paypal card 決済 thanh toán',
    C21:'sell trade supplier 買取 bán',
    C25:'units amount coins 100k 1m 数量 đơn vị',
    C26:'fc points membership ea play 会員 thành viên',
    E03:'buy purchase items equipment 購入 アイテム vật phẩm',
    R19:'language chat 言語 ngôn ngữ',
    R20:'monopoly go user id uid',
    R25:'order number order id 注文番号 mã đơn hàng',
    T03:'estimated time delivery shipping eta 配送 thời gian',
    T10:'refund compensation banned 返金 hoàn tiền',
    T12:'cooldown order again 再注文 đặt lại',
    T19:'email phishing password credentials メール mật khẩu'
  };

  // 归一化保留单词之间的空格。例如「100K 是」与「100K是」是不同问法。
  function normalize(text) {
    return typeof text === 'string' ? text.normalize('NFKC').toLowerCase().trim()
      .replace(/\s+/gu,' ').replace(/[?!.。]+$/u,'') : '';
  }
  const index = catalog.map(row => {
    const [topic,...patterns] = rules[row.id];
    return {
      row, topic, patterns,
      forms:[row.question,...row.aliases].map(normalize),
      details:[topic,row.when,row.guard,row.answer,keywords[row.id]].map(normalize)
    };
  });
  function find(query, manual) {
    // 空检索展示整个快照。自动匹配只接受完整问法或指定意图。
    const hits = [];
    for (const {row,forms,patterns,details} of index) {
      const exact = forms.includes(query);
      let score = 0;
      if (exact) score = 6;
      else if (manual && row.id.toLowerCase() === query) score = 4;
      else if (patterns.every(pattern=>pattern.test(query))) {
        // 具体的处罚与风险问题优先于宽泛的购买流程。
        score = row.id==='T10' ? 5 : row.id==='C13' ? 4 : 3;
      }
      else if (manual && forms.some(form=>form.includes(query))) score = 2;
      else if (manual && details.some(field=>field.includes(query))) score = 1;
      if (score) hits.push({score,row,exact});
    }
    const exactOnly = !manual && hits.some(hit=>hit.exact);
    return hits.filter(hit=>!exactOnly || hit.exact).sort((a,b)=>b.score-a.score).map(({row,exact})=>{
      const {id,question,answer,when,guard} = row;
      return {id,question,answer,when,guard,exact};
    });
  }
  function search(query = '') {
    if (typeof query !== 'string') return [];
    const term = normalize(query);
    if (query.trim() && !term) return [];
    return find(term,true);
  }

  // 区分一般咨询和实际办理。只给坐席检查项，不确认任何订单结果或业务动作。
  const security = /泄露|盗号|被盗|异常登录|陌生登录|钓鱼|被黑|被骗|已经发了(?:密码|验证码)|(?:密码|验证码|备用码|登录口令)\s*(?:是|为|[:=])\s*\S+|\b(?:hacked|phishing|stolen|compromised|leaked|unauthorized login|suspicious login)\b|\b(?:password|passcode|otp|verification code|backup code)\s*(?:is\b|[:=])\s*\S+|\b(?:otp|code)\s+\d{4,8}\b|不正ログイン|乗っ取|bị hack|lộ mật khẩu/;
  const sharedSecret = /\b(?:shared|sent|gave|posted|pasted) (?:you |them |someone )?(?:my |the )?(?:password|passcode|otp|verification code|backup code)\b|(?:发了|发送了|提供了|透露了)(?:我的)?(?:密码|验证码|备用码)/;
  const escalate = /人工客服|转人工|真人客服|投诉|找主管|已被封号|账号被封|我的.{0,5}被封|\b(?:human (?:agent|support|help|representative)|real (?:agent|person)|live agent|supervisor|complaint|(?:want|need|connect me with) (?:a )?human|(?:talk|speak) to (?:an? |a human )?(?:agent|person|human)|(?:got|was|has been|is) (?:banned|suspended))\b|担当者|オペレーター|nhân viên hỗ trợ|gặp nhân viên/;
  const refund = /退款|退钱|退货|取消订单|撤单|拒付|\b(?:refund\w*|chargeback|money back|cancel\w* (?:my |the |this )?order)\b|返金|返品|キャンセル|hoàn tiền|hủy đơn/;
  const payment = /已付款|付过款|已支付|已经付|扣款|支付失败|支付成功|付款成功|付款确认|重复支付|已下单|\b(?:paid|charged|payment (?:failed|pending|status|declined|confirmation)|transaction failed)\b|支払った|決済済|đã thanh toán|bị trừ tiền/;
  const couponIssue = /(?:优惠码|折扣码|优惠券|代金券).{0,8}(?:无效|用不了|不能用|失效|过期)|\b(?:coupons?|vouchers?|promo(?:tion(?:al)?)? codes?|discount codes?)\b.{0,24}\b(?:failed|invalid|expired|rejected|not (?:working|valid|applied)|(?:doesn['’]t|won['’]t|didn['’]t) work)\b/;
  const delivery = /查单|查订单|我的订单|这笔订单|这个订单|物流|进度|催单|催发货|没到|未到|多久到|没收到|未收到|未发货|已发货|延误|少了|订单.{0,6}(?:有问题|异常|还要多久|什么时候|怎么样|如何了)|\b(?:where(?:'s| is| are) my (?:order|package|coins?|items?)|my (?:order|delivery|purchase|payment(?! (?:options?|methods?)))\b|ordered|order status|tracking|track my|delayed|not delivered|not received|never received|(?:did not|didn['’]t) receive|haven't received|hasn't arrived|still waiting|missing (?:coins?|items?)|(?:coins?|items?) (?:is |are )?missing|expedite|speed up|how much longer|when will|when can i get|delivery progress)\b|届いてい|届きません|まだ届|配送状況|注文状況|未着|chưa nhận|chưa giao|đơn hàng của tôi|tiến độ giao/;
  const identifier = /(?:订单号|单号|order\s*(?:id|number|no)?|sim|mmoexp|注文番号|mã đơn hàng)\s*(?:为|是|is)?\s*[#:\-]?\s*\d{3,}|(?:^|\s)#\d{3,}\b|[^\s@]@[^\s@.]+\.[^\s@]/;
  // 只在明确的订单号标签后识别字母数字混排编号，避免把购买商品名当作单号。
  const orderCode = /(?:订单号|订单编号|单号|\border (?:id|number|no)\b\.?|\border(?=\s*[:#=])|注文番号|mã đơn hàng)\s*(?:为|是|is)?\s*[:#=]?\s*(?=[a-z0-9_-]{0,62}\d)[a-z][a-z0-9_-]{2,63}(?![a-z0-9_-])/;
  const shipping = /发货时间|发货了吗|还没发|还没收|款没到|\b(?:shipping|delivery (?:time|status)|how long.{0,40}(?:deliver\w*|arrive|receive)|late delivery|not yet received|haven’t received|hasn’t arrived)\b|発送状況|khi nào.{0,40}giao/;
  const staffCheck = /正在查单|正在核对订单|正在核实订单|\b(?:checking|reviewing|investigating) (?:your |the )?(?:order|payment|delivery|refund)\b/;
  const resolved = /问题解决了|订单已解决|已经收到了|已收到货|不用再查|已到账了|\b(?:order (?:is )?resolved|issue (?:is )?resolved|i (?:have )?received (?:it|my order)|i got it now|my order arrived|problem solved)\b|解決しました|đã nhận được hàng/;

  function risk(text, matches) {
    // 独立的数字优惠码不等同于验证码。若同句另有凭据或泄露线索，仍优先核查安全。
    const sensitive = text.replace(/\b(?:coupon|discount|promo(?:tion(?:al)?)?) code \d{4,8}\b/g,'');
    if (security.test(sensitive) || sharedSecret.test(text)) return '安全核查';
    if (escalate.test(text)) return '人工协助';
    if (identifier.test(text) || orderCode.test(text)) return '订单线索';
    if (matches.some(row=>row.exact)) return '';
    if (payment.test(text) || couponIssue.test(text)) return '支付核查';
    const policy = matches.some(row=>row.id==='T10') &&
      /如果|假如|是否保证|\b(?:if|guarantee\w*)\b|場合|nếu/.test(text);
    if (refund.test(text) && !policy) return '退款与售后';
    // 只排除找单号和确认收货的词组，同一句未解决的进度问题仍要核单。
    let progress = text.replace(resolved,'');
    if (matches.some(row=>row.id==='R25'))
      progress = progress.replace(/我的订单号|\bmy order (?:number|id|no)\b|mã đơn hàng của tôi/g,'');
    if (shipping.test(progress) || delivery.test(progress)) return '订单进度';
    return '';
  }

  function lookup(text,context = []) {
    const query = normalize(text);
    const empty = {matches:[],route:'none',warning:'',topic:''};
    if (!query) return empty;
    const matches = find(query,false).slice(0,3);
    const history = Array.isArray(context) ? context.slice(-50).filter(row=>
      (row?.from === 'visitor' || row?.from === 'staff') && typeof row.text === 'string') : [];
    const last = history.findLastIndex(row=>row.from==='visitor');
    const anchored = last >= 0 && normalize(history[last].text) === query;
    const previous = anchored ? history.slice(0,last) : history;
    let outstanding = '';
    for (const row of previous) {
      const line = normalize(row.text);
      if (row.from === 'staff' && !outstanding && staffCheck.test(line)) outstanding = '订单进度';
      else if (row.from === 'visitor') {
        const signal = risk(line,find(line,false));
        // “收到了，但要退款”只结束旧的进度问题，不能消除新诉求或账户安全风险。
        if (outstanding !== '安全核查' && (signal || resolved.test(line))) outstanding = signal;
      }
    }
    const signal = risk(query,matches);
    let topic = signal || outstanding;
    if (outstanding === '安全核查') topic = outstanding;
    if (topic === '安全核查') return {
      route:'human',topic,matches:[],
      warning:'可能涉及凭据或账户异常。请勿复制或转发敏感内容，交账户安全人员核实。'
    };
    if (anchored && last < history.length-1) return {
      route:'none',topic:'客服已回复',matches:[],warning:'这条来信后已有客服回复，请先核对最新对话。'
    };
    if (topic === '人工协助') return {
      route:'human',topic,matches:[],
      warning:'请核对具体诉求与可用的人工渠道。没有接手记录时，不要承诺已转接。'
    };
    if (topic) return {
      route:'order',topic,matches,
      warning:(outstanding && !signal ? '前文有待核实的业务线索。' : '') +
        (topic === '退款与售后' ? '请先核实订单归属和售后回执，不要承诺退款或到账。' :
          '请先核实客户身份、订单归属和最新记录，不要重复索取已提供的资料。')
    };
    if (!matches.length) return empty;
    return {
      route:'reference',matches,topic:rules[matches[0].id][0],
      warning:(!anchored || !previous.length ? '上下文有限，请核实是否有待办事项。' : '') +
        (matches[0].exact ? '中文问法匹配，仅供人工核对。' : '相关中文资料仅供参考，改写或译文需人工核对。')
    };
  }
  globalThis.FSMmoexp = Object.freeze({lookup,search});
})();

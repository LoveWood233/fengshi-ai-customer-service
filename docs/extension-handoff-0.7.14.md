# 丰实七鱼客服助手 0.7.14 交接

[项目首页](../README.md) · [坐席手册](../EXTENSION.md) · [普通版安装包](../dist/fengshi-assistant-0.7.14.zip)

本次交付包含浏览器扩展、离线工作台源码、打包脚本和测试。坐席服务需要单独部署。仓库中的安装包可直接演练界面和模拟订单，连接业务服务需要在受控环境中构建现场版。

## 先确认使用场景

| 任务 | 从哪里开始 | 应看到的结果 |
| --- | --- | --- |
| 在新电脑上预览 | 解压普通版，加载含 `manifest.json` 的目录。执行 `python -B qiyu_offline.py --serve` | 在[模拟工作台](http://127.0.0.1:18769/qiyu-staff-offline.html)手动点扩展图标后出现助手，无需七鱼账号 |
| 支持真实坐席 | 按下文构建现场版，确认扩展说明标有「现场版」 | 在已授权租户的七鱼聊天页自动加载，核对资料后可只读查单 |
| 排查界面与对话 | 先用虚构的 Robin、Mia Chen 和模拟来信复现 | 确认选中访客、订单和提示文字一致，切换会话后不显示前一位客户的结果 |

**0.7.14 的界面变化**　「自动填客户资料」开关和自动保存提示已隐藏。面板默认不创建这组控件，底层表单处理与测试仍保留。读取访客资料、按邮箱查单和手动填入空白回复框不受影响。插件不会点击七鱼的发送按钮。

## 普通版构建

从项目根目录运行。打包脚本使用 Python 标准库，已用 Python 3.13 验证。

```sh
python -B qiyu_extension_local.py pack
python -B -m zipfile -t dist/fengshi-assistant-0.7.14.zip
```

[打包脚本](../qiyu_extension_local.py)中的 `FILES` 是发布清单。ZIP 根目录共有 25 个文件，包括清单和 24 个运行资源。后台入口是 `worker.js`，站点权限只有 `https://*.servehub.aiconn.com/*`。构建使用固定归档时间和统一换行。下载校验值见[首页](../README.md)。

不要手动压缩整个 `extension/` 或 `dist/` 目录。普通包不包含 `datacenter.js`、`site-worker.js`、现场地址或凭据。清单中的 `key` 是固定扩展标识所用的公钥，不能用作服务授权。

## 现场版构建

由获授权的维护者在受控设备上完成。先向服务管理员核对租户、服务来源和插件专用访问凭据。普通版构建不需要以下两个文件。

| 本机文件 | 格式和约束 |
| --- | --- |
| `.qiyu/mmoexp-origin.local.txt` | UTF-8 单行 HTTPS 来源，例如 `https://support.example.invalid`。不含路径、端口、末尾斜杠、账号、查询参数或通配符。请先核对服务归属，该地址会收到授权请求。 |
| `.qiyu/mmoexp-site.local.json` | UTF-8 JSON 对象。字段 `tenant` 为单层租户主机名，字段 `access` 为服务管理员发放的 48 位访问凭据，允许 ASCII 字母、数字、下划线和连字符。不要使用七鱼应用密钥、管理员密码、中台凭据或模型密钥。 |

两个文件都由 Git 忽略。已有授权文件可以保留，使用此仓库重新构建时另行提供地址文件。下例中的域名均为占位符。请使用实际获授权的租户名，命令行中无需填写任何密钥。

```sh
python -B qiyu_extension_local.py pack-site --tenant demo.servehub.aiconn.com
```

1. 打包脚本核对租户，向清单添加单个服务来源，并在本地生成 `dist/fengshi-assistant-0.7.14-site/`。如果目录已存在，脚本会停止。建议使用新的受控工作副本复建，保留原安装目录以便回退。
2. 在扩展管理页停用旧版，加载新目录，确认版本、现场版标记和站点授权，再刷新工作台。浏览器能自动加载界面的站点范围比服务授权范围宽。只有绑定租户可使用真实服务。
3. `site-worker.js` 含可读的访问凭据。不要把现场目录、截图、日志或浏览器请求头放入 Git、工单或公开分发包。若凭据泄露，应由服务管理员撤销并重新签发，再构建现场版。

## 模块与数据流

| 入口 | 维护重点 |
| --- | --- |
| [core.js](../extension/core.js)、[worker.js](../extension/worker.js)、[launcher.js](../extension/launcher.js) | 核对 HTTPS 来源及聊天路径，绑定当前顶层文档，处理自动加载和手动启动 |
| [dock.js](../extension/dock.js)、[embedded.js](../extension/embedded.js)、[panel.js](../extension/panel.js) | 页内面板、扩展端口和侧栏。文档变化时断开旧连接 |
| [live.js](../extension/live.js)、[conversation.js](../extension/conversation.js) | 当前会话、消息归属、正文提取、敏感字段遮蔽、推荐上下文与生成次数 |
| [readonly.js](../extension/readonly.js)、[cs.js](../extension/cs.js)、[bubbles.js](../extension/bubbles.js)、[forms.js](../extension/forms.js) | 面板展示、逐条翻译、建议和草稿，手动填入前再核对会话与输入框 |
| [visitor.js](../extension/visitor.js)、[order-data.js](../extension/order-data.js)、[orders.js](../extension/orders.js) | 访客识别、风险评级、按会话缓存、排序和明细。订单号规则见 [order-rules.js](../extension/order-rules.js) |
| [datacenter.js](../extension/datacenter.js)、[feedback.js](../extension/feedback.js) | 现场后台请求、租户及调用方检查、错误提示和手动反馈 |
| [qiyu_offline.py](../qiyu_offline.py)、[offline.js](../extension_demo/offline.js)、[order-samples.js](../extension/order-samples.js) | 独立模拟工作台和虚构订单。调试页本身不注入助手 |

正式工作台匹配主域和子域的 `/chat`、`/chat/`，允许普通查询参数。含锚点、非默认端口、嵌套页面和登录页不会自动启动。点「停止辅助」后，在同一页面手动点工具栏图标或刷新可恢复。

### 订单与身份

- 从当前选中卡片和客户资料核对邮箱。缺少归属标识时，先比对唯一姓名和未编辑的邮箱，等待约一秒后复查。姓名不唯一时由坐席手动确认。聊天中出现的邮箱不直接用于查单。
- 同一工作台文档按会话缓存首次只读查询结果，包含空结果和失败。切换客户、展开卡片和后续来信不重新查单。刷新后重新建立缓存。
- 首屏最多三笔。匹配到客户明确提及的已核实订单时高亮置顶，其余优先未完成订单。单号命中多笔时不猜测。没有明确风险信息时显示「未评级」。

### 推荐与翻译

- 只有点击生成后才向服务提交脱敏对话。普通答复取最近 20 条双向文字，尾部连续来信按换行合并。主动跟进取最近 19 条，保留最后一条客服发言的角色。更早的 60 条中最多摘录 4 条。未发送的建议和输入框草稿不属于对话历史。
- 新会话可起草问候，客服最后发言时可主动跟进。此时 `text` 是固定的坐席任务，后端需结合历史角色识别。实际消息以 `visitor`、`staff` 标注。七鱼的 `.msg-cnotify` 超时提醒不算发言。
- 每轮最多成功生成 3 次。失败不扣次数，切换会话不重置。客户或客服发出新的有效文字后开始新一轮。计数保留到工作台刷新。翻译重试不消耗生成次数。
- 生成、显示译文和填入前复查当前会话。最新消息无法识别、缺少编号或会话归属冲突时暂停，避免回退到错误的来信。脱敏规则不能识别全部敏感内容。
- 现场版的气泡翻译和草稿翻译会提交对应的原文，生成后的译文会提交建议文本。不要提交密码、验证码或支付资料。使用现场版在离线演练页主动生成或翻译也可能产生线上用量。

## 服务接口

[现场后台](../extension/datacenter.js)向经核对的服务来源发送 JSON POST 请求，统一前缀为 `/cs/assistant/v1/`。租户和访问授权只由后台附加。插件不持有中台或模型凭据。

| 路径后缀 | 触发条件和主要字段 | 返回或限制 |
| --- | --- | --- |
| `status` | 首次多轮生成前提交空对象 | `features` 必须包含 `conversation`，否则停止提交对话 |
| `orders` | 核对通过后提交 `email`、`session`、`preferred` | `source` 应为 `datacenter`，有订单时核对 `view.member.email` 和请求邮箱 |
| `recommend` | 手动提交 `session`、`message`、`context`、`text`、`conversation` | 读取 `reply`、`source`、`count` 和可选的 `recommendation_id`，不会代发 |
| `translate` | `text`、`target` | 读取 `text`。单次原文最多 2,000 字符 |
| `event` | 授权工作台上报展示和操作，包含 `event_id`、`action`、`recommendation_id` | 不含聊天及订单正文。填入或用作草稿不代表已经发送 |
| `feedback` | 坐席确认后提交反馈或错误摘要 | 会话记录默认不附带，需单独勾选、预览和核对 |

`context` 取 `linked`、`unlinked` 或 `offline`。未核实订单时使用独立的无订单会话。`conversation` 只含 `history`、`summary` 和 `orderHint`。正数表示服务端已核验订单列表中从 1 开始的位置，0 表示没有明确指向，-1 表示不能可靠匹配。服务端仍需自行核对归属。

## 验收与排障

单元测试使用 Python 标准库和 Node.js 内置测试运行器。建议在新检出的目录中运行。已使用 Node.js 24 验证。

```sh
python -B -m unittest discover -s tests -p "test_extension_local.py"
python -B -m unittest discover -s tests -p "test_qiyu_offline.py"
node --test tests/extension.test.cjs tests/bubbles.test.cjs tests/dock.test.cjs tests/forms.test.cjs tests/contact.test.cjs
node --test tests/orders.test.cjs tests/order-rules.test.cjs tests/mmoexp-staff.test.cjs tests/mmoexp-audit.test.cjs
```

浏览器回归需要 Node.js 能加载 `playwright`，以及可用的 Chromium。可在项目外准备依赖，设置 `NODE_PATH` 指向依赖目录，或在临时副本里运行下列命令。已有兼容浏览器时可将 `FS_TEST_CHROMIUM` 指向可执行文件。

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node --test --test-concurrency=3 tests/auto-load.browser.cjs tests/order-rules.browser.cjs tests/visitor-email.browser.cjs tests/recommend-context.browser.cjs tests/reply-translation.browser.cjs tests/feedback-live.browser.cjs tests/feedback.browser.cjs tests/error-feedback.browser.cjs tests/mmoexp-events.browser.cjs
```

用临时扩展和虚构会话验收。安装依赖需要联网，浏览器测试使用本地样本和拦截的模拟请求。不要在正式聊天窗口测试发送。

| 现象 | 排查顺序 |
| --- | --- |
| 工作台没有面板 | 检查是否为允许的聊天页、站点权限是否开启、是否点过「停止辅助」。离线页需手动点图标 |
| 可以看订单样本，不能在线生成 | 检查普通版或现场版标记、授权租户、服务状态和多轮能力 |
| 访客有邮箱，仍提示待核对 | 查看资料栏是否属于当前访客、姓名是否重复、输入框是否被改动，再到订单页核对 |
| 已回复后仍不能跟进 | 检查是否显示「主动跟进」和历史条数。区分超时提醒、附件与有效文字，核对消息编号，不用强制跳过校验 |
| 服务请求失败 | 记录插件版本、错误类别、状态码和请求编号前缀。避免收集带客户信息的截图或原始请求头 |

## 升级与回退

1. 更新 [manifest.json](../extension/manifest.json) 的版本和发布清单，按需同步自动注入、面板资源及测试。在隔离目录中构建并验证普通版。
2. 同步 README、使用手册、交接文档和 ZIP 校验值。更新 [.gitignore](../.gitignore) 中唯一的普通包例外，确认 Git 跟踪的 `dist/` 文件只剩当前普通版 ZIP。旧现场包和备份始终留在受控设备上。
3. 上线前由授权人员核对服务版本和租户能力。扩展代码推送不会发布后台服务。更新后刷新工作台，测试模拟会话切换、订单置顶、次数限制、翻译与反馈。
4. 需要回退时停用新版本，从受控备份加载已核准的上一版，或从对应提交重新构建。先确认授权仍有效，再刷新页面并核对访客。不要把旧版现场包提交到仓库。

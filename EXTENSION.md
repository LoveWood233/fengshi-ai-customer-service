# 丰实助手 · 七鱼客服浏览器扩展 0.1.0

面向 Chrome / Edge 的 Manifest V3 扩展。客服在工作台点击图标，扩展读取当前已选会话中可以辨认的文字消息，在原文下显示简体中文，在浏览器侧栏提供简洁、专业、安抚三条双语建议。客服可自行写中文草稿，翻译后填入工作台。**插件只填入，不代发。**

目前包内只匹配本机的两个演示页。没有加载真实七鱼账号、没有连接公司服务器或模型。演示使用英语、日语、越南语三组预设内容，只能翻译示例句。真实模型模式会根据客户消息检测语言。

## 1. 先试用

在完整源码根目录运行以下命令。Python 3.9 以上，仅需标准库。终端保持开启，按 Ctrl+C 结束。服务只监听本机 8767 与 8768 端口。

```sh
python -B qiyu_extension_demo.py
```

| 网页 | 直接预览，无需安装 | 安装后点图标测试 |
| --- | --- | --- |
| 独立工作台 | [打开独立版](http://127.0.0.1:8767/desk.html) | [独立版测试页](http://127.0.0.1:8767/desk.html?bare=1) |
| 企业网页内嵌工具条 | [打开嵌入版](http://127.0.0.1:8767/embed.html) | [嵌入版测试页](http://127.0.0.1:8767/embed.html?bare=1) |

免安装页复用同一套侧栏、页面读取、翻译样例和填入逻辑，使用网页内预览侧栏。带 `?bare=1` 的测试页留给浏览器原生侧栏。扩展单独的 ZIP 不含本地服务器，团队试用推荐完整源码包。

## 2. 手动安装

1. Chrome 打开 `chrome://extensions/`，Edge 打开 `edge://extensions/`。使用支持 `chrome.sidePanel.open` 的版本，Chrome 最低 116。
2. 打开「开发者模式」，选择「加载已解压的扩展程序」。在源码中选择 `extension` 文件夹。单独使用扩展 ZIP 时先解压，选择直接包含 `manifest.json` 的那一层。
3. 将「丰实助手 · 七鱼客服」固定到工具栏。打开上表右侧测试页，点击扩展图标。打开工作台后才需要启用。
4. 换标签页、重载或导航、工具条更换或消失时，扩展会停止处理旧页面。切回来再次点击图标。助手里的「停止辅助」清除译文和授权状态。
5. 修改配置后，在扩展管理页点击重新加载，再刷新测试页面。不要把开发者模式权限交给不可信来源。

**试用顺序**

- 「模拟新会话」会建立新会话 ID 并显示第一条来信。「模拟客户来信」可追加一条不同的消息。
- 先切换三位客户，再试「填入」。工作台里已有草稿时，必须二次确认覆盖。点击其他会话核对草稿仍属于原客户。
- 点击工作台中的「试用中文草稿」，再到侧栏「草稿翻译 → 读取输入框 → 翻译成客户语言」。也可以直接使用侧栏的示例。
- 「主动发起」会打开一个尚无来信的空会话。此时可选择首条回复语言，展开「过往服务」。演示时保留该示例客户的默认语言。新来信后切回自动识别。
- 在真实工作台中，最后一步由客服手动检查并发送。模拟页上的发送只更新本地内存。

## 3. 适配正式工作台

需要用测试坐席核对两个页面实际的 HTTPS 地址与消息区域。`extension/settings.js` 支持按页面覆盖选择器。示意配置如下，域名和 DOM 属性均为示例，**不能直接作为七鱼生产配置**。

```js
globalThis.FS_SETTINGS = {
  gateway: 'https://assistant.example.com',
  history: true,
  workspaces: [
    {page: 'https://desk.example.com/kefu/', demo: false},
    {page: 'https://staff.example.com/support',
     frame: 'https://desk.example.com/toolbar/', demo: false}
  ],
  selectors: {
    root: '[data-session-id]', session: 'data-session-id', visitor: 'data-user-id',
    row: '[data-message-id]', message: 'data-message-id', text: '.message-text',
    customer: '[data-from="client"]', staff: '[data-from="staff"]', editor: '#editor'
  }
};
```

- `page` 为工作台顶层页面，`frame` 为工具条加载完成后的地址。精确匹配来源及路径，忽略查询参数和片段。禁止复制含登录口令的 URL。两种页面结构不同可在各自的工作台配置上添加一整套 `selectors`。
- 将 `extension/manifest.json` 的 `host_permissions` 改为确切需要的主机，例如 `["https://desk.example.com/*","https://assistant.example.com/*"]`。顶层使用 `activeTab`，嵌入的跨域工具条及公司网关需要额外主机权限。上线时移除本机演示权限。不要加全站通配权限。
- `root` 匹配唯一可见聊天容器。容器需提供正确的会话 ID，选配七鱼内部用户 ID。`row` 是含全局唯一消息编号的单条消息，`customer` 和 `staff` 在这一行上区分发送者，`text` 只匹配正文。`editor` 在会话容器内匹配唯一可编辑的 textarea、普通文本 input 或简单 contenteditable。
- 支持顶层页面和一层直接子 iframe。嵌入模式核对文档、来源、可见性和 iframe 实例。若多个工具条地址相同、无法确认会话、消息跨会话复用 ID 或遇到不支持的编辑器，可能暂停读取或填入。复杂富文本、虚拟列表、深层 iframe、封闭 Shadow DOM 需单独验证。实际页面缺少这些标识时应补适配器或使用经授权的官方事件，不能仅靠昵称关联客户。
- 只处理选中的会话及当前渲染的消息。后台未显示的会话、未渲染的旧消息、图片和语音不在首版范围。每次会话内容变化会重新分析，模型成本及频控由企业网关管理。

## 4. 公司服务端接入

扩展向企业 HTTPS 网关提交授权请求。模型地址和密钥只在服务端配置。`qiyu_extension_server.build_application` 返回 WSGI 应用，挂载时保留 `/api/assistant/` 前缀。默认启用接待员工验证。仅用于测试时可显式设置 `FS_VERIFY_QIYU=0`，此时只核实员工身份，没有七鱼接待关系验证和历史查询，应同时关闭 `settings.js` 的 `history`。

| 服务器环境变量 | 设置 |
| --- | --- |
| `FS_EXTENSION_ORIGIN` | `chrome-extension://` 加本次安装的 32 位扩展 ID，无尾斜杠。各员工手动加载的 ID 可能不同，试点时需核对，可用固定公钥统一 ID 或按受信任的 ID 分别部署。 |
| `FS_AI_ENDPOINT` | 完整的 HTTPS Chat Completions 地址，例如 `https://model.example.com/v1/chat/completions` |
| `FS_AI_MODEL`、`FS_AI_KEY` | 已批准模型名称及服务器密钥。模型需支持 `response_format: {"type":"json_object"}`，正常结束返回 `finish_reason: "stop"`。 |
| `FS_VERIFY_QIYU` | 默认 `1`。接入后每个请求都校验七鱼会话接待员工 |
| `QIYU_API_HOST`、`QIYU_APP_KEY`、`QIYU_APP_SECRET` | 启用七鱼时必填。海外环境需由七鱼确认 OpenAPI 主机、坐席权限、企业及出口 IP 白名单 |

由企业登录系统实现 `identify`，验证短期令牌的签发方、有效期、受众和员工权限。下面的 `company_auth` 为需要衔接的内部模块。侧栏输入的是公司签发的短期员工令牌，扩展不会将其持久化。

```python
from company_auth import verify_employee_token
from qiyu_extension_server import build_application

def identify(token):
    employee = verify_employee_token(token)
    if not employee or not employee.can_use_assistant:
        return None
    return {"staffId": str(employee.qiyu_staff_id), "staffName": employee.qiyu_login}

application = build_application(identify)
```

| 网关 POST 路径 | 用途 |
| --- | --- |
| `/api/assistant/analyze` | `sessionId` 与最近最多 10 条 `{from, text}`，识别语言、逐条翻译客户消息、生成三条双语回复 |
| `/api/assistant/translate` | `sessionId`、`draft`、`language`，只翻译指定草稿 |
| `/api/assistant/context` | `sessionId`，服务端校验接待人后取 `foreignId` 查最多 20 条过往服务摘要，缺失时只提示 |

仅接受已配置扩展来源的 JSON POST 与 Bearer 授权。外部模型收到的是脱敏后的文字和角色，或者脱敏草稿及目标语言。结构化会话 ID、用户 ID、历史记录、授权码和网页 URL 不作为模型输入。企业网关接收脱敏前的文字，生产反代、日志与监控应关闭正文和令牌采集。浏览器不读取 Cookie、不拦截网络、不监听发送快捷键。`storage.session` 只短暂传递窗口、标签页编号和启用时间。

**脱敏边界**　`qiyu_redact.py` 在服务器用规则替换邮箱、电话、长号码、订单号、地址、部分姓名、凭据、链接和 IP 等。草稿译文如仍有脱敏标记会禁用复制和自动填入。规则会漏掉多语种自由文本、拆分信息，也可能误判型号。上线前需要按业务语种评估并补充企业脱敏规则，禁止外发的内容应在企业网关拦截。建议只用虚构测试数据做首轮联调。

## 5. 验证与参考

```sh
python -B -m unittest discover -s tests -p "test_*.py"
node --test tests/extension.test.cjs tests/guard.test.cjs
```

测试使用模拟的浏览器扩展 API、企业认证、七鱼和模型响应。检查真实侧栏加载请在目标浏览器使用上述手动安装流程。

[Chrome 侧栏](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) · [Edge 侧栏](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/sidebar) · [七鱼工具条](https://b.163.com/docs/qiyu/api/chat/online-toolbar) · [查询服务记录](https://b.163.com/docs/qiyu/api/user/post-openapi-user-service-record)

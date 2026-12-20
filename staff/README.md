# 丰实客服 · 七鱼员工端接入

适合在企业自己的网页中嵌入七鱼在线工具条。JS 包监听该 iframe 的事件，前端只提交会话 ID。员工网站的后端核实接待关系，向七鱼查询访客和服务记录。可以使用附带的客户侧栏，也可以只接收数据回调，自行渲染。

这里接入的是[七鱼员工在线工具条](https://b.163.com/docs/qiyu/api/chat/online-toolbar)。原有访客页的 `ysf('open')`、访客 UID 和员工登录账号不通用。此包不会向客户发送消息或自行创建真实会话。

## 本地试用

在完整源码目录运行 `python qiyu_staff_demo.py`，打开 [本机演示页](http://127.0.0.1:8766/)。Python 3.9 及以上，无需第三方 Python 包。端口冲突可加 `--port 8767`。

1. 初始会话会自动填充客户档案。点击「查看对话」获取历史消息。
2. 切换到匿名访客，检查页面是否清空上一个客户的记录。切回有记录的客户。
3. 点击「模拟新会话」或「主动创建」，观察会话 ID 和发起方。
4. 输入任意测试文本并发送，或点击「模拟访客回复」。展开「事件追踪」查看事件与查询结果。

演示只监听回环地址。`demo/` 是本地模拟工具条，`qiyu_staff_demo.py` 使用固定的虚构坐席和内存数据，复用了正式的 API 路由和查询逻辑。演示不会连接七鱼，不适合部署到公网。刷新页面重新开始。

## 员工网站的前端

直接复制 `qiyu-staff.js`、`panel.js` 和 `panel.css` 三个文件到站点静态目录。示例中的 `staff-web.example.com` 必须替换为你们实际七鱼**员工工具条**的 HTTPS 来源。若动态登录地址与最终 iframe 的来源不同，逐个列出已核实的来源。只写协议、主机和必要的端口，不含尾部斜杠、路径或通配符。

```html
<link rel="stylesheet" href="/vendor/qiyu/panel.css">
<div style="display:grid;grid-template-columns:minmax(0,1fr) 370px;height:760px">
  <iframe id="qiyu" title="七鱼员工工作台" style="width:100%;height:100%;border:0"></iframe>
  <aside id="customer" style="min-height:0"></aside>
</div>
<script src="/vendor/qiyu/qiyu-staff.js"></script>
<script src="/vendor/qiyu/panel.js"></script>
<script>
  const desk = QiyuStaffPanel.mount({
    iframe: document.querySelector('#qiyu'),
    target: document.querySelector('#customer'),
    origins: ['https://staff-web.example.com'],
    apiBase: '/api/qiyu/staff',
    pollIntervalMs: 0,
    onEvent(event) {
      // event.type、sessionId、userId、messageId 按事件提供，ID 为字符串
    },
    onContext(data, event) {
      if (!event.active) return;
      // data.session.id、data.session.initiator、data.customer、data.records、data.warnings
    },
    onError(error) {
      console.warn('客户数据查询未完成', error.code);
    }
  });
  // 只在工具条尚未登录时调用。此方法会向七鱼发起真实员工登录。
  desk.login().catch(error => console.warn('工具条登录失败', error.code));
  window.addEventListener('pagehide', () => desk.destroy(), {once:true});
</script>
```

如果员工工作台已有在线工具条 iframe，传入现有元素并省略 `desk.login()`。在工具条开始发事件前绑定。单页应用卸载时调用 `destroy()`，页面从缓存恢复或换员工时重新创建。若只需要事件与数据，不加载侧栏文件，改用 `QiyuStaff.create({iframe, origins, ...})` 并省略 `target`。宿主自行渲染时用 `textContent`，切换、关闭、登出和授权失败时及时清空客户数据。

### npm 与模块

归档可用 `npm install ./fengshi-qiyu-staff-1.0.0.tgz` 安装。也可以在含 `package.json` 的目录执行 `npm pack` 生成新包。支持 CommonJS 和 ES 模块，附带 `index.d.ts`，无第三方运行时依赖。

```js
import { create, mount } from '@fengshi/qiyu-staff';
import '@fengshi/qiyu-staff/panel.css';  // 使用带 CSS 处理的打包器时
// create(options) 对应 QiyuStaff.create，mount(options) 对应 QiyuStaffPanel.mount。
```

### 会话与聊天事件

| 场景 | 事件或调用方式 | 行为 |
| --- | --- | --- |
| 接到新会话 | `sessionStart` | 读取顶层 `sessionId` 和 `userId`，查询详情。七鱼详情的 `beginer` 为 1 表示访客发起，2 表示员工发起。 |
| 员工主动创建 | 工具条若发出 `sessionStart` 会自动处理。宿主自己发起会话时，在创建成功回调调用 `desk.sessionCreated(sessionId, userId)` | `userId` 可省略，为七鱼内部 ID。这个方法接收已生成的 ID，不执行建会或分配坐席。 |
| 切换客户 | `sessionSwitch` | 取消上个客户的查询，刷新当前资料。 |
| 消息提醒 | `showNotification` | 从 `params.config.id` 或 `config.id` 获取会话 ID。后台消息不会抢占已选会话。 |
| 转接、协助 | `receiveTransferSession`、`receiveAssistSession` | 解析 `content.sessionid` 或 `content.sessionId`。接待关系尚未生效时查询会被拒绝。 |
| 双向聊天 | `desk.handlePush(type, data)` | 识别 `CLIENT_MESSAGE` 和 `STAFF_MESSAGE`，按会话和消息 ID 去重。 |
| 会话关闭、清除、员工登出 | `sessionClose`、`sessionClear`、`logout` | 取消相应请求并清空对应状态。 |

七鱼公开的工具条协议没有保证每次主动创建和每条收发消息都发出独立事件。需要逐条获知聊天时，优先让企业服务器按[实时消息推送协议](https://b.163.com/docs/qiyu/api/chat/other-interfaces-extra)接收消息、验签解密、核实员工接待关系，然后通过现有已认证的 WebSocket 或 SSE 只向该员工发送下列字段。包提供消费方法，未包含公网回调接收器或 WebSocket 服务器。

```js
// 接在自有服务器的已授权推送回调中。ID 请让服务端序列化为十进制字符串。
function onVerifiedMessage(eventType, message) {
  desk.handlePush(eventType, {
    session_id: message.session_id,
    user_id: message.user_id,
    id: message.id
  });
}
```

尚未接推送时，可在确认有会话查询权限和足够额度后，将 `pollIntervalMs` 设为 `15000`。默认关闭，最小 5000 毫秒。只查当前会话，首次获取消息列表作为基线，后续发现新消息再触发事件。隐藏标签页时暂停，查询失败时停止本轮轮询。该方式依赖七鱼接口能及时查到进行中的消息，不能保证逐条实时到达。每轮会额外查询详情和消息，注意七鱼频控。

`refreshMs` 默认为 15000，同会话短时间内复用内存中的客户档案。设为 0 时每个事件都重新查，同会话同时到达的请求仍会合并。`timeoutMs` 默认为 20000。`desk.refresh()` 手动刷新当前档案，`desk.messages()` 查当前会话，`desk.messages(recordId)` 按需查询历史在线会话。以上三个方法都返回 Promise。`desk.activeSessionId` 为当前会话字符串或 null。不要把已经舍入的 64 位数值转成字符串，JS 包会拒绝不安全的数字。

## 员工网站的后端

完整源码中 `qiyu_staff_http.py` 和 `qiyu_staff_api.py` 复用 `qiyu_auth.py`，提供三个同源 POST 接口。它们需要部署在已完成员工登录认证的站点后面。调用方必须在服务端提供真实的员工映射。以下为 WSGI 集成示例，`company_auth` 表示自己的员工认证模块。

```python
import os
from qiyu_staff_api import QiyuClient, StaffService
from qiyu_staff_http import create_app
from company_auth import authenticated_employee

def identify(environ):
    employee = authenticated_employee(environ)
    if not employee or not employee.can_view_customer_history:
        return None
    return {"staffId": str(employee.qiyu_staff_id), "staffName": employee.qiyu_login}

client = QiyuClient(os.environ["QIYU_API_HOST"],
                    os.environ["QIYU_APP_KEY"], os.environ["QIYU_APP_SECRET"])
staff_api = create_app(StaffService(client), identify,
                       origin="https://employees.example.com")
# 在宿主应用中将 /api/qiyu/staff/* 原路径交给 staff_api(environ, start_response)。
```

- `origin` 填员工网站的实际来源。反向代理应保留原始 Host 和请求路径。员工身份取自登录态和内部账号绑定，不能信任请求提供的员工 ID、用户名或转发头。
- `QIYU_API_HOST` 必填，按企业确认的 OpenAPI 主机名配置。当前客户端限制为 `qiyukf.com`、`servehub.aiconn.com` 及其一级子域，只走 HTTPS。海外访客脚本的地址不足以证明服务端 API 和员工工具条使用相同主机。
- `QIYU_APP_SECRET` 只在服务器配置。不要在前端、日志、错误监控、URL 分享或源码仓库里保存企业密钥、动态登录链接或客户消息。生产反代应禁用接口缓存。
- 确认在线客服服务、坐席、员工工具条登录权限、用户服务记录权限、会话导出企业及出口 IP 白名单。`14008` 通常需要核对授权或白名单，`14009` 表示频控，`14515` 表示接口未授权。
- 当前授权策略只向接待员工提供相应客户的记录。历史在线会话必须有相同的 `foreignId`，且在本次会话开始前已结束。若你们实行部门或店铺隔离，请把相应的客户访问策略也接入后端。

| 同源 POST | 请求 JSON | 返回 |
| --- | --- | --- |
| `/api/qiyu/staff/login` | `{}` | `sdkUrl`，含短时登录凭据，仅用于加载 iframe |
| `/api/qiyu/staff/context` | `{"sessionId":"8110001"}` | `session`、`customer`、`records`、`warnings` |
| `/api/qiyu/staff/messages` | `{"sessionId":"8110001","recordId":"65001"}` | `sessionId`、`messages`，撤回消息不返回正文 |

统一使用 `Content-Type: application/json` 和 `X-Qiyu-Staff: 1`，错误响应为 `{"error":{"code":"...","message":"..."}}`。服务端先查[会话详情](https://b.163.com/docs/qiyu/api/chat/export/post-openapi-export-session-one)并验证 `staffId`，再将 `foreignId` 作为 `uid` 查询[用户服务记录](https://b.163.com/docs/qiyu/api/user/post-openapi-user-service-record)。按时间倒序最多返回 20 条在线会话、电话和工单。没有 `foreignId` 时只显示本次会话和提示，不用七鱼内部 `userId` 推断客户。需要正文时调用[单个会话消息](https://b.163.com/docs/qiyu/api/chat/export/post-openapi-export-session-one-message)。

## 测试

在完整源码根目录执行下列命令。Node 测试使用 Node 24 内置测试框架。模拟测试不接触真实客户。

```sh
node --test tests/staff.test.cjs
python -B -m unittest discover -s tests -p "test_staff*.py"
```

如已安装 Chrome 和 Node 版 Playwright，可选运行 `node --test tests/staff.browser.cjs`。它会自动启动独立的本地演示服务，检查建会、切换、消息、历史对话以及不同屏幕宽度下的显示，完成后停止该服务。

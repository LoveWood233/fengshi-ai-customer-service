# 丰实 AI 客服

丰实 AI 客服为网易七鱼工作台提供来信翻译、双语回复建议和客户资料侧栏。客服核对草稿后手动发送。开发者可以在本地验证会话与订单的关联，也可以用命令行调试七鱼消息、回调和会话导出。

**首次体验无需七鱼账号、模型密钥或浏览器扩展。** 本地演示使用虚构访客和模拟订单。海外七鱼员工端另有[页内助手](EXTENSION.md)，可用虚构问答演练业务参考功能、选用双语话术或配置[自定义翻译 API](EXTENSION.md#自定义翻译-api)。推荐回复可用作中文草稿。点击「API 翻译」时，未配置模型会打开「翻译设置」。选择大模型厂商后，核对自动填入的地址，再填写 API Key。选择模型后可点「测试接口」，用固定短句「你好」验证配置。测试可能产生少量费用，成功后仍需点「保存并授权」。推荐回复和草稿译文都能复制或填入空白回复框，由客服核对后手动发送。

维护浏览器扩展请先看 [0.6.7 开发交接](docs/extension-handoff-0.6.7.md)，其中列出本机启动方法、逐条翻译流程和验收步骤。

## 快速开始

三个本地演示都只需 Python 标准库，推荐 Python 3.13。已有源码可直接进入项目根目录。首次克隆需要 Git 和有仓库访问权限的账号。

```sh
git clone https://github.com/LoveWood233/fengshi-ai-customer-service.git
cd fengshi-ai-customer-service
```

在项目根目录启动会话联调台。

```sh
python -B qiyu_flow.py
```

1. 打开 [会话联调台](http://127.0.0.1:8769/)，选择「日语 · 小森」。将「客户消息」替换为下面这句内置示例，点击「模拟来信」。

   ```text
   昨日届いたバッグを返品したいのですが、可能ですか？
   ```

2. 确认消息下方显示「我想退掉昨天收到的包，可以吗？」，右侧「用户订单」显示轻便双肩背包（`DEMO-2001`）。
3. 把消息改成「请问退货运费由谁承担？」再点「模拟来信」。会话 ID 应保持不变，消息 ID 会更新。
4. 切换到「英语 · Mia」后再模拟来信。小森的背包订单应消失，页面会显示新的会话 ID 和 Mia 的两笔模拟订单。

**没有英文译文？** 上面的日语例句自带译文，Mia 的英文来信需要另行安装模型。未安装时页面会保留原文，可能提示「有步骤未完成」。要翻译自定义短句，请按 [离线翻译安装指南](FLOW.md#在新机准备离线推理) 配置模型。英语可直接译为中文，日语和越南语经英语转译，结果需人工核对。

按 `Ctrl+C` 停止服务，内存中的模拟会话随之清空。若端口被占用，可运行 `python -B qiyu_flow.py --port 0`，打开终端打印的地址。

## 体验其他工作台

无空闲坐席时，可直接打开[七鱼员工端离线工作台](dist/qiyu-staff-offline.html)，点击浏览器中的[丰实助手扩展](EXTENSION.md#无坐席时离线调试)。用[虚构访客 Robin 演练](EXTENSION.md#用-robin-演练资料填入与会话切换)资料填入、回复按钮和会话切换。**「自动填客户资料」默认关闭，真实工作台可能自动保存所填内容。**

其他演示可在项目根目录运行对应命令，再打开同一行的链接。

| 用途 | 启动命令 | 本机页面 |
| --- | --- | --- |
| 预览回复建议或试用模拟填入 | `python -B qiyu_extension_demo.py` | [员工端只读预览](http://127.0.0.1:8767/staff.html) · [独立工作台](http://127.0.0.1:8767/desk.html) · [嵌入工作台](http://127.0.0.1:8767/embed.html) |
| 模拟接待、主动建会、双向消息和客户档案切换 | `python -B qiyu_staff_demo.py` | [员工工作台](http://127.0.0.1:8766/) |

- **浏览器扩展**　按[安装或更新指南](EXTENSION.md#安装或更新)加载 0.6.7 版，在海外七鱼「当前会话」页点击扩展图标，助手会嵌入工作台右侧。点客户气泡下的「查看翻译」可[逐条查看中文译文](EXTENSION.md#逐条查看翻译)。各标签页独立启用，切换标签再返回或切换客户时面板会继续工作。切到其他标签页或软件时，[自动填客户资料](EXTENSION.md#自动填客户资料)会暂停，回到同一会话后自动恢复。换客户会关闭开关并清空旧建议和助手草稿。刷新网页、离开工作台或停止辅助后需重新启用助手。预览页无需安装，占用 8767 和 8768 端口。
- **员工网站**　[员工端 JS 包](staff/qiyu-staff.js) 监听七鱼工具条事件，后端核实当前员工与会话的接待关系，再查询客户资料、历史会话、电话和工单。前后端接入示例见 [员工端指南](staff/README.md)。

## 接入七鱼

本机演示使用固定测试身份，请勿部署到公网。连接真实接口前，请通过团队安全渠道获取测试凭据，核对企业域名和访客 UID。凭据通过服务端或本机环境变量配置，切勿把 `QIYU_APP_SECRET` 写入网页或扩展。

| 入口 | 凭据与请求范围 |
| --- | --- |
| `python -B qiyu_flow.py --overseas` | 按 [海外资料与订单接入](FLOW.md#海外资料与订单接入) 配置 `QIYU_APP_KEY`、`QIYU_APP_SECRET` 和测试访客。仅为 Mia 查询海外测试名片与服务记录，不上传本地消息。订单仍由 [DemoOrders](qiyu_orders.py) 提供。 |
| 发送脚本 `qiyu_send.py` | 使用 `QIYU_APP_KEY` 和 `QIYU_APP_SECRET`。可用 `QIYU_API_HOST` 指定主机，默认 `qiyukf.com`。 |
| 员工端与扩展后端 | 员工端接入示例和默认开启七鱼校验的扩展后端都需显式配置 `QIYU_API_HOST`、`QIYU_APP_KEY` 和 `QIYU_APP_SECRET`。 |
| 会话调试与 Postman | `qiyu_session_debug.py` 固定请求 `qiyukf.com`，不读取 `QIYU_API_HOST`。[Postman 集合](七鱼会话调试.postman_collection.json) 默认使用同一域名，导入后请在本机核对域名并填写变量。 |

本项目海外联调使用 `servehub.aiconn.com`。查询云端会话时，必须使用七鱼实际分配的会话 ID。本地模拟 ID 仅在联调台进程内有效，详见 [联调记录](FLOW.md#本次结果)。

### 命令行与 Web 调试

查看帮助无需凭据。实际发送、监听回调、调试会话或生成签名时，如果环境变量缺少所需凭据，脚本会提示输入。

```sh
python -B qiyu_send.py --help
python -B qiyu_send.py text --help
python -B qiyu_receive.py --help
```

**执行发送子命令会直接调用七鱼接口**，请先确认目标访客。发送脚本支持文本 `text`、图片 `image`、语音 `audio` 和申请人工客服 `staff`。

| 命令 | 用途 |
| --- | --- |
| `python -B qiyu_session_debug.py` | 查询会话、消息，创建批量导出任务或查看进度。最后一步按回车只预览签名请求，输入 `send` 才发送。 |
| `python -B qiyu_receive.py listen` | 使用 `QIYU_APP_SECRET` 验证回调签名。默认监听 `http://127.0.0.1:8000/2qiyu/qiyu/events`，该地址仅本机可达。 |
| `python -B qiyu_receive.py inbox --limit 10` | 查看最近 10 条消息或事件。收件箱持久保存在 `~/.qiyu/inbox.sqlite3`。 |
| `python -B qiyu_auth.py` | 在本地生成空请求体的鉴权参数。 |
| `python -B qiyu_web_debug.py` | 配置网站接入的 `QIYU_APP_KEY` 后，打开 [访客调试页](http://127.0.0.1:8765/)。页面会加载海外七鱼 Web SDK。 |

## 测试与协作

在项目根目录运行单元测试。推荐 Python 3.13 和 Node.js 24。测试模拟七鱼请求，未安装离线模型时会跳过依赖该模型的测试。

```sh
python -B -m unittest discover -s tests -p "test_*.py"
node --test tests/*.test.cjs
```

- 已克隆项目可用 `git pull --ff-only` 更新当前跟踪分支。从 `main` 创建开发分支，完成后发起 Pull Request。
- 提交前用 `git diff --cached` 检查改动，尤其是重新导出的 Postman 变量。请勿提交企业配置、密钥、访客标识、会话记录或含签名的调试输出。

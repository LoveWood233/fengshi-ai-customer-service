# 丰实 AI 客服

**丰实七鱼客服助手 0.7.14** 是运行在七鱼海外员工工作台的浏览器扩展。坐席可在同一面板核对订单、逐条查看来信译文、根据对话起草回复。生成需要手动点击，填入只写入空白回复框，发送由坐席确认并操作。

[下载 0.7.14 普通版 ZIP](https://github.com/LoveWood233/fengshi-ai-customer-service/raw/refs/heads/main/dist/fengshi-assistant-0.7.14.zip) · [坐席使用说明](EXTENSION.md) · [开发与交接](docs/extension-handoff-0.7.14.md)

## 选择安装包

| 使用场景 | 安装来源 | 可用功能 |
| --- | --- | --- |
| 本地演练、检查界面 | [仓库中的普通版 ZIP](dist/fengshi-assistant-0.7.14.zip) | 识别工作台、查看访客资料、演练模拟订单排序与置顶。无现场服务凭据，不能查真实订单、生成推荐或翻译。 |
| 授权坐席接待 | 管理员在授权电脑上[构建现场版](docs/extension-handoff-0.7.14.md#现场版构建) | 在绑定租户调用 MMOEXP，支持只读查单、推荐、翻译与反馈。需要配套服务和有效授权。 |

普通版 ZIP 的 SHA-256 为 `6dd4d5c08a46bced57bc9bbfa765d649bf9ba1e88a42d2df2c12ba395585e7af`。仓库只保留这一版普通安装包。现场版含服务授权，请勿上传或转发。

## 安装与首次演练

1. 使用支持 Manifest V3 的 Chromium 浏览器，清单要求 Chrome 116 或以上。解压 ZIP，在浏览器扩展管理页开启开发者模式，选择「加载已解压的扩展程序」，定位到直接包含 `manifest.json` 的文件夹。
2. 在项目根目录启动模拟工作台。仅需 Python 标准库。已经有源码时可跳过克隆和切换目录两步。

   ```sh
   git clone https://github.com/LoveWood233/fengshi-ai-customer-service.git
   cd fengshi-ai-customer-service
   python -B qiyu_offline.py --serve
   ```

3. 打开[七鱼员工端离线调试台](http://127.0.0.1:18769/qiyu-staff-offline.html)，点击浏览器工具栏中的「丰实七鱼客服助手」。模拟工作台使用虚构资料，不占七鱼席位。
4. 选择 **Robin**，打开「订单」，核对默认最多三笔、其余可展开。模拟访客发送 `Order ID: D000000000000000604`，检查尾号 **0604** 的订单高亮置顶。切换到 **Mia Chen**，确认不再显示 Robin 的订单。
5. 在终端按 `Ctrl+C` 停止本机服务。也可运行 `python -B qiyu_offline.py` 生成单文件演示页，详见[离线工作台说明](EXTENSION.md#离线工作台)。

**演练时请只用虚构内容。** 现场版在模拟页点推荐或翻译仍会访问线上服务，可能产生模型用量。普通版无需网络服务即可完成以上演练。

## 接待时的行为

- 正式工作台在 HTTPS 的 `servehub.aiconn.com` 及其子域下的 `/chat`、`/chat/` 页面自动加载。其他页面不自动启用。安装或更新后请刷新已打开的工作台。
- 在授权租户，插件核对当前访客的邮箱后只读查单。同一会话在刷新前复用结果。未完成订单优先，访客明确提到的已核实订单优先级最高。
- 选中会话即可主动问候、跟进或答复。点击「获取推荐回复」才提交脱敏对话，每轮最多成功生成三次。七鱼超时提醒不计入发言。回复仍需人工核对。
- 客户每条文字气泡都有独立的「查看翻译」入口。推荐译文和草稿翻译均通过 MMOEXP 完成。
- 0.7.14 已隐藏「自动填客户资料」开关，保留访客资料读取、风险评级展示、订单核对和手动填入回复。

## 源码与维护

| 入口 | 用途 |
| --- | --- |
| [extension/](extension/) | 当前扩展入口、工作台适配、助手面板和订单组件 |
| [qiyu_extension_local.py](qiyu_extension_local.py) | 按发行清单构建普通版或现场版 |
| [qiyu_offline.py](qiyu_offline.py) 和 [extension_demo/](extension_demo/) | 启动或生成独立的模拟工作台 |
| [交接文档](docs/extension-handoff-0.7.14.md) | 服务接口、资料边界、测试、排障、升级与回退 |
| [测试目录](tests/) | 单元测试和使用模拟服务的浏览器测试 |

在项目根目录运行以下命令即可重新构建普通版并校验打包流程。打包脚本会写入当前版本的同名 ZIP。

```sh
python -B qiyu_extension_local.py pack
python -B -m unittest discover -s tests -p "test_extension_local.py"
python -B -m unittest discover -s tests -p "test_qiyu_offline.py"
```

## 仓库中的其他工具

以下工具独立运行。浏览器扩展无需启动这些服务或安装本地语言模型。

| 工具 | 启动命令或说明 |
| --- | --- |
| [会话联调台](FLOW.md) | `python -B qiyu_flow.py`，打开 [127.0.0.1:8769](http://127.0.0.1:8769/)，演练多语言来信与模拟订单 |
| 员工端页面预览 | `python -B qiyu_extension_demo.py`，可访问[员工端预览](http://127.0.0.1:8767/staff.html)、[独立页](http://127.0.0.1:8767/desk.html)和[嵌入页](http://127.0.0.1:8767/embed.html) |
| [员工网站集成](staff/README.md) | `python -B qiyu_staff_demo.py`，打开[员工工作台](http://127.0.0.1:8766/)，演练接待和客户档案切换 |

### 七鱼联调工具

本机演示使用固定测试身份，请勿部署到公网。连接真实接口前，请通过团队安全渠道获取测试凭据，核对企业域名和访客 UID。凭据通过服务端或本机环境变量配置，切勿把 `QIYU_APP_SECRET` 写入网页或扩展。

| 入口 | 凭据与请求范围 |
| --- | --- |
| `python -B qiyu_flow.py --overseas` | 按 [海外资料与订单接入](FLOW.md#海外资料与订单接入) 配置 `QIYU_APP_KEY`、`QIYU_APP_SECRET` 和测试访客。仅为 Mia 查询海外测试名片与服务记录，不上传本地消息。订单仍由 [DemoOrders](qiyu_orders.py) 提供。 |
| 发送脚本 `qiyu_send.py` | 使用 `QIYU_APP_KEY` 和 `QIYU_APP_SECRET`。可用 `QIYU_API_HOST` 指定主机，默认 `qiyukf.com`。 |
| 员工端与扩展后端 | 员工端接入示例和默认开启七鱼校验的扩展后端都需显式配置 `QIYU_API_HOST`、`QIYU_APP_KEY` 和 `QIYU_APP_SECRET`。 |
| 会话调试与 Postman | `qiyu_session_debug.py` 固定请求 `qiyukf.com`，不读取 `QIYU_API_HOST`。[Postman 集合](七鱼会话调试.postman_collection.json) 默认使用同一域名，导入后请在本机核对域名并填写变量。 |

本项目海外联调使用 `servehub.aiconn.com`。查询云端会话时，必须使用七鱼实际分配的会话 ID。本地模拟 ID 仅在联调台进程内有效，详见 [联调记录](FLOW.md#本次结果)。

#### 命令行与 Web 调试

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

## 协作须知

普通版和现场版的权限不同。提交前核对暂存清单和 ZIP 内容。禁止提交现场包、授权文件、实际部署地址、密码文档、聊天导出和真实订单。维护步骤见[交接文档](docs/extension-handoff-0.7.14.md#升级与回退)。

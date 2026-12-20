# 丰实 AI 客服

本仓库保存丰实 AI 客服项目的代码。当前版本提供网易七鱼接入工具，支持员工端客户档案、收发消息、申请人工客服、查询会话和批量导出记录。

## 在另一台电脑继续开发

使用有仓库访问权限的 GitHub 账号和 Git，推荐 Python 3.13。以下命令只用 Python 标准库，无需七鱼账号或模型密钥。

```sh
git clone https://github.com/LoveWood233/fengshi-ai-customer-service.git
cd fengshi-ai-customer-service
python -B qiyu_flow.py
```

打开 [会话联调台](http://127.0.0.1:8769/)，点击「模拟来信」，核对会话 ID、消息和模拟订单。按 Ctrl+C 停止服务。已克隆过项目的电脑可在项目根目录执行 `git pull --ff-only` 更新当前跟踪分支。

- **离线翻译**　首次克隆不含模型文件，未装模型时未能翻译的消息会保留原文。按 [模型安装步骤](FLOW.md#在新机准备离线推理) 配置。
- **海外七鱼**　按 [海外资料与订单接入](FLOW.md#海外资料与订单接入) 在新机配置凭据和测试访客后再使用 `--overseas`。本地会话仅存于进程内存，换机后需重新模拟来信。
- **当前进度**　已用模拟工作台验证消息读取、翻译和订单，并通过海外 API 查到测试名片。下一步是用测试坐席核对真实工作台的页面结构和云端会话 ID，再对接真实订单平台。详见 [联调记录](FLOW.md)。

## 浏览器扩展

第一版支持在 Chrome / Edge 点击图标为当前工作台启用翻译和三条双语建议，客服核对后自行发送。运行 `python qiyu_extension_demo.py` 后可体验 [独立工作台](http://127.0.0.1:8767/desk.html) 与 [嵌入工作台](http://127.0.0.1:8767/embed.html)。两页均使用预设样例。参见 [扩展安装与公司服务接入](EXTENSION.md)。

## 员工端 JS 包

运行 `python qiyu_staff_demo.py`，打开 [本地员工工作台](http://127.0.0.1:8766/)。演示使用虚构数据，不登录七鱼。可模拟接待新会话、客服主动创建、双向消息、切换访客，以及查看该访客的过往会话、电话和工单。

现有员工网站可直接加载 [JS 包](staff/qiyu-staff.js) 和可选的客户侧栏。详见 [接入指南](staff/README.md)，包含员工认证、服务端签名、工具条来源校验与消息事件说明。

## 七鱼命令行工具

在仓库根目录查看帮助。

```sh
python qiyu_send.py --help
python qiyu_receive.py --help
```

查看帮助无需凭据。实际运行时，脚本优先读取环境变量，缺少凭据时会提示输入。

| 环境变量 | 用途 |
| --- | --- |
| `QIYU_APP_KEY` | 发送消息、调试会话和生成签名 |
| `QIYU_APP_SECRET` | 生成请求签名和验证回调签名 |
| `QIYU_API_HOST` | 可选，仅用于发送脚本，默认为 `qiyukf.com` |

## 常用操作

| 命令 | 说明 |
| --- | --- |
| `python qiyu_session_debug.py` | 按提示查询会话或操作导出任务。回车仅预览，输入 `send` 才会发送请求。 |
| `python qiyu_receive.py listen` | 启动本地回调服务，默认监听 `http://127.0.0.1:8000/2qiyu/qiyu/events`。 |
| `python qiyu_receive.py inbox --limit 10` | 查看最近 10 条本地消息或事件。默认数据库为 `~/.qiyu/inbox.sqlite3`。 |
| `python qiyu_send.py text --help` | 查看文本发送参数。其他子命令为图片 `image`、音频 `audio` 和转人工 `staff`。 |
| `python qiyu_auth.py` | 在本地生成空请求体的鉴权参数。 |

发送脚本会直接调用七鱼接口，请先确认测试账号和访客 ID。使用 Postman 时，导入 `七鱼会话调试.postman_collection.json`，只在本地填写变量值。该模板和 `qiyu_session_debug.py` 默认请求 `qiyukf.com`。本项目海外版实测使用 `servehub.aiconn.com`，导入后请先在 Postman 中核对并替换请求域名。临时签名和 Postman 标签页不会随代码同步。

## 团队协作

- 从 `main` 创建分支，提交改动后发起 Pull Request，方便团队审查。
- 通过团队的安全渠道单独获取凭据。请勿提交企业配置、密钥、会话记录或包含签名的调试输出。
- 提交前用 `git diff --cached` 检查内容，尤其留意从 Postman 重新导出的变量值。

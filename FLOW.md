# 七鱼客服会话联调

## 本次结果

2026 年 12 月 18 日在本机浏览器完成三位虚构访客测试。模拟页使用 `staff/qiyu-staff.js` 识别工具条会话事件，使用浏览器扩展的 `extension/adapter.js` 观察新增消息并读取正文。没有安装浏览器原生扩展，也没有调用七鱼发送消息、申请客服或代替员工登录。

| 环节 | 验证情况 |
| --- | --- |
| 模拟工作台 | 首条来信生成 18 位会话 ID。同一会话连续 3 条不同消息，消息 ID 各自唯一，页面正文和服务端消息记录一致。切换客户后旧资料清空。 |
| 语言与译文 | 英语用本机 OPUS-MT 推理。日语和越南语短句在本机经英语转译，可能丢失语义，需人工核对。六条既有示例使用预设译文并在页面标识。中文直接显示。 |
| 海外测试访客 | 通过海外 Web SDK 的 `config` 上报一个虚构身份并启用连接。服务记录 API 识别到访客时，客户中心仍无名片。经单独授权用官方导入 API 给同一 UID 写入一张名为「丰实联调测试访客-请忽略」的名片，只有 UID 和测试姓名。 |
| 海外查询 | 对 `servehub.aiconn.com` 签名调用 CRM 与用户服务记录接口，均返回业务码 200。名片的 `foreign_id` 一致，页面脱敏显示姓名。云端历史记录为 0 条。 |
| 订单平台 | 依据服务端核验的企业 UID 查询，测试账号映射到两笔模拟订单。其余两位访客分别对应背包、书架订单，只在本机查询。 |

最终一轮英文会话为 `378862290999017185`，三条消息为 `564188341121463736`、`675937889192985629`、`531518293207877770`。首句 “I have not received my package yet.” 译为“我尚未收到我的包裹。” 编号只在本机有效，刷新后第一条来信会重新建会。本机留存的截图位于 `.qiyu/flow-verified.png`，不提交仓库。

在 Postman 中用上述模拟 ID 请求海外七鱼时，单条会话接口返回业务码 200，响应中没有会话详情，消息接口返回空数组。复测云端会话需要七鱼实际分配的会话 ID。

## 复测

新机可先在项目根目录运行 `python -B qiyu_flow.py`，打开 [联调台](http://127.0.0.1:8769/) 体验本地模拟。下方命令用于已配齐模型、虚构测试访客和服务端凭据的 Windows 环境。

```powershell
.\.qiyu\local-mt\env\Scripts\python.exe -B qiyu_flow.py --overseas
```

1. 选择 Mia，点击「模拟来信」。核对会话编号、消息编号、气泡下的译文、海外名片、服务记录和订单。连续点击会沿用当前会话。可自行编辑文本，只用虚构数据。
2. 点击「新建会话」再模拟来信，检查会话 ID 已改变。成功的海外查询在服务器缓存 45 秒，页面会区分实查和缓存。
3. 切换小森或 Linh，确认前一客户的订单不再显示。每组首句使用本地模型，随后的预设日越语例句可命中内置译文。非预设日语及越南语示例可分别输入「注文した商品がまだ届きません。」和「Tôi vẫn chưa nhận được hàng.」。
4. 关闭服务后内存记录清空。海外测试名片会保留。不要用本地会话 ID 请求七鱼云端会话详情。

不需要海外联查时去掉 `--overseas`。本机服务只监听 127.0.0.1，使用固定测试坐席，不能部署到公网。只在进程中保留最近 60 个会话，每个最多 100 条，最近 500 个来信事件用于去重。测试界面每条最多 600 个字符，英译中最多 128 个模型分词，日越转译最多 200 个字符和 4 个短句。超限或无法处理时保留原文。

## 在新机准备离线推理

本机使用 Python 3.13 和独立环境，首次下载需要网络。专用目录 `.qiyu/` 包含模型和本机测试标识，已从 Git 忽略。模型按固定版本和 SHA256 校验。推理不使用外部模型密钥。

```powershell
python -m venv .qiyu/local-mt/env
.\.qiyu\local-mt\env\Scripts\python.exe -m pip install --only-binary=:all: -r requirements-local-mt.txt
python qiyu_local_mt.py --setup
python qiyu_more_mt.py --setup
.\.qiyu\local-mt\env\Scripts\python.exe -B qiyu_flow.py
```

macOS 和 Linux 可用 `python3` 创建环境，把上述虚拟环境解释器路径换成 `.qiyu/local-mt/env/bin/python`。生产 AI 接口与本机联调台分开。本机测试没有使用外部模型。模型来源为 [英语到中文](https://huggingface.co/Xenova/opus-mt-en-zh)、[日语到英语](https://huggingface.co/Xenova/opus-mt-ja-en) 和 [越南语到英语](https://huggingface.co/Xenova/opus-mt-vi-en)。

## 海外资料与订单接入

换机沿用已有测试名片时，通过安全渠道将原机的 `.qiyu/flow-visitor.txt` 复制到新机项目的相同位置，单独设置下面两个环境变量。无需再次注册访客。只做本地开发可跳过这一步。

- `--overseas` 只读取本机 `.qiyu/flow-visitor.txt` 中格式受限的测试标识。AppKey 和 AppSecret 从服务端环境变量 `QIYU_APP_KEY`、`QIYU_APP_SECRET` 或现有企业配置文件获得。浏览器不能指定任意 UID、凭据、目标主机或调用路径。
- 如需在新机创建测试身份，先运行 `python -B qiyu_probe_visitor.py`，在 [SDK 设置页](http://127.0.0.1:8770/) 点击一次「设置测试访客」。它只调用 [Web SDK 访客配置](https://b.163.com/docs/qiyu/sdks/web/crm)，不打开会话窗口。关闭后重新运行将复用本机标识。如客户中心无该访客，需由企业授权的人员另行建档。联调服务没有自动写入 CRM 的功能。
- `qiyu_overseas_probe.py` 仅调用 [客户资料查询](https://b.163.com/docs/qiyu/api/user/post-openapi-crm-queryCrmInfo) 和 [用户服务记录](https://b.163.com/docs/qiyu/api/user/post-openapi-user-service-record)。联调台不上传本地会话、订单或正文。
- `qiyu_orders.py` 提供 `OrderProvider.list_orders(uid)`。在服务组装处替换 `DemoOrders` 即可接入其他平台，同时把 `Lab.context` 中的演示账号映射改为业务账号绑定。实际部署应通过真实员工认证和七鱼会话归属验证后再查询，缺失或冲突时停止关联，不按姓名猜测。

## 回归检查

以下命令使用已配置的 Python 虚拟环境和 Node.js 24。没有离线模型时可将第一条命令的解释器换为 `python`，依赖已安装模型的测试会跳过。

```powershell
.\.qiyu\local-mt\env\Scripts\python.exe -B -m unittest discover -s tests -p "test_*.py"
node --test tests/*.test.cjs
```

单元测试模拟七鱼请求，不会写入或读取企业数据。已安装模型时会实际运行本地英译中测试。

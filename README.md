# 丰实 AI 客服

本仓库保存丰实 AI 客服项目的代码。当前版本提供网易七鱼接入工具，支持收发消息、申请人工客服、查询会话和批量导出记录。

## 快速开始

接受 GitHub 协作邀请后，用有访问权限的账号克隆仓库。Python 脚本只使用标准库，需要 Python 3.9 或更高版本。

```sh
git clone https://github.com/LoveWood233/fengshi-ai-customer-service.git
cd fengshi-ai-customer-service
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

发送脚本会直接调用七鱼接口，请先确认测试账号和访客 ID。使用 Postman 时，导入 `七鱼会话调试.postman_collection.json`，只在本地填写变量值。

## 团队协作

- 从 `main` 创建分支，提交改动后发起 Pull Request，方便团队审查。
- 通过团队的安全渠道单独获取凭据。请勿提交企业配置、密钥、会话记录或包含签名的调试输出。
- 提交前用 `git diff --cached` 检查内容，尤其留意从 Postman 重新导出的变量值。

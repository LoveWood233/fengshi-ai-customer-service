"""生成网易七鱼服务端 OpenAPI 请求的 URL 查询参数。"""

import hashlib
import os
import time
from getpass import getpass
from typing import Dict


def qiyu_checksum(body: bytes, timestamp: str, app_secret: str) -> str:
    """用请求中的秒级时间戳和原始正文字节计算七鱼签名。"""
    body_md5 = hashlib.md5(body).hexdigest()
    signature_input = (app_secret + body_md5 + timestamp).encode("utf-8")
    return hashlib.sha1(signature_input).hexdigest()


def qiyu_auth_params(body: bytes = b"", *, app_key: str, app_secret: str) -> Dict[str, str]:
    """默认生成空请求体的鉴权参数。有请求内容时传入实际发送的字节。"""
    if not app_key or not app_secret:
        raise ValueError("请填写七鱼 appKey 和 appSecret")

    timestamp = str(int(time.time()))
    checksum = qiyu_checksum(body, timestamp, app_secret)

    return {"appKey": app_key, "time": timestamp, "checksum": checksum}


def read_credentials() -> tuple[str, str]:
    """从环境变量读取七鱼凭据，未配置时在终端输入。"""
    app_key = os.environ.get("QIYU_APP_KEY") or input("七鱼 AppKey：").strip()
    app_secret = os.environ.get("QIYU_APP_SECRET") or getpass("七鱼 AppSecret：").strip()
    return app_key, app_secret


if __name__ == "__main__":
    app_key, app_secret = read_credentials()
    print(qiyu_auth_params(app_key=app_key, app_secret=app_secret))

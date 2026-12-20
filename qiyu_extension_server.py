"""在公司服务端组装扩展 API。认证函数由员工登录系统提供。"""

import os

from qiyu_extension_api import create_app
from qiyu_extension_model import AssistantEngine
from qiyu_staff_api import QiyuClient, StaffService


def build_application(identify, env=None):
    """入口为 WSGI。identify(token) 只接收本企业签发的短期访问令牌。"""
    config = os.environ if env is None else env
    engine = AssistantEngine(config["FS_AI_ENDPOINT"], config["FS_AI_KEY"], config["FS_AI_MODEL"])
    enabled = config.get("FS_VERIFY_QIYU", "1")
    if enabled not in ("1", "0"):
        raise ValueError("FS_VERIFY_QIYU 必须是 1 或 0")
    service = None
    if enabled == "1":
        service = StaffService(QiyuClient(config["QIYU_API_HOST"], config["QIYU_APP_KEY"],
                                        config["QIYU_APP_SECRET"]))
    return create_app(engine, identify, config["FS_EXTENSION_ORIGIN"], service)

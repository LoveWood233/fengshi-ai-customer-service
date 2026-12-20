"""本机员工端演示。所有数据为虚构数据，程序不会读取企业配置或发出外部请求。"""

import argparse
import re
import time
from pathlib import Path
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from qiyu_staff_api import DETAIL, MESSAGES, RECORDS, StaffError, StaffService
from qiyu_staff_http import create_app

HOST = "127.0.0.1"
ROOT = Path(__file__).resolve().parent / "staff"
STATIC = {
    "/": "demo/index.html",
    "/toolbar": "demo/toolbar.html",
    "/demo.js": "demo/demo.js",
    "/toolbar.js": "demo/toolbar.js",
    "/style.css": "demo/style.css",
    "/qiyu-staff.js": "qiyu-staff.js",
    "/panel.js": "panel.js",
    "/panel.css": "panel.css",
}
TYPES = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}
CUSTOMERS = {
    1: ("陈知予", "会员回访", "卧室家具", "物流与配送", "周末也能安排送装吗？", "可以，订单发货后可在配送页预约周末时段。"),
    2: ("林嘉宁", "首次装修", "客厅家具", "尺寸咨询", "沙发的扶手可以拆下来吗？", "这款的扶手可以拆卸，入户前可以先量一下门宽。"),
    3: ("匿名访客", "", "网站咨询", "", "", ""),
}
START = int(time.time()) * 1000
DAY = 86400000


class FixtureClient:
    """模拟七鱼的上游响应，让演示走与真实请求相同的会话授权和记录整理逻辑。"""

    def post(self, path, payload):
        if path == RECORDS:
            for c in (1, 2):
                if payload["uid"] == f"member-{7200+c}":
                    _, _, _, topic, *_ = CUSTOMERS[c]
                    return {"code": 200, "result": [
                        {"id": 65000+c, "sessionType": 0, "uid": payload["uid"],
                         "startTime": START-2*DAY, "closeTime": START-2*DAY+180000,
                         "categoryPath": topic, "staffName": "小孟", "status": 1,
                         "satisfactionName": "满意", "platform": "Web"},
                        {"id": 66000+c, "sessionType": 6, "worksheetCreateTime": START-8*DAY,
                         "workSheetTitle": "预约上门安装" if c == 1 else "申请寄送面料样册"},
                        {"id": 67000+c, "sessionType": 1, "startTime": START-16*DAY,
                         "categoryPath": "到货时间确认" if c == 1 else "门店到访咨询",
                         "staffName": "周然"},
                    ]}
        elif path in (DETAIL, MESSAGES):
            sid = payload["sessionId"]
            old = sid in (65001, 65002)
            if old or re.fullmatch("8[123][12][0-9]{4}", str(sid)):
                c = sid - 65000 if old else int(str(sid)[1])
                name, tag, source, topic, question, reply = CUSTOMERS[c]
                if path == DETAIL:
                    return {"code": 200, "data": {
                        "id": sid, "sType": 0, "interaction": 0, "userId": 5200+c,
                        "foreignId": f"member-{7200+c}" if c != 3 else None,
                        "userName": name, "staffId": 902 if old else 901,
                        "beginer": 1 if old else int(str(sid)[2]), "fromType": "Web",
                        "fromTitle": source, "userTags": [{"name": tag}] if tag else [],
                        "category": topic, "vipLevel": 2 if c == 1 else 0,
                        "startTime": START-2*DAY if old else START, "endTime": START-2*DAY+180000 if old else 0,
                    }}
                return {"code": 200, "data": [
                    {"id": 800000+i, "sessionId": sid, "time": START-2*DAY+30000*i,
                     "from": 1-i, "mType": 1, "msg": text, "status": 1}
                    for i, text in enumerate((question, reply)) if old
                ]}
        raise StaffError(404, "demo_missing", "没有这条演示记录。")


def demo_app(port):
    origin = f"http://{HOST}:{port}"

    class DemoService(StaffService):
        def login(self, staff_name):
            return {"sdkUrl": origin + "/toolbar"}

    # 仅适用于此离线夹具，正式挂载必须通过登录态获取员工身份。
    api = create_app(DemoService(FixtureClient()),
                     lambda env: {"staffId": "901", "staffName": "demo"}, origin)

    def app(environ, start_response):
        path = environ["PATH_INFO"]
        if environ.get("HTTP_HOST") != f"{HOST}:{port}":
            start_response("403 Forbidden", [])
            return []
        if path.startswith("/api/"):
            return api(environ, start_response)
        if path not in STATIC or environ["REQUEST_METHOD"] != "GET":
            start_response("404 Not Found", [])
            return []
        file = ROOT / STATIC[path]
        body = file.read_bytes()
        start_response("200 OK", [
            ("Content-Type", TYPES[file.suffix] + "; charset=utf-8"),
            ("Cache-Control", "no-store"), ("Content-Length", str(len(body))),
            ("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'self'; "
                                        "object-src 'none'; form-action 'none'; img-src 'self' data:"),
            ("X-Content-Type-Options", "nosniff"),
        ])
        return [body]
    return app


class Server(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class Handler(WSGIRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    # --port 0 由系统分配空闲端口，绑定完成后才能确定同源校验使用的地址。
    with make_server(HOST, args.port, None, Server, Handler) as server:
        server.set_app(demo_app(server.server_port))
        print(f"员工工作台演示 http://{HOST}:{server.server_port}/  Ctrl+C 停止", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

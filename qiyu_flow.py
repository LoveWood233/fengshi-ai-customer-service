"""本地会话联调。云端只读一个固定测试 UID，绝不提交本地消息或本地会话 ID。"""
import argparse
import json
import re
import secrets
import threading
import time
from collections import OrderedDict
from http import HTTPStatus
from pathlib import Path
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from qiyu_language import detect_language
from qiyu_local_mt import translate_en
from qiyu_orders import DemoOrders
from qiyu_staff_api import StaffError, StaffService, DETAIL, MESSAGES, RECORDS
from qiyu_staff_http import create_app

HOST = "127.0.0.1"
ROOT = Path(__file__).resolve().parent
STATIC = {"/" + name: ROOT / "flow" / name for name in (
    "index.html", "app.js", "style.css", "sdk.html", "sdk.js", "sdk.css")}
STATIC["/"] = STATIC["/index.html"]
for filename in ("extension/adapter.js", "extension/settings.js", "extension/samples.js", "staff/qiyu-staff.js"):
    STATIC["/" + filename] = ROOT / filename
VISITORS = {1: "Mia · 测试访客", 2: "小森 · 测试访客", 3: "Linh · 测试访客"}
SAMPLES = {
    "昨日届いたバッグを返品したいのですが、可能ですか？": "我想退掉昨天收到的包，可以吗？",
    "思っていたより小さくて、まだ使っていません。": "比想象中小，还没用过。",
    "タグも付いたままです。送料は自己負担ですか？": "吊牌也还在。退货运费要自己承担吗？",
    "Kệ sách mình vừa nhận bị thiếu phụ kiện.": "我刚收到的书架缺了配件。",
    "Thiếu hai con ốc vít nên mình chưa lắp được kệ.": "少了两颗螺丝，所以书架还没法装。",
    "Trong hướng dẫn, hai con vít này có ký hiệu B.": "说明书上这两颗螺丝的编号是 B。",
}


def translate(text):
    lang = detect_language(text)
    if lang == "zh":
        return {"language": lang, "zh": text, "engine": "中文原文"}
    if lang == "en":
        try:
            return {"language": lang, "zh": translate_en(text), "engine": "本机 OPUS-MT"}
        except RuntimeError:
            return {"language": lang, "zh": None, "engine": "请检查本机模型或将长文拆分为短句"}
    if lang in ("ja", "vi"):
        if text in SAMPLES:
            return {"language": lang, "zh": SAMPLES[text], "engine": "本地示例译文"}
        try:
            from qiyu_more_mt import translate_to_zh
            return {"language": lang, "zh": translate_to_zh(text, lang), "engine": "本机经英语转译 · 实验结果请核对"}
        except (ImportError, RuntimeError):
            pass
    return {"language": lang, "zh": None, "engine": "未匹配可用译法，已保留原文"}


def invalid():
    return StaffError(400, "INVALID", "请检查来信、会话或消息编号。")


def new_id():
    # 大于 JS 安全整数，故所有跨进程传输均使用十进制字符串。
    return str(10**17 + secrets.randbelow(8 * 10**17))


class LocalSDK:
    """模拟工具条背后的会话服务。仅进程内保留最近 60 个会话，每个最多 100 条。"""

    def __init__(self, cloud_uid=None):
        self.lock = threading.RLock()
        self.sessions = OrderedDict()
        self.events = OrderedDict()
        self.uids = {n: f"fs-demo-{n}" for n in VISITORS}
        if cloud_uid:
            self.uids[1] = cloud_uid

    def receive(self, payload):
        if set(payload) != {"profile", "sessionId", "text", "eventId"}:
            raise invalid()
        p, sid, text, eid = (payload[k] for k in ("profile", "sessionId", "text", "eventId"))
        if (type(p) is not int or p not in VISITORS or not isinstance(text, str)
                or not 1 <= len(text.strip()) <= 600 or len(text) > 600
                or re.search(r"[\x00\ud800-\udfff]", text)
                or not isinstance(eid, str) or not re.fullmatch(r"[0-9a-f-]{36}", eid)
                or (sid is not None and not isinstance(sid, str))):
            raise invalid()
        with self.lock:
            if eid in self.events:
                original, reply = self.events[eid]
                if original != payload or reply["sessionId"] not in self.sessions:
                    raise invalid()
                return reply
            created = sid is None
            now = int(time.time() * 1000)
            if created:
                sid = new_id()
                self.sessions[sid] = {"profile": p, "start": now, "rows": []}
                if len(self.sessions) > 60:
                    self.sessions.popitem(last=False)
            session = self.sessions.get(sid)
            if not session or session["profile"] != p:
                raise invalid()
            self.sessions.move_to_end(sid)
            mid = new_id()
            session["rows"].append({"id": mid, "sessionId": sid, "from": 1, "time": now,
                                    "status": 1, "mType": 1, "msg": text.strip()})
            del session["rows"][:-100]
            reply = {"sessionId": sid, "messageId": mid, "userId": str(65000+p),
                     "text": text.strip(), "created": created}
            self.events[eid] = (payload.copy(), reply)
            if len(self.events) > 500:
                self.events.popitem(last=False)
            return reply

    def post(self, path, payload):
        with self.lock:
            if path == RECORDS:
                return {"result": []}
            sid = str(payload["sessionId"])
            session = self.sessions.get(sid)
            if not session:
                raise invalid()
            p = session["profile"]
            if path == DETAIL:
                return {"data": {"id": sid, "userId": 65000+p, "staffId": 901, "sType": 0,
                                 "userName": VISITORS[p], "foreignId": self.uids[p], "beginer": 1,
                                 "startTime": session["start"], "fromType": "Web"}}
            if path == MESSAGES:
                return {"data": list(session["rows"])}
            raise invalid()


class Lab(StaffService):
    def __init__(self, probe=None, uid=None, orders=None):
        if (probe or uid) and (not probe or not re.fullmatch(r"fs-test-\d{8}-[a-f0-9]{12}", uid or "")):
            raise ValueError("仅允许 SDK 联调脚本生成的测试访客。")
        super().__init__(LocalSDK(uid))
        self.probe, self.uid = probe, uid
        self.orders = orders or DemoOrders()
        self.cloud_lock = threading.Lock()
        self.cloud_cache = None

    def login(self, staff_name):
        raise invalid()  # 联调不提供真实坐席登录

    def context(self, staff_id, session_id):
        data = super().context(staff_id, session_id)
        uid = data["customer"]["uid"]
        # 仅本次测试把唯一海外测试访客映射到平台 A 的演示账户。
        order_uid = "fs-demo-1" if uid == self.uid else uid
        data["orders"] = self.orders.list_orders(order_uid)
        data["orderSource"] = "模拟订单平台"
        data["cloudEnabled"] = bool(self.probe and uid == self.uid)
        return data

    def lookup(self, params):
        if set(params) != {"sessionId"} or not isinstance(params["sessionId"], str):
            raise invalid()
        sid = params["sessionId"]
        with self.client.lock:
            if sid not in self.client.sessions:
                raise invalid()
            uid = self._assigned("901", sid)["foreignId"]
        if not self.probe or uid != self.uid:
            raise StaffError(403, "LOCAL_ONLY", "此访客只在本机模拟。")
        with self.cloud_lock:
            if self.cloud_cache and time.monotonic() - self.cloud_cache[0] < 45:
                return dict(self.cloud_cache[1], cached=True)
            result = self.probe.lookup(uid)
            if all(row["state"] == "found" for row in result.values()):
                self.cloud_cache = time.monotonic(), result
            return dict(result, cached=False)

    def translate_message(self, params):
        if set(params) != {"sessionId", "messageId", "text"} or not all(isinstance(v, str) for v in params.values()):
            raise invalid()
        sid = params["sessionId"]
        rows = self.messages("901", sid, sid)["messages"]
        row = next((r for r in rows if r["id"] == params["messageId"]), None)
        if not row or row["from"] != 1 or not row["msg"] or row["msg"] != params["text"]:
            raise invalid()
        return dict(translate(row["msg"]), sessionId=sid, messageId=row["id"], matched=True)


def application(lab, port):
    authority = f"{HOST}:{port}"
    origin = "http://" + authority
    staff = create_app(lab, lambda env: {"staffId":"901", "staffName":"local"}, origin)
    actions = {"/lab/receive": lab.client.receive, "/lab/translate": lab.translate_message,
               "/lab/overseas": lab.lookup}

    def app(env, start):
        path = env["PATH_INFO"]
        def respond(body, mime="application/json", status=200):
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode()
            start(str(status) + " " + HTTPStatus(status).phrase, [
                ("Content-Type", mime + "; charset=utf-8"), ("Content-Length", str(len(body))),
                ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
                ("Referrer-Policy", "no-referrer"), ("Cross-Origin-Resource-Policy", "same-origin"),
                ("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; "
                 "img-src 'self' data:; form-action 'none'; frame-ancestors 'self'")])
            return [body]
        if env.get("HTTP_HOST") != authority or env.get("QUERY_STRING"):
            return respond({}, status=403)
        if path.startswith("/api/qiyu/staff/"):
            return staff(env, start)
        if path in STATIC and env["REQUEST_METHOD"] == "GET":
            file = STATIC[path]
            return respond(file.read_bytes(), {".html":"text/html",".css":"text/css",".js":"text/javascript"}[file.suffix])
        if path not in actions:
            return respond({}, status=404)
        if (env["REQUEST_METHOD"] != "POST" or env.get("HTTP_ORIGIN") != origin
                or env.get("HTTP_X_FLOW") != "1" or env.get("HTTP_SEC_FETCH_SITE","same-origin") != "same-origin"
                or env.get("CONTENT_TYPE","").split(";")[0] != "application/json"):
            return respond({}, status=403)
        try:
            size = int(env.get("CONTENT_LENGTH") or 0)
            if not 0 < size <= 8192:
                raise invalid()
            params = json.loads(env["wsgi.input"].read(size).decode())
            if not isinstance(params, dict):
                raise invalid()
            return respond(actions[path](params))
        except StaffError as exc:
            return respond({"error":exc.message}, status=exc.status)
        except (ValueError, RecursionError):
            return respond({"error":"无效参数。"}, status=400)
        except Exception:
            return respond({"error":"本机处理失败，请核对模型及依赖。"}, status=503)
    return app


class Server(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class Handler(WSGIRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--overseas", action="store_true", help="只查询已配置的测试访客，不开会话，不发消息")
    parser.add_argument("--port", type=int, default=8769)
    args = parser.parse_args()
    if args.overseas:
        from qiyu_overseas_probe import OverseasProbe
        from qiyu_probe_visitor import visitor_uid
        lab = Lab(OverseasProbe.from_local(), visitor_uid())
    else:
        lab = Lab()
    with make_server(HOST, args.port, None, Server, Handler) as server:
        server.set_app(application(lab, server.server_port))
        print(f"联调台 http://{HOST}:{server.server_port}/",flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

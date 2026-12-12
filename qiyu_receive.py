"""七鱼消息与事件接收端。运行 python qiyu_receive.py --help 查看用法。"""

import argparse
import hmac
import json
import os
import re
import sqlite3
import time
from contextlib import closing
from getpass import getpass
from pathlib import Path
from socketserver import ThreadingMixIn
from urllib.parse import parse_qs
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from qiyu_auth import qiyu_checksum


DEFAULT_PATH = "/2qiyu/qiyu/events"
DEFAULT_DB = Path.home() / ".qiyu" / "inbox.sqlite3"
MAX_BODY = 16 * 1024 * 1024


def create_receiver(app_secret: str, db_path=DEFAULT_DB, callback_path=DEFAULT_PATH):
    """返回可挂载到 WSGI 服务器的应用。仅在事件成功落库后确认接收。"""
    if not app_secret:
        raise ValueError("请填写七鱼 appSecret")
    db_path = Path(db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(db_path)) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS inbox (
            id INTEGER PRIMARY KEY, event_type TEXT NOT NULL, msg_id TEXT,
            body TEXT NOT NULL, received_at INTEGER NOT NULL,
            UNIQUE(event_type, msg_id)
        )""")
        db.commit()

    def receive(environ, start_response):
        def reply(status, body=b""):
            start_response(status, [("Content-Type", "text/plain; charset=utf-8"),
                                    ("Content-Length", str(len(body)))])
            return [body]

        if environ["PATH_INFO"] != callback_path:
            return reply("404 Not Found")
        if environ["REQUEST_METHOD"] != "POST":
            return reply("405 Method Not Allowed")
        try:
            query = parse_qs(environ["QUERY_STRING"], keep_blank_values=True, max_num_fields=20)
            timestamp, = query["time"]
            checksum, = query["checksum"]
            event_type, = query.get("eventType", [None])
            size = int(environ.get("CONTENT_LENGTH") or 0)
        except (KeyError, ValueError):
            return reply("400 Bad Request", b"Invalid callback parameters")
        if size <= 0:
            return reply("400 Bad Request", b"Missing body")
        if size > MAX_BODY:
            return reply("413 Payload Too Large")
        if (not re.fullmatch(r"[0-9]{1,12}", timestamp)
                or abs(int(time.time()) - int(timestamp)) >= 300
                or not re.fullmatch(r"[0-9a-f]{40}", checksum)):
            return reply("403 Forbidden")
        raw = environ["wsgi.input"].read(size)
        if len(raw) != size:
            return reply("400 Bad Request", b"Incomplete body")
        if not hmac.compare_digest(checksum, qiyu_checksum(raw, timestamp, app_secret)):
            return reply("403 Forbidden")

        try:
            body = raw.decode("utf-8")
            payload = json.loads(body)
        except (UnicodeDecodeError, json.JSONDecodeError):
            return reply("400 Bad Request", b"Invalid JSON")
        if not isinstance(payload, dict):
            return reply("400 Bad Request", b"Expected a JSON object")
        if event_type is None and {"uid", "msgType", "msgId", "content"} <= payload.keys():
            event_type = "MSG"
        if not event_type:
            return reply("400 Bad Request", b"Missing event type")
        msg_id = None
        if event_type == "MSG":
            msg_id = payload.get("msgId")
            if not isinstance(msg_id, str) or not msg_id:
                return reply("400 Bad Request", b"Missing message ID")
        try:
            with closing(sqlite3.connect(db_path, timeout=3)) as db:
                db.execute("""INSERT INTO inbox(event_type, msg_id, body, received_at)
                    VALUES (?, ?, ?, ?) ON CONFLICT(event_type, msg_id) DO NOTHING""",
                           (event_type, msg_id, body, int(time.time())))
                db.commit()
        except sqlite3.Error:
            return reply("503 Service Unavailable", b"Inbox unavailable")
        return reply("200 OK")

    return receive


class LocalServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class LocalHandler(WSGIRequestHandler):
    timeout = 8

    def log_request(self, code="-", size="-"):
        # 请求查询串含有签名，终端只显示状态码。
        self.log_message("callback HTTP %s", code)


def main():
    parser = argparse.ArgumentParser(description="接收七鱼的客服回复和会话事件，或查看本地收件箱")
    commands = parser.add_subparsers(dest="action", required=True)
    listen = commands.add_parser("listen", help="启动回调服务")
    listen.add_argument("--host", default="127.0.0.1")
    listen.add_argument("--port", type=int, default=8000)
    listen.add_argument("--path", default=DEFAULT_PATH)
    show = commands.add_parser("inbox", help="按接收顺序查看最近的消息和事件")
    show.add_argument("--limit", type=int, default=20)
    for command in (listen, show):
        command.add_argument("--db", type=Path, default=DEFAULT_DB)
    args = parser.parse_args()
    if args.action == "inbox":
        if args.limit < 1:
            parser.error("--limit 应为正整数")
        if not args.db.exists():
            print("收件箱为空")
            return
        with closing(sqlite3.connect(args.db)) as db:
            rows = db.execute("SELECT event_type, body FROM inbox ORDER BY id DESC LIMIT ?",
                              (args.limit,)).fetchall()
        for event_type, body in reversed(rows):
            print(event_type, json.dumps(json.loads(body), ensure_ascii=False))
        if not rows:
            print("收件箱为空")
        return

    if not args.path.startswith("/") or "?" in args.path:
        parser.error("--path 应为以 / 开头的回调路径")
    secret = os.environ.get("QIYU_APP_SECRET") or getpass("七鱼 appSecret：")
    app = create_receiver(secret, args.db, args.path)
    with make_server(args.host, args.port, app, LocalServer, LocalHandler) as server:
        print(f"正在监听 http://{args.host}:{server.server_port}{args.path}", flush=True)
        print(f"收件箱：{args.db}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

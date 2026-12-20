"""仅在回环地址提供七鱼 Web SDK 调试页。运行 python qiyu_web_debug.py。"""

import argparse
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"


def read_app_key():
    key = os.environ.get("QIYU_APP_KEY", "").strip()
    config = ROOT / "qiyu企业配置信息.txt"
    if not key and config.is_file():
        with config.open(encoding="utf-8-sig") as stream:
            for line in stream:
                match = re.fullmatch(r"\s*appkey\s*[:：=]\s*([A-Za-z0-9_-]+)\s*", line, re.I)
                if match:
                    key = match[1]
                    break
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", key):
        raise SystemExit("请先设置环境变量 QIYU_APP_KEY，填写七鱼网站接入代码中的 AppKey。")
    return key


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    key = read_app_key()

    class Page(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.headers.get("Host") != f"{HOST}:{self.server.server_port}":
                self.send_error(403)
                return
            if self.path != "/":
                self.send_error(404)
                return
            page = (ROOT / "qiyu_web_debug.html").read_text(encoding="utf-8")
            body = page.replace("__QIYU_APP_KEY__", key).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            self.end_headers()
            self.wfile.write(body)

        def log_request(self, code="-", size="-"):
            self.log_message("HTTP %s", code)

    with ThreadingHTTPServer((HOST, args.port), Page) as server:
        print(f"七鱼 Web 调试页 http://{HOST}:{server.server_port}/  按 Ctrl+C 停止", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

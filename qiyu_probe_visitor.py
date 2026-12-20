"""只用海外 Web SDK 设置同一个虚构访客。按按钮前不加载外部代码，不打开客服窗口。"""
import re
import secrets
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from qiyu_web_debug import read_app_key

STORE = Path(__file__).resolve().parent / ".qiyu" / "flow-visitor.txt"


def visitor_uid(create=False):
    if create and not STORE.exists():
        STORE.parent.mkdir(exist_ok=True)
        with STORE.open("x", encoding="ascii") as f:
            f.write("fs-test-" + datetime.now().strftime("%Y%m%d") + "-" + secrets.token_hex(6))
    uid = STORE.read_text(encoding="ascii").strip()
    if not re.fullmatch("fs-test-[0-9]{8}-[a-f0-9]{12}", uid):
        raise ValueError("仅允许本机生成的测试标识")
    return uid


PAGE = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<title>丰实客服 · 海外 SDK 联调</title>
<style>body{margin:8vh auto;max-width:600px;color:#222c40;font:16px/1.75 system-ui}
button{background:#454eca;border:0;border-radius:8px;padding:12px 20px;color:white;font:inherit}</style>
<h1>海外 SDK 测试访客</h1><p>仅设置虚构访客身份，不打开聊天窗口，不发送消息。</p>
<p>测试标识 <code>__UID__</code></p><button id="start">设置测试访客</button><p role="status" id="state">等待开始</p>
<script>
const state = document.querySelector('#state');
document.querySelector('#start').onclick = function () {
  this.disabled = true;
  state.textContent = '加载海外版脚本';
  const script=document.createElement('script');
  script.src='https://servehub.aiconn.com/script/__APP__.js?sessionInvite=false&hidden=1';
  script.onerror=()=>state.textContent='脚本加载失败';
  script.onload=()=>{
    state.textContent='等待 SDK 初始化';
    ysf('onready',()=>{
      if (window.started) return;
      window.started=true;
      state.textContent='正在设置访客';
      const label='丰实联调测试访客-请忽略';
      ysf('config',{uid:'__UID__',name:label,connectYunxin:true,data:JSON.stringify([{key:'real_name',value:label}]),
        success:()=>state.textContent='SDK 已确认访客配置',
        error:()=>state.textContent='SDK 访客设置失败'});
    });
  };
  document.head.append(script);
};
</script></html>"""


def main():
    body = PAGE.replace("__APP__", read_app_key()).replace("__UID__", visitor_uid(True)).encode("utf-8")

    class Page(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != "/" or self.headers.get("Host") != "127.0.0.1:8770":
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    with HTTPServer(("127.0.0.1", 8770), Page) as server:
        print("海外测试访客 http://127.0.0.1:8770/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

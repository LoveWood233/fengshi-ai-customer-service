"""从企业服务端代访客向网易七鱼发送消息。"""

import argparse
import base64
import getpass
import hashlib
import json
import math
import os
from pathlib import Path
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from qiyu_auth import qiyu_auth_params


UPLOAD_LIMIT = 5 * 1024 * 1024


class QiyuError(Exception):
    """请求失败时保留七鱼业务返回码和原始响应字段。"""

    def __init__(self, message, response=None):
        super().__init__(message)
        self.response = response or {}
        self.code = self.response.get("code")


class QiyuClient:
    def __init__(self, app_key, app_secret, *, host="qiyukf.com", timeout=15):
        address = host.strip().rstrip("/")
        parsed = urlsplit(address if "://" in address else "https://" + address)
        if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
                or parsed.password is not None or parsed.query or parsed.fragment or parsed.path):
            raise ValueError("QIYU_API_HOST 应为 HTTPS 主机名，可带端口，请勿附加路径或查询参数")
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("请求超时必须为正数")
        self.origin = "https://" + parsed.netloc
        self.app_key = app_key
        self.app_secret = app_secret
        self.timeout = timeout

    def _post(self, path, body, content_type, sign_bytes):
        auth = qiyu_auth_params(sign_bytes, app_key=self.app_key, app_secret=self.app_secret)
        request = Request(self.origin + path + "?" + urlencode(auth), data=body,
                          headers={"Content-Type": content_type}, method="POST")
        try:
            with urlopen(request, timeout=self.timeout) as response:
                result = json.load(response)
        except HTTPError as exc:
            with exc:
                raise QiyuError(f"{path} 返回 HTTP {exc.code}，请核对服务域名和接口权限") from exc
        except (URLError, OSError) as exc:
            raise QiyuError(f"{path} 无法取得响应，请检查网络、域名或请求超时。发送结果未知") from exc
        except (ValueError, UnicodeError) as exc:
            raise QiyuError(f"{path} 返回了无法解析的 JSON，请核对服务域名") from exc
        if not isinstance(result, dict) or "code" not in result:
            raise QiyuError(f"{path} 的响应缺少七鱼业务状态码")
        if result["code"] != 200:
            raise QiyuError(f"{path} 返回 {result['code']}，{result.get('message') or '请查看七鱼错误码说明'}",
                            result)
        return result

    def _post_json(self, path, payload):
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        return self._post(path, body, "application/json;charset=utf-8", body)

    def _send(self, uid, kind, content):
        return self._post_json("/openapi/message/send", {"uid": uid, "msgType": kind, "content": content})

    def send_text(self, uid, content):
        if not uid or not isinstance(content, str) or not 1 <= len(content) <= 4000:
            raise ValueError("请填写访客 uid 和 1 至 4000 个字符的文本")
        return self._send(uid, "TEXT", content)

    def apply_staff(self, uid, *, staff_id=None, group_id=None):
        """申请人工客服。可指定坐席或客服组。"""
        if not uid:
            raise ValueError("请填写访客 uid")
        if staff_id is not None and group_id is not None:
            raise ValueError("申请人工时请选择坐席或客服组中的一种")
        payload = {"uid": uid, "staffType": 1}
        if staff_id is not None:
            payload["staffId"] = staff_id
        if group_id is not None:
            payload["groupId"] = group_id
        return self._post_json("/openapi/event/applyStaff", payload)

    def _send_file(self, uid, path, kind, metadata):
        if not uid:
            raise ValueError("请填写访客 uid")
        if any(not isinstance(n, int) or n <= 0 for n in metadata.values()):
            raise ValueError("文件的宽、高或时长必须为正整数")
        with Path(path).open("rb") as stream:
            data = stream.read(UPLOAD_LIMIT + 1)
        if not data or len(data) > UPLOAD_LIMIT:
            raise ValueError("上传文件必须非空且不超过 5 MiB")
        result = self._post("/openapi/message/sendFile", base64.b64encode(data),
                            "text/plain;charset=ISO-8859-1", data)
        if not isinstance(result.get("url"), str) or not result["url"].strip():
            raise QiyuError("七鱼上传响应缺少文件 URL")
        content = {"url": result["url"], "size": len(data), "md5": hashlib.md5(data).hexdigest()}
        return self._send(uid, kind, {**content, **metadata})

    def send_image(self, uid, path, *, width=None, height=None):
        dimensions = {key: n for key, n in (("w", width), ("h", height)) if n is not None}
        return self._send_file(uid, path, "PICTURE", dimensions)

    def send_audio(self, uid, path, *, duration_ms):
        return self._send_file(uid, path, "AUDIO", {"dur": duration_ms})


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timeout", type=float, default=15, help="单次 HTTP 请求超时秒数，默认 15")
    actions = parser.add_subparsers(dest="command", required=True)
    text = actions.add_parser("text", help="发送访客文本")
    text.add_argument("--content", required=True)
    staff = actions.add_parser("staff", help="申请人工客服")
    target = staff.add_mutually_exclusive_group()
    target.add_argument("--staff-id", type=int)
    target.add_argument("--group-id", type=int)
    image = actions.add_parser("image", help="上传并发送图片")
    image.add_argument("--width", type=int)
    image.add_argument("--height", type=int)
    audio = actions.add_parser("audio", help="上传并发送语音")
    audio.add_argument("--duration-ms", required=True, type=int, help="语音时长，毫秒")
    for action in (image, audio):
        action.add_argument("--file", required=True)
    for action in (text, staff, image, audio):
        action.add_argument("--uid", required=True, help="企业应用内的访客 ID")
    args = parser.parse_args(argv)
    try:
        app_key = os.environ.get("QIYU_APP_KEY") or input("七鱼 AppKey：").strip()
        secret = os.environ.get("QIYU_APP_SECRET") or getpass.getpass("七鱼 AppSecret：")
        client = QiyuClient(app_key, secret, host=os.environ.get("QIYU_API_HOST") or "qiyukf.com",
                            timeout=args.timeout)
        if args.command == "text":
            result = client.send_text(args.uid, args.content)
        elif args.command == "staff":
            result = client.apply_staff(args.uid, staff_id=args.staff_id, group_id=args.group_id)
        elif args.command == "image":
            result = client.send_image(args.uid, args.file, width=args.width, height=args.height)
        else:
            result = client.send_audio(args.uid, args.file, duration_ms=args.duration_ms)
    except (QiyuError, OSError, ValueError, EOFError) as exc:
        print(f"请求失败：{exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""七鱼员工端服务。员工身份必须由宿主应用的服务端提供，不能信任浏览器。"""

import json
import math
import re
import time
from contextlib import closing
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlencode, urlsplit

from qiyu_auth import qiyu_auth_params


LOGIN = "/openapi/staff/login"
DETAIL = "/openapi/export/session/one"
RECORDS = "/openapi/user/service/record"
MESSAGES = "/openapi/export/session/one/message"
RECORD_LIMIT = 20
_MAX_BYTES = 8 * 1024 * 1024
_HOST = re.compile(
    r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)?"
    r"(?P<region>qiyukf\.com|servehub\.aiconn\.com)", re.ASCII | re.I
)


class StaffError(Exception):
    """只包含可回传给前端的错误信息，不包括请求 URL、响应原文或客户数据。"""

    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _bad_response():
    return StaffError(502, "qiyu_response", "七鱼返回数据异常，请核对接口和企业服务区域。")


def _denied():
    return StaffError(403, "access_denied", "当前员工无权查询该会话或记录。")


def _integer(value):
    if type(value) is int:
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,19}", value):
        return int(value)
    return None


def _id(value):
    number = _integer(value)
    if number is not None and 0 < number < 2**63:
        return str(number)
    return None


def _text(value):
    return value if isinstance(value, str) and value.strip() else None


def _business_error(code):
    messages = {
        14001: "请核对七鱼 AppKey 和企业服务区域。",
        14002: "七鱼签名验证失败，请核对服务端凭据。",
        14003: "七鱼请求时间戳无效，请校准服务器时钟。",
        14008: "请核对七鱼企业和出口 IP 白名单。",
        14009: "已达到七鱼接口频率限制，请稍后重试。",
        14515: "请检查企业是否已开通对应的七鱼接口。",
    }
    return StaffError(429 if code == 14009 else 502, f"qiyu_{code}",
                      messages.get(code, "七鱼接口调用失败，请检查服务和权限。"))


class QiyuClient:
    """显式指定 OpenAPI 主机。仅向七鱼 HTTPS 接口发送签名请求，不跟随重定向。"""

    def __init__(self, host, app_key, app_secret, timeout=8):
        host = host.removeprefix("https://") if isinstance(host, str) else ""
        if not _HOST.fullmatch(host):
            raise StaffError(500, "qiyu_host", "请明确配置企业所在区域的七鱼 OpenAPI 主机名。")
        if not _text(app_key) or not _text(app_secret):
            raise StaffError(500, "qiyu_credentials", "缺少七鱼服务端凭据。")
        if type(timeout) not in (float, int) or not math.isfinite(timeout) or timeout <= 0:
            raise StaffError(500, "qiyu_timeout", "请配置有效的请求超时时间。")
        self.host = host.lower()
        self._key = app_key
        self._secret = app_secret
        self.timeout = timeout

    def post(self, path, payload):
        if path not in (LOGIN, DETAIL, RECORDS, MESSAGES):
            raise StaffError(400, "qiyu_path", "不支持该七鱼接口。")
        try:
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"),
                              allow_nan=False).encode("utf-8")
        except (TypeError, ValueError, RecursionError):
            raise StaffError(400, "invalid_payload", "七鱼请求参数格式无效。") from None
        params = qiyu_auth_params(body, app_key=self._key, app_secret=self._secret)
        target = path + "?" + urlencode(params)
        try:
            with closing(HTTPSConnection(self.host, timeout=self.timeout)) as conn:
                conn.request("POST", target, body=body,
                             headers={"Content-Type": "application/json; charset=utf-8"})
                response = conn.getresponse()
                if response.status != 200:
                    raise StaffError(502, "qiyu_http", "七鱼 HTTP 请求失败，请核对服务区域和权限。")
                raw = response.read(_MAX_BYTES + 1)
            if len(raw) > _MAX_BYTES:
                raise StaffError(502, "qiyu_size", "七鱼响应超过大小限制。")
            result = json.loads(raw.decode("utf-8"))
        except TimeoutError:
            raise StaffError(504, "qiyu_timeout", "七鱼接口请求超时。") from None
        except (HTTPException, OSError):
            raise StaffError(502, "qiyu_network", "无法连接七鱼接口。") from None
        except (ValueError, RecursionError):
            raise _bad_response() from None
        if not isinstance(result, dict):
            raise _bad_response()
        # 用户服务记录的文档示例只返回 result 和 total，错误响应仍带 code。
        if (path == RECORDS and "code" not in result and isinstance(result.get("result"), list)
                and _integer(result.get("total")) is not None and int(result["total"]) >= 0):
            return result
        code = _integer(result.get("code"))
        if code is None or not 0 <= code <= 999999:
            raise _bad_response()
        if code != 200:
            raise _business_error(code)
        return result


def _toolbar_url(url, host):
    if not isinstance(url, str) or re.search(r"[\s\\\x00-\x1f\x7f]", url):
        raise _bad_response()
    try:
        parts = urlsplit(url)
    except ValueError:
        raise _bad_response() from None
    target = _HOST.fullmatch(parts.netloc)
    source = _HOST.fullmatch(host)
    if (parts.scheme != "https" or not target or not source
            or target["region"].lower() != source["region"].lower()
            or not parts.path or parts.path.startswith("//")):
        raise _bad_response()
    return url


def _closed_before(value, current):
    end = _integer(value)
    begin = _integer(current.get("startTime"))
    return end is not None and begin is not None and 0 < end <= begin and end <= time.time() * 1000


def _history(rows, uid, current):
    if not isinstance(rows, list):
        raise _bad_response()
    records = {}
    cutoff = _integer(current.get("startTime"))
    for row in rows:
        if not isinstance(row, dict):
            raise _bad_response()
        kind, rid = _integer(row.get("sessionType")), _id(row.get("id"))
        if kind not in (0, 1, 6) or rid is None:
            continue
        if kind == 0 and (rid == _id(current["id"]) or not _closed_before(row.get("closeTime"), current)):
            continue
        # 部分渠道不回显 uid，若明确返回其他用户则拒绝展示。
        if row.get("uid") not in (None, "", uid):
            continue
        start = _integer(row.get("startTime"))
        if kind == 6:
            start = _integer(row.get("worksheetCreateTime")) or start
        if cutoff is not None and start is not None and start > cutoff:
            continue
        records[kind, rid] = {
            "id": rid, "sessionType": kind, "startTime": start,
            "closeTime": _integer(row.get("closeTime")), "status": _integer(row.get("status")),
            "categoryPath": _text(row.get("categoryPath")),
            "workSheetTitle": _text(row.get("workSheetTitle")),
            "staffName": _text(row.get("staffName")),
            "satisfactionName": _text(row.get("satisfactionName")),
            "platform": _text(row.get("platform")),
        }
    recent = sorted(records.values(), key=lambda record: record["startTime"] or 0, reverse=True)
    return recent[:RECORD_LIMIT]


class StaffService:
    """每次读取都向七鱼确认当前接待员工。只使用七鱼返回的 foreignId 查询历史。"""

    def __init__(self, client):
        self.client = client

    def login(self, staff_name):
        if not _text(staff_name):
            raise _denied()
        result = self.client.post(LOGIN, {"staffName": staff_name}).get("result")
        if not isinstance(result, dict):
            raise _bad_response()
        return {"sdkUrl": _toolbar_url(result.get("sdk_url"), self.client.host)}

    def _detail(self, sid):
        if not sid:
            raise StaffError(400, "invalid_id", "会话 ID 必须是有效的正整数。")
        data = self.client.post(DETAIL, {"sessionId": int(sid)}).get("data")
        if not isinstance(data, dict) or _id(data.get("id")) != sid:
            raise _bad_response()
        return data

    def _assigned(self, staff_id, sid):
        if not _id(staff_id):
            raise _denied()
        data = self._detail(sid)
        if _id(data.get("staffId")) != _id(staff_id):
            raise _denied()
        return data

    def context(self, staff_id, session_id):
        sid = _id(session_id)
        data = self._assigned(staff_id, sid)
        uid = _text(data.get("foreignId"))
        tags = data.get("userTags")
        names = []
        if isinstance(tags, list):
            names = [_text(t.get("name")) for t in tags if isinstance(t, dict)]
        records, warnings = [], []
        if uid:
            try:
                result = self.client.post(RECORDS, {"uid": uid})
                records = _history(result.get("result"), uid, data)
            except StaffError as exc:
                warnings.append("暂时无法获取历史服务记录。" + exc.message)
        else:
            warnings.append("当前会话缺少企业访客标识 foreignId，无法按用户查询历史。")
        return {
            "session": {
                "id": sid, "userId": _id(data.get("userId")), "staffId": _id(data["staffId"]),
                "startTime": _integer(data.get("startTime")), "fromType": _text(data.get("fromType")),
                "fromTitle": _text(data.get("fromTitle")), "category": _text(data.get("category")),
                "initiator": {1: "visitor", 2: "staff"}.get(_integer(data.get("beginer"))),
            },
            "customer": {"name": _text(data.get("userName")), "uid": uid,
                         "vipLevel": _integer(data.get("vipLevel")),
                         "tags": list(dict.fromkeys(name for name in names if name))[:10]},
            "records": records, "warnings": warnings,
        }

    def messages(self, staff_id, session_id, record_id):
        sid, rid = _id(session_id), _id(record_id)
        current = self._assigned(staff_id, sid)
        if rid != sid:
            uid = _text(current.get("foreignId"))
            if not uid:
                raise _denied()
            old = self._detail(rid)
            # 即使知道另一个会话的 ID，同一访客由其他员工接待中的对话也不可读。
            if (old.get("foreignId") != uid or _integer(old.get("sType")) != 0
                    or not _closed_before(old.get("endTime"), current)
                    or ("interaction" in old and _integer(old["interaction"]) not in (0, 1))):
                raise _denied()
        rows = self.client.post(MESSAGES, {"sessionId": int(rid)}).get("data")
        if not isinstance(rows, list):
            raise _bad_response()
        messages = {}
        for row in rows:
            if not isinstance(row, dict) or _id(row.get("sessionId")) != rid:
                raise _bad_response()
            mid, status = _id(row.get("id")), _integer(row.get("status"))
            if not mid:
                raise _bad_response()
            if mid in messages and messages[mid]["status"] == 2:
                continue
            messages[mid] = {
                "id": mid, "time": _integer(row.get("time")), "from": _integer(row.get("from")),
                "mType": _integer(row.get("mType")), "status": status,
                "msg": _text(row.get("msg")) if status == 1 else None,
            }
        return {"sessionId": rid,
                "messages": sorted(messages.values(), key=lambda item: item["time"] or 0)}

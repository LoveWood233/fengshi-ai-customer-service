"""海外七鱼只读联调。只返回状态和最小脱敏摘要，不回传响应正文或签名 URL。"""

import json
import os
import re
from contextlib import closing
from http.client import HTTPSConnection
from pathlib import Path
from urllib.parse import urlencode

from qiyu_auth import qiyu_auth_params


HOST = "servehub.aiconn.com"
_ROUTES = {
    "crm": ("/openapi/crm/queryCrmInfo", "foreignId"),
    "records": ("/openapi/user/service/record", "uid"),
}
_MAX_BODY = 2 * 1024 * 1024


def _number(value):
    if type(value) is int and 0 <= value <= 999999:
        return value
    if isinstance(value, str) and re.fullmatch("[0-9]{1,6}", value):
        return int(value)
    return None


def _empty(kind):
    result = {"http": None, "code": None, "state": "error"}
    result["profile" if kind == "crm" else "count"] = None
    return result


def _parse_crm(result, data, uid):
    if result["code"] == 147013:
        result["state"] = "missing"
        return
    customer = data.get("data")
    if (result["code"] != 200 or not isinstance(customer, dict)
            or customer.get("foreign_id") != uid or _number(customer.get("status")) not in (0, 1)):
        return
    tags = customer.get("tags") or []
    if not isinstance(tags, list):
        return
    name = customer.get("name")
    name = name.strip() if isinstance(name, str) else ""
    masked = name[0] + "**" if len(name) > 1 and name[0].isalpha() else "***"
    result.update(state="found", profile={"name": masked, "uidMatched": True, "tagCount": len(tags)})


def _parse_records(result, data, uid):
    if result["code"] == 14500:
        message = data.get("message")
        if isinstance(message, str) and message.strip() in ("Cant find User:" + uid, "Cant find User: " + uid):
            result["state"] = "missing"
        return
    # 文档中的成功响应只有 result 与 total，部分版本也返回 code。
    if "code" in data and result["code"] != 200:
        return
    rows = data.get("result")
    if not isinstance(rows, list) or any(not isinstance(r, dict) or r.get("uid") != uid for r in rows):
        return
    if "total" in data and _number(data["total"]) != len(rows):
        return
    if "code" not in data and "total" not in data:
        return
    result.update(state="found", count=len(rows))


class OverseasProbe:
    """仅在受信任的后端调用。uid 必须来自测试夹具或已核验归属的会话。"""

    def __init__(self, app_key, app_secret):
        if not all(isinstance(s, str) and s.strip() for s in (app_key, app_secret)):
            raise ValueError("缺少七鱼 AppKey 或 AppSecret")
        self._key, self._secret = app_key.strip(), app_secret.strip()

    @classmethod
    def from_local(cls):
        key, secret = os.getenv("QIYU_APP_KEY"), os.getenv("QIYU_APP_SECRET")
        if key is not None or secret is not None:
            return cls(key, secret)  # 禁止拼接不同来源的凭据
        try:
            text = Path(__file__).with_name("qiyu企业配置信息.txt").read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError):
            raise ValueError("无法读取七鱼企业配置") from None
        values = {}
        for line in text.splitlines():
            match = re.fullmatch(r"\s*(appkey|appsecret)\s*[:：=]\s*(\S+)\s*", line, re.I)
            if match:
                field = match[1].lower()
                if field in values:
                    raise ValueError("七鱼企业配置中有重复字段")
                values[field] = match[2]
        return cls(values.get("appkey"), values.get("appsecret"))

    def _fetch(self, kind, uid):
        path, field = _ROUTES[kind]
        result = _empty(kind)
        try:
            body = json.dumps({field: uid}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            params = qiyu_auth_params(body, app_key=self._key, app_secret=self._secret)
            with closing(HTTPSConnection(HOST, timeout=8)) as conn:
                conn.request("POST", path + "?" + urlencode(params), body=body,
                             headers={"Content-Type": "application/json; charset=utf-8"})
                response = conn.getresponse()
                result["http"] = response.status
                if response.status != 200:
                    return result
                raw = response.read(_MAX_BODY + 1)
            if len(raw) > _MAX_BODY:
                return result
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                return result
            result["code"] = _number(data.get("code"))
            parser = _parse_crm if kind == "crm" else _parse_records
            parser(result, data, uid)
        except Exception:
            # 连接、响应解析等底层异常可能含原始客户数据或企业签名。
            result.update(state="error")
        return result

    def lookup(self, uid: str):
        if (not isinstance(uid, str) or not 1 <= len(uid) <= 512 or uid.strip() != uid
                or not uid.isprintable()):
            return {kind: _empty(kind) for kind in _ROUTES}
        crm = self._fetch("crm", uid)
        records = self._fetch("records", uid)
        # 云端访客可以已有账号，但尚未建立客户中心名片。此时允许显示空的记录数。
        empty_visitor = crm["state"] == "missing" and records["count"] == 0
        if crm["state"] != "found" and records["state"] == "found" and not empty_visitor:
            records.update(state="error", count=None)
        return {"crm": crm, "records": records}

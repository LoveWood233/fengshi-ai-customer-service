"""在终端调试网易七鱼「获取会话记录」接口。"""

import json
import sys
from datetime import datetime, timedelta, timezone
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlencode

from qiyu_auth import qiyu_auth_params, read_credentials


def read_export_time(label: str, *, end_of_day: bool = False) -> int:
    beijing = timezone(timedelta(hours=8))
    while True:
        value = input(f"{label}（北京时间）：").strip()
        for pattern in ("%Y-%m-%d", "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"):
            try:
                moment = datetime.strptime(value, pattern).replace(tzinfo=beijing)
            except ValueError:
                continue
            if pattern == "%Y-%m-%d" and end_of_day:
                # 日期形式的结束时间包含当天的最后一毫秒。
                moment = moment.replace(hour=23, minute=59, second=59)
                return int(moment.timestamp()) * 1000 + 999
            return int(moment.timestamp()) * 1000
        print("请输入有效日期，例如 2026-12-04，也可以输入 2026-12-04 09:30 或带秒的时间。")


def read_operation() -> tuple[str, dict]:
    print("1. 获取单条会话   2. 获取会话消息   3. 创建批量导出任务   4. 查询导出进度")
    choice = input("选择操作 [1]：").strip() or "1"
    base = "/openapi/export/session"
    if choice in ("1", "2"):
        payload = {"sessionId": int(input("会话 ID（sessionId）："))}
        if choice == "1":
            return base + "/one", payload
        types = input("消息类型（mTypes，多个用英文逗号分隔，回车查询全部）：").strip()
        if types:
            payload["mTypes"] = ",".join(part.strip() for part in types.split(","))
        return base + "/one/message", payload
    if choice == "3":
        print("请输入日期，如 2026-12-04。只填日期会包含起止两天的全天，也可精确到时分或秒。")
        start = read_export_time("开始日期")
        end = read_export_time("结束日期", end_of_day=True)
        if not 0 < end - start <= 5 * 24 * 60 * 60 * 1000:
            raise ValueError("结束时间须晚于开始时间，且范围最多 5 天")
        record_type = int(input("记录类型（0 会话，2 留言）[0]：").strip() or "0")
        if record_type not in (0, 2):
            raise ValueError("记录类型应为 0 或 2")
        return base, {"start": start, "end": end, "type": record_type}
    if choice == "4":
        key = input("导出任务 key（创建任务时返回的 message）：").strip()
        if not key:
            raise ValueError("请填写导出任务 key")
        return base + "/check", {"key": key}
    raise ValueError("操作编号应为 1 到 4")


def main() -> int:
    path, payload = read_operation()
    app_key, app_secret = read_credentials()
    mode = input("回车预览，或输入 send 发送本次请求：").strip().lower()
    if mode not in ("", "send"):
        raise ValueError("请直接回车预览，或输入 send")

    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    params = qiyu_auth_params(body, app_key=app_key, app_secret=app_secret)
    target = path + "?" + urlencode(params)
    headers = {"Content-Type": "application/json; charset=utf-8"}
    print("POST https://qiyukf.com" + target)
    print("Content-Type:", headers["Content-Type"])
    print("Params：",params)
    print("Body:", body.decode("utf-8"))
    if not mode:
        return 0

    conn = HTTPSConnection("qiyukf.com", timeout=30)
    try:
        conn.request("POST", target, body=body, headers=headers)
        response = conn.getresponse()
        print("HTTP", response.status, response.reason)
        text = response.read().decode("utf-8", errors="replace")
        try:
            result = json.loads(text)
        except json.JSONDecodeError:
            print(text)
        else:
            print(json.dumps(result, indent=2, ensure_ascii=False))
            if isinstance(result, dict) and result.get("code", 200) != 200:
                return 1
        return 0 if 200 <= response.status < 300 else 1
    finally:
        conn.close()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, HTTPException, OSError, EOFError) as exc:
        sys.exit(f"调试失败：{exc}")
    except KeyboardInterrupt:
        sys.exit("已取消")

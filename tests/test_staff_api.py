"""员工端 OpenAPI 单元测试，仅使用模拟 HTTPS 响应和虚构会话。"""

import hashlib
import json
import unittest
from unittest.mock import Mock, call, patch
from urllib.parse import parse_qs, urlsplit

from qiyu_staff_api import (
    DETAIL, LOGIN, MESSAGES, RECORDS, RECORD_LIMIT, QiyuClient, StaffError, StaffService,
)


HOST = "servehub.aiconn.com"
SID = 9007199254741003
UID = "vip-顾客-3"
CURRENT = {"id": SID, "staffId": 42, "userId": 70, "foreignId": UID, "beginer": 2, "startTime": 100,
           "userName": "测试访客", "userPhone": "private", "userTags": [{"name": "回访"}]}
OLDER = {"id": 10, "staffId": 41, "userId": 70, "foreignId": UID, "sType": 0, "endTime": 90}


class ClientTests(unittest.TestCase):
    def setUp(self):
        mocked = patch("qiyu_staff_api.HTTPSConnection")
        self.connect = mocked.start()
        self.addCleanup(mocked.stop)
        self.connection = self.connect.return_value
        self.response = self.connection.getresponse.return_value
        self.response.status = 200
        self.client = QiyuClient("https://" + HOST, "example", "secret-for-test")

    @patch("qiyu_auth.time.time", return_value=1760000000)
    def test_checksum_uses_the_sent_bytes(self, _):
        self.response.read.return_value = b'{"code":200,"result":[]}'
        result = self.client.post(RECORDS, {"uid": UID})
        self.assertEqual(result, {"code": 200, "result": []})
        self.connect.assert_called_once_with(HOST, timeout=8)
        args, kwargs = self.connection.request.call_args
        self.assertEqual(args[0], "POST")
        target, body = urlsplit(args[1]), kwargs["body"]
        self.assertEqual(target.path, RECORDS)
        self.assertEqual(json.loads(body), {"uid": UID})
        digest = hashlib.md5(body).hexdigest()
        signature = hashlib.sha1(f"secret-for-test{digest}1760000000".encode()).hexdigest()
        self.assertEqual(parse_qs(target.query),
                         {"checksum": [signature], "time": ["1760000000"], "appKey": ["example"]})
        self.connection.close.assert_called_once()

    def test_records_documented_response_without_status_code(self):
        self.response.read.return_value = b'{"result":[{"sessionType":1,"id":12}],"total":1}'
        self.assertEqual(self.client.post(RECORDS, {"uid": UID})["result"][0]["id"], 12)
        with self.assertRaises(StaffError):
            self.client.post(DETAIL, {"sessionId": SID})
        for raw in (b'{"result":[],"total":-1}', b'{"code":14001,"result":[],"total":1}',
                    b'{"code":null,"result":[],"total":1}', b'{"result":"bad","total":1}'):
            self.response.read.return_value = raw
            with self.subTest(raw=raw), self.assertRaises(StaffError):
                self.client.post(RECORDS, {"uid": UID})

    def test_host_path_and_transport_constraints(self):
        for host in ("", None, "http://qiyukf.com", "//" + HOST, HOST + ":443", HOST + "/",
                     HOST + ".invalid", "qiyukf.com@evil.example", HOST + "?arg", "aiconn.com"):
            with self.subTest(host=host), self.assertRaises(StaffError):
                QiyuClient(host, "demo", "demo")
        with self.assertRaises(StaffError):
            self.client.post("/openapi/message/send", {})
        self.connect.assert_not_called()
        self.response.status = 302
        with self.assertRaises(StaffError):
            self.client.post(LOGIN, {})
        self.connect.assert_called_once()
        self.response.read.assert_not_called()

    def test_safe_upstream_errors(self):
        for raw in (b"<html>private</html>", b"[]", b'{"code":true}', b"{}",
                    b'{"code":14008,"message":"private"}', b'{"code":"private"}'):
            self.response.read.return_value = raw
            with self.subTest(raw=raw), self.assertRaises(StaffError) as err:
                self.client.post(DETAIL, {})
            self.assertEqual(err.exception.status, 502)
            self.assertNotIn("private", str(err.exception))
            self.assertNotIn("private", err.exception.code)
        self.connection.request.side_effect = TimeoutError("private")
        with self.assertRaises(StaffError) as err:
            self.client.post(DETAIL, {})
        self.assertEqual(err.exception.status, 504)
        self.assertNotIn("private", str(err.exception))

    def test_login_returns_only_validated_toolbar_url(self):
        url = f"https://demo.{HOST}/toolbar/script/get?token=opaque"
        service = StaffService(self.client)
        self.response.read.return_value = json.dumps(
            {"code": 200, "result": {"sdk_url": url, "token": "extra"}}).encode()
        self.assertEqual(service.login("agent"), {"sdkUrl": url})
        self.assertEqual(json.loads(self.connection.request.call_args.kwargs["body"]),
                         {"staffName": "agent"})
        for bad_url in ("http://demo." + HOST, "https://qiyukf.com/toolbar",
                        f"https://{HOST}@bad.example/toolbar", f"https://{HOST}:8080/toolbar",
                        f"https://demo.{HOST}.invalid/toolbar", f"https://{HOST}\n/login",
                        f"https://{HOST}\\@evil.test/login", "javascript:login()", "", None):
            self.response.read.return_value = json.dumps(
                {"code": 200, "result": {"sdk_url": bad_url}}).encode()
            with self.subTest(url=bad_url), self.assertRaises(StaffError):
                service.login("agent")


class StaffServiceTests(unittest.TestCase):
    def setUp(self):
        self.client = Mock()
        self.service = StaffService(self.client)

    def test_context_uses_only_trusted_foreign_id_and_safe_fields(self):
        self.client.post.side_effect = [
            {"data": CURRENT},
            {"result": [
                {"id": SID, "sessionType": 0, "uid": UID, "closeTime": 50},
                {"id": 10, "sessionType": 0, "startTime": 1, "closeTime": 90, "mobile": "private"},
                {"id": 11, "sessionType": 0, "uid": "another", "startTime": 20, "closeTime": 80},
                {"id": 13, "sessionType": 0, "startTime": 20, "closeTime": 0},
                {"id": 14, "sessionType": 0, "startTime": 20, "closeTime": 103},
                {"id": 15, "sessionType": 1, "startTime": 110},
                {"id": 16, "sessionType": 6, "worksheetCreateTime": 110},
                {"id": 12, "sessionType": 1, "startTime": 2, "recordSrc": "private"},
                {"id": SID, "sessionType": 6, "worksheetCreateTime": 3, "workSheetTitle": "补寄"},
            ]},
        ]
        context = self.service.context("42", str(SID))
        self.assertEqual(self.client.post.call_args_list, [
            call(DETAIL, {"sessionId": SID}), call(RECORDS, {"uid": UID}),
        ])
        self.assertEqual(context["session"]["id"], str(SID))
        self.assertEqual(context["session"]["staffId"], "42")
        self.assertEqual(context["session"]["userId"], "70")
        self.assertEqual(context["session"]["initiator"], "staff")
        self.assertEqual(context["customer"]["tags"], ["回访"])
        self.assertEqual(context["customer"]["uid"], UID)
        self.assertEqual([r["id"] for r in context["records"]], [str(SID), "12", "10"])
        self.assertEqual(context["records"][0]["startTime"], 3)
        self.assertNotIn("private", str(context))
        self.assertFalse(context["warnings"])

    def test_visitor_start_history_limit_and_deduplication(self):
        records = [{"id": i, "startTime": i, "sessionType": 0, "closeTime": 80}
                   for i in range(1, RECORD_LIMIT + 5)]
        self.client.post.side_effect = [{"data": dict(CURRENT, beginer=1)}, {"result": records * 2}]
        context = self.service.context(42, SID)
        self.assertEqual(context["session"]["initiator"], "visitor")
        self.assertEqual(len(context["records"]), RECORD_LIMIT)
        self.assertEqual(context["records"][-1]["id"], "5")

    def test_missing_foreign_id_does_not_use_internal_user_id(self):
        self.client.post.return_value = {"data": dict(CURRENT, foreignId="", beginer=0)}
        context = self.service.context(42, SID)
        self.assertFalse(context["records"])
        self.assertTrue(context["warnings"])
        self.assertIsNone(context["session"]["initiator"])
        self.assertIsNone(context["customer"]["uid"])
        self.client.post.assert_called_once_with(DETAIL, {"sessionId": SID})

    def test_history_failure_preserves_context(self):
        self.client.post.side_effect = [{"data": CURRENT}, StaffError(502, "qiyu_14008", "无权限")]
        context = self.service.context(42, SID)
        self.assertEqual(context["customer"]["name"], CURRENT["userName"])
        self.assertEqual(context["records"], [])
        self.assertTrue(context["warnings"])

    def test_invalid_or_unauthorized_request_cannot_query_history(self):
        for bad in (True, -1, 3.5, "1e4", " 5", "１２", "0", None, 2**63):
            with self.subTest(value=bad), self.assertRaises(StaffError):
                self.service.context(42, bad)
        self.client.post.assert_not_called()
        for detail in (dict(CURRENT, staffId=43), dict(CURRENT, staffId=None),
                       dict(CURRENT, id=SID+1), {}):
            self.client.post.reset_mock()
            self.client.post.return_value = {"data": detail}
            with self.subTest(detail=detail), self.assertRaises(StaffError):
                self.service.context("42", SID)
            self.client.post.assert_called_once_with(DETAIL, {"sessionId": SID})

    def test_history_message_scope_and_withdrawal(self):
        self.client.post.side_effect = [
            {"data": CURRENT}, {"data": OLDER},
            {"data": [
                {"id": 3, "sessionId": 10, "time": 3, "status": 2, "msg": "private"},
                {"id": 1, "sessionId": 10, "time": 1, "status": 1, "msg": "欢迎", "from": 0},
                {"id": 2, "sessionId": 10, "time": 2, "status": 1, "msg": "你好", "from": 1},
                {"id": 3, "sessionId": 10, "time": 3, "status": 1, "msg": "private"},
            ]},
        ]
        result = self.service.messages("42", SID, "10")
        self.assertEqual(result["sessionId"], "10")
        self.assertEqual([m["id"] for m in result["messages"]], ["1", "2", "3"])
        self.assertEqual([m["msg"] for m in result["messages"]], ["欢迎", "你好", None])
        self.assertEqual(self.client.post.call_args_list, [
            call(DETAIL, {"sessionId": SID}), call(DETAIL, {"sessionId": 10}),
            call(MESSAGES, {"sessionId": 10}),
        ])

    def test_no_history_access_for_wrong_user_type_or_missing_identity(self):
        for old in (dict(OLDER, id=11), dict(OLDER, foreignId="another"),
                    dict(OLDER, sType=1), dict(OLDER, interaction=2), dict(OLDER, foreignId=None)):
            self.client.post.reset_mock()
            self.client.post.side_effect = [{"data": CURRENT}, {"data": old}]
            with self.subTest(old=old), self.assertRaises(StaffError):
                self.service.messages("42", SID, "10")
            self.assertEqual(self.client.post.call_count, 2)
        self.client.post.side_effect = [{"data": dict(CURRENT, foreignId=None)}]
        with self.assertRaises(StaffError):
            self.service.messages("42", SID, "10")

    def test_current_messages_recheck_assignment_without_foreign_id(self):
        self.client.post.side_effect = [
            {"data": dict(CURRENT, foreignId=None)}, {"data": []}, {"data": dict(CURRENT, staffId=4)},
        ]
        self.assertEqual(self.service.messages("42", SID, str(SID))["messages"], [])
        with self.assertRaises(StaffError) as err:
            self.service.messages("42", SID, str(SID))
        self.assertEqual(err.exception.status, 403)
        self.assertEqual(self.client.post.call_count, 3)

    def test_other_staff_ongoing_or_later_session_cannot_be_read_as_history(self):
        for end_time in (0, None, -1, "101", True, 10**15):
            self.client.post.reset_mock()
            self.client.post.side_effect = [{"data": CURRENT}, {"data": dict(OLDER, endTime=end_time)}]
            with self.subTest(end_time=end_time), self.assertRaises(StaffError) as err:
                self.service.messages(42, SID, 10)
            self.assertEqual(err.exception.status, 403)
            self.assertEqual(self.client.post.call_count, 2)

    def test_wrong_session_in_message_response_fails_closed(self):
        self.client.post.side_effect = [
            {"data": CURRENT}, {"data": [{"sessionId": 999, "id": 123, "msg": "private"}]},
        ]
        with self.assertRaises(StaffError) as err:
            self.service.messages("42", SID, SID)
        self.assertNotIn("private", str(err.exception))


if __name__ == "__main__":
    unittest.main()

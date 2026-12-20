"""联调台回归测试，全部使用虚构数据，禁止连接外部系统。"""
import io
import json
import unittest
import uuid
from unittest.mock import Mock, patch

from qiyu_flow import Lab, application
from qiyu_staff_api import StaffError

UID = "fs-test-20261218-aaaaaaaaaaaa"


def message(p=1, sid=None, text="Where is my order?"):
    return {"profile": p, "sessionId": sid, "eventId": str(uuid.uuid4()), "text": text}


class FlowTests(unittest.TestCase):
    def setUp(self):
        self.probe = Mock()
        self.probe.lookup.return_value = {"crm":{"state":"found"}, "records":{"state":"found","count":0}}
        self.lab = Lab(self.probe, UID)
        self.app = application(self.lab, 8769)

    def request(self, path, payload, status=200, **changes):
        host = "127.0.0.1:8769"
        body = json.dumps(payload).encode()
        env = {"PATH_INFO": path, "REQUEST_METHOD": "POST", "CONTENT_TYPE":"application/json",
               "HTTP_HOST":host, "HTTP_ORIGIN":"http://"+host, "HTTP_X_FLOW":"1",
               "HTTP_X_QIYU_STAFF":"1","wsgi.input": io.BytesIO(body), "CONTENT_LENGTH": str(len(body))}
        env.update(changes)
        start = Mock()
        result = b"".join(self.app(env, start))
        self.assertEqual(int(start.call_args.args[0].split()[0]), status)
        return json.loads(result)

    @patch("qiyu_flow.translate_en", return_value="我的订单在哪里？")
    def test_first_and_followup(self, model):
        first = message()
        event = self.request("/lab/receive", first)
        self.assertEqual(self.request("/lab/receive", first), event)
        sid = event["sessionId"]
        self.assertTrue(event["created"])
        self.assertGreater(int(sid), 2**53)
        next_ = self.request("/lab/receive", message(1, sid, "你好"))
        self.assertFalse(next_["created"])
        self.assertEqual(next_["sessionId"], sid)
        self.assertNotEqual(next_["messageId"], event["messageId"])
        ctx = self.request("/api/qiyu/staff/context", {"sessionId":sid})
        self.assertEqual(ctx["customer"]["uid"], UID)
        self.assertEqual(ctx["orders"][0]["id"], "DEMO-1001")
        self.assertTrue(ctx["cloudEnabled"])
        rows = self.request("/api/qiyu/staff/messages", {"sessionId":sid,"recordId":sid})["messages"]
        self.assertEqual([r["msg"] for r in rows], [first["text"], "你好"])
        for row, code in zip(rows, ("en", "zh")):
            data = self.request("/lab/translate", {"sessionId":sid,"messageId":row["id"],"text":row["msg"]})
            self.assertTrue(data["matched"])
            self.assertEqual(data["language"], code)
        model.assert_called_once_with(first["text"])
        self.assertFalse(self.request("/lab/overseas", {"sessionId":sid})["cached"])
        self.assertTrue(self.request("/lab/overseas", {"sessionId":sid})["cached"])
        self.probe.lookup.assert_called_once_with(UID)

    def test_wrong_visitor_and_foreign_text(self):
        event = self.lab.client.receive(message())
        sid = event["sessionId"]
        self.request("/lab/receive", message(2, sid), 400)
        self.request("/lab/translate", {"sessionId":sid,"messageId":event["messageId"],"text":"其他文本"},400)
        other = self.request("/lab/receive",message(2, None,"昨日届いたバッグを返品したいのですが、可能ですか？"))
        uid2 = {"sessionId":other["sessionId"]}
        self.request("/lab/translate",dict(uid2, messageId=event["messageId"],text=event["text"]),400)
        self.request("/lab/overseas", uid2,403)
        self.request("/lab/overseas", {"sessionId":sid,"uid":"not-owned"},400)
        ctx = self.request("/api/qiyu/staff/context",uid2)
        self.assertFalse(ctx["cloudEnabled"])
        self.assertEqual(ctx["orders"][0]["id"], "DEMO-2001")
        data = self.request("/lab/translate",dict(uid2,messageId=other["messageId"],text=other["text"]))
        self.assertEqual(data["language"],"ja")
        self.assertEqual(data["engine"],"本地示例译文")
        self.probe.lookup.assert_not_called()

    def test_same_origin_and_replay_guards(self):
        msg = message()
        for opts in ({"HTTP_HOST":"external.invalid"},{"HTTP_ORIGIN":"https://outside.invalid"},
                     {"HTTP_X_FLOW":"0"},{"QUERY_STRING":"debug=1"}):
            self.request("/lab/receive",msg,403,**opts)
        self.assertFalse(self.lab.client.sessions)
        self.request("/lab/receive",msg)
        self.request("/lab/receive",dict(msg,text="edited"),400)
        self.request("/lab/receive",dict(msg,profile=True),400)
        self.request("/lab/receive",message(text=""),400)
        self.request("/lab/receive",message(text="x"*601),400)
        self.request("/api/qiyu/staff/login",{},400)
        self.assertEqual(len(self.lab.client.sessions),1)

    def test_local_only_and_unknown_uid(self):
        with self.assertRaises(ValueError):
            Lab(self.probe,"2")
        lab = Lab()
        event = lab.client.receive(message(3))
        sid = event["sessionId"]
        self.assertFalse(lab.context("901",sid)["cloudEnabled"])
        with self.assertRaises(StaffError):
            lab.lookup({"sessionId":sid})
        with self.assertRaises(StaffError):
            lab.context("902",sid)

    def test_new_session_is_independent(self):
        a = self.lab.client.receive(message())
        b = self.lab.client.receive(message())
        self.assertNotEqual(a["sessionId"],b["sessionId"])
        with self.assertRaises(StaffError):
            self.lab.messages("901",a["sessionId"],b["sessionId"])


if __name__ == "__main__":
    unittest.main()

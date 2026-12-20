import unittest
from datetime import date

from qiyu_orders import DemoOrders, OrderProvider


class OrderTests(unittest.TestCase):
    def setUp(self):
        self.provider: OrderProvider = DemoOrders()

    def test_customer_scope_and_fields(self):
        seen = set()
        for n, (product, status) in enumerate(
                [("台灯", "待发货"), ("背包", "退货"), ("书架", "缺失")], 1):
            rows = self.provider.list_orders(f"fs-demo-{n}")
            self.assertIn(len(rows), (1, 2))
            self.assertIn(product, rows[0]["product"])
            self.assertIn(status, rows[0]["status"])
            for row in rows:
                self.assertEqual(set(row), {"id", "product", "status", "amount", "orderedAt"})
                self.assertTrue(all(isinstance(s, str) and s for s in row.values()))
                self.assertTrue(row["id"].startswith("DEMO-"))
                self.assertNotIn(row["id"], seen)
                seen.add(row["id"])
                self.assertRegex(row["amount"], "[$¥₫]")
                self.assertEqual(date.fromisoformat(row["orderedAt"]).isoformat(), row["orderedAt"])

    def test_unknown_or_missing_identity(self):
        for uid in ("", None, [], "1", "fs-demo-4", "fs-demo-1 ", "FS-DEMO-1"):
            self.assertEqual(self.provider.list_orders(uid), [])

    def test_each_request_gets_its_own_copy(self):
        rows = self.provider.list_orders("fs-demo-1")
        rows[0]["status"] = "已取消"
        self.assertEqual(self.provider.list_orders("fs-demo-1")[0]["status"], "待发货")

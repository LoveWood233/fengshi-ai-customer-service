"""订单查询接口。调用方先核验接待员工，再用七鱼返回的 foreignId 查询。"""

from typing import Protocol


class OrderProvider(Protocol):
    def list_orders(self, uid: str) -> list[dict]:
        """按企业客户标识返回订单摘要。"""
        ...


_DEMO = {
    "fs-demo-1": (
        {"id": "DEMO-1001", "product": "可调光台灯", "status": "待发货",
         "amount": "$39.90", "orderedAt": "2026-12-15"},
        {"id": "DEMO-1000", "product": "桌面收纳盒", "status": "已签收",
         "amount": "$12.50", "orderedAt": "2026-11-10"},
    ),
    "fs-demo-2": (
        {"id": "DEMO-2001", "product": "轻便双肩背包", "status": "已签收 · 退货咨询中",
         "amount": "¥4,980 JPY", "orderedAt": "2026-12-12"},
    ),
    "fs-demo-3": (
        {"id": "DEMO-3001", "product": "三层书架", "status": "已签收 · 配件缺失待核实",
         "amount": "699,000 ₫", "orderedAt": "2026-12-11"},
    ),
}


# 在服务组装处注入 provider: OrderProvider = DemoOrders()，未来替换为平台客户端。
class DemoOrders:
    def list_orders(self, uid: str) -> list[dict]:
        if not isinstance(uid, str) or not uid:
            return []
        return [dict(order) for order in _DEMO.get(uid, ())]

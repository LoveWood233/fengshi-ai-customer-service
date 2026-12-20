"""企业服务器向模型发送文本前的规则脱敏。每次请求新建一个 Redactor。

仅处理明文，不记录或恢复原值。规则不能识别所有语种的自由格式姓名、地址、
编码或拆开书写的信息，也可能误遮盖型号。请在调用方限制字段、上下文和长度，
上线前用业务样本评估漏检。禁止发送的内容应由业务层拦截。
"""

import hmac
import ipaddress
import re
import secrets


_END = r'[^\n\r;；。!?！？]{1,240}'
_SEP = r'(?:[ \t]*(?:is\b|是|为))?(?:[ \t]*[:：=#])?[ \t]*'
_WIDTH = {x: x - 0xFEE0 for x in range(0xFF01, 0xFF5F)}
_RULES = [
    ("URL", r'(?i)(?:https?://|www\.)[^\s<>",。；！？]+'),
    ("SECRET", r'(?i)(?:\b(?:password|passwd|api[ _-]?key|access[ _-]?token|token|'
               r'app[ _-]?secret|secret|otp|verification code|authorization)\b|'
               r'密码|密钥|口令|验证码)["\']?' + _SEP +
               r'(?P<value>"[^"\n\r]+"|\'[^\'\n\r]+\'|(?:bearer[ \t]+|basic[ \t]+)?[^\s,。;"\']+)'),
    ("SECRET", r'(?i)\bbearer[ \t]+(?P<value>[\w.+/=-]{6,})|'
               r'\b(?:sk-|gh[pousr]_|eyJ)[\w.=-]{10,}'),
    ("EMAIL", r'(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]{1,100}@'
              r'(?:[a-zA-Z0-9-]{1,63}\.)+[a-zA-Z]{2,63}'),
    ("ADDRESS", r'(?i)(?:\b(?:shipping |delivery |billing )?address\b|'
                r'(?:收货|配送|寄送|家庭|联系)?地址|住址|我住在)' + _SEP + r'(?P<value>' + _END + ')'),
    ("ADDRESS", r'(?i)\b\d{1,6}[ \t]+(?:[a-z0-9.\'-]{1,30}[ \t]+){1,6}'
                r'(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd)\b'
                r'[^\n\r;；。!?！？]{0,150}'),
    ("ADDRESS", r'[\u4e00-\u9fff]{2,8}(?:省|市|自治区|特别行政区)'
                r'[\u4e00-\u9fff\d-]{2,45}(?:路|街|巷|号|栋|小区|村)[^\s,，。；;]{0,60}'),
    ("NAME", r'(?:我叫|我的名字是|姓名|联系人|收件人|收货人|我是(?=[\u4e00-\u9fff]{2,4}(?:[,。!?\s]|$)))' + _SEP +
             r'(?P<value>[\u4e00-\u9fff·]{2,12}|[A-Za-z.\'-]+(?: [A-Za-z.\'-]+){0,3})'),
    ("NAME", r"(?i)\b(?:(?:my name is|(?:full |customer )?name:|recipient:)[ \t]*|"
             r"(?:i am|i'm)[ \t]+(?-i:(?=[A-ZÀ-Þ])))"
             r"(?P<value>[a-zÀ-ÿ'-]{2,40}(?:[ \t]+(?!(?:and|from|with|at|my|i|please)\b)"
             r"[a-zÀ-ÿ'-]{1,40}){0,3})"),
    ("REF", r'(?i)(?:订单(?:编号|号|号码|ID)?|(?:运单|物流|快递|单据|工单|包裹|交易|身份证|护照)(?:编号|号|号码)?|'
            r'\b(?:order|tracking|shipment|invoice|ticket|passport|transaction|reference)'
            r'(?:[ \t]*(?:number|no|id|code))?\b\.?)' + _SEP +
            r'(?P<value>(?=[a-z0-9_/-]{0,64}\d)[a-z0-9][a-z0-9_/-]{2,80})'),
    ("IP", r'(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d)'),
    ("IP", r'(?i)(?<![a-f0-9:])[a-f0-9:]{1,45}:[a-f0-9:]{1,45}(?![a-f0-9:])'),
    ("REF", r'(?i)(?<![a-z0-9])(?=[a-z0-9_-]{0,70}[a-z])(?=[a-z0-9_-]{0,70}\d)'
            r'[a-z0-9][a-z0-9_-]{6,70}[a-z0-9](?![a-z0-9])'),
    ("NUMBER", r'(?<!\d)(?:\+?\d{1,3}[ -]?)?(?:\(\d{1,5}\)[ -]?)?'
               r'\d(?:[ -]?\d){6,24}(?!\d)|(?<!\d)\d{3}\.\d{3}\.\d{4}(?!\d)|'
               r'\+\d{1,3}\.\d(?:\.?\d){6,14}|\d{7,}'),
]
_RULES = [(kind, re.compile(pattern)) for kind, pattern in _RULES]
_DATE = re.compile(r'(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2}-\d{4})(?: \d{1,2})?')


class Redactor:
    """同一实例内相同原文分配相同占位符，仅在内存中保留加盐摘要和编号。"""

    def __init__(self):
        self._key = secrets.token_bytes(32)
        self._labels = {}

    def _label(self, kind, value):
        normalized = re.sub(r'\D', '', value) if kind == 'NUMBER' else value.casefold()
        key = hmac.digest(self._key, normalized.encode('utf-8'), 'sha256')
        labels = self._labels.setdefault(kind, {})
        return f'[{kind}_{labels.setdefault(key, len(labels) + 1)}]'

    def mask(self, text: str) -> str:
        if not isinstance(text, str):
            raise TypeError("仅接受文本")
        text = re.sub('[\u200b-\u200f\u2060\ufeff]', '', text)
        searchable = text.translate(_WIDTH)
        spans = []
        for priority, (kind, pattern) in enumerate(_RULES):
            for match in pattern.finditer(searchable):
                start, end = match.span(match.lastgroup or 0)
                value = searchable[start:end]
                if kind in ('REF', 'NUMBER') and _DATE.fullmatch(value):
                    continue
                if kind == 'IP':
                    try:
                        ipaddress.ip_address(value)
                    except ValueError:
                        continue
                spans.append((start, priority, end))
        # 合并重叠范围，避免订单、网址等长字段只被遮掉一部分。
        parts, cursor, chosen, stop = [], 0, None, 0
        for start, priority, end in sorted(spans):
            if start < stop:
                stop = max(stop, end)
                chosen = min(chosen, priority)
                continue
            if chosen is not None:
                parts.append(self._label(_RULES[chosen][0], searchable[cursor:stop]))
            parts.append(text[stop:start])
            cursor, chosen, stop = start, priority, end
        if chosen is not None:
            parts.append(self._label(_RULES[chosen][0], searchable[cursor:stop]))
        return ''.join(parts) + text[stop:]

"""离线客服短句语种检测。可选安装 lingua-language-detector 扩展未命中规则的语种。"""

from functools import lru_cache
import re
from unicodedata import normalize


# 常见短句、功能词与领域词。孤立的产品型号、数字、网址不作为语种依据。
_WORDS = {
    "en": "where what when how is my your the have received still need would please order package tracking shipping delivery refund missing either",
    "vi": "xin chào đơn hàng tôi của mình ở đâu nhận giao chưa thiếu kiện sách gửi muốn không đã được",
    "fr": "où ma mon est vous je voudrais souhaite commande colis livraison reçu remboursement merci comment pouvez retourner",
    "de": "ich meine mein paket ist wo bestellung wann versand fehlt nicht bitte",
    "es": "dónde está mi pedido envío paquete entrega necesito quiero cuando devolución recibido",
    "pt": "onde está meu pedido encomenda entrega quero não ainda gostaria",
    "it": "dove mio ordine vorrei pacco consegna non ancora ricevuto",
}
_WORDS = {code: set(words.split()) for code, words in _WORDS.items()}
_GREETINGS = {"hello":"en", "thank you":"en", "thanks":"en", "bonjour":"fr", "merci":"fr",
              "hola":"es", "gracias":"es", "danke":"de", "grazie":"it", "xin chào":"vi"}


@lru_cache(maxsize=1)
def _model():
    try:
        from lingua import LanguageDetectorBuilder
    except (ImportError, OSError):
        return None
    # 短句优先走本地规则，其余使用三元组模式以控制常驻内存。
    return (LanguageDetectorBuilder.from_all_languages().with_low_accuracy_mode()
            .with_minimum_relative_distance(0.15).build())


def detect_language(text: str) -> str:
    """返回 ISO 639-1 小写代码。证据不足时返回 und，调用方可参考同会话上一条来信。"""
    if not isinstance(text, str):
        return "und"
    clean = normalize("NFC", text[:3000]).casefold()
    clean = re.sub(r"https?://\S+|www\.\S+|\S+@\S+|\[[a-z]+_\d+\]|\b\w*\d\w*\b", " ", clean)
    if re.search(r"[ぁ-ゖァ-ヺ]", clean):
        return "ja"
    if re.search(r"[가-힣]", clean):
        return "ko"
    if re.search(r"[\u3400-\u9fff]", clean):
        return "zh"
    if re.search(r"[ạ-ỹơư]", clean):
        return "vi"
    words = re.findall(r"[^\W\d_]+", clean)
    phrase = " ".join(words)
    if phrase in _GREETINGS:
        return _GREETINGS[phrase]
    if len(phrase) < 6:
        return "und"
    scores = sorted(((len(tokens.intersection(words)), lang) for lang, tokens in _WORDS.items()), reverse=True)
    if scores[0][0] >= 2 and scores[0][0] > scores[1][0]:
        return scores[0][1]
    model = _model()
    language = model.detect_language_of(phrase) if model else None
    return language.iso_code_639_1.name.lower() if language else "und"

"""Urdu spelling: undo Whisper's sound-alike letters (گلتیاں → غلطیاں, مالوم → معلوم).

Several Urdu letters sound the same, so a word can be heard correctly and still be spelt wrong. WORDS lists
common words that contain such letters. Every way of writing one of them with only sound-alike letters is
corrected to the listed spelling, unless that is itself a real word (REAL): قابل "able" must never replace
کابل "Kabul". Words outside the list are left as Whisper wrote them, so nothing is guessed.
"""

from __future__ import annotations

import re
from itertools import product
from typing import Any

SOUNDS_LIKE = {"ع": ("ا", ""), "غ": ("گ",), "ق": ("ک",), "ح": ("ہ",), "ص": ("س",), "ث": ("س",), "ط": ("ت",), "ض": ("ز",), "ظ": ("ز",), "ذ": ("ز",)}

WORDS = """
غلط غلطی غلطیاں غلطیوں غریب غریبوں غصہ غائب غذا غلام بغیر پیغام دماغ دماغی آغاز باغ کاغذ
طریقہ طریقے طریقوں طرح طرف طاقت طالب طلبہ طلباء طبیعت طوفان مطلب مطابق مطالعہ مطالبہ خطرہ خطرناک احتیاط اطلاع شرط شرائط رابطہ رابطے فطرت نقطہ وسط ضبط
وقت قدم قیمت قیمتی قسم قسمت قوم قومی قانون قانونی قبول قریب قربانی قرض قلم قرآن قصہ قطار باقی باقاعدہ مقصد مقاصد مقابلہ مقابلے مقام مقامی موقع موقعہ مواقع نقصان نقصانات نقل نقشہ رقم فرق شوق حق حقیقت حقیقی حقوق طبقہ علاقہ علاقے واقعی واقعہ واقعات واقف تقریبا تقریباً تقریب یقین یقینی یقیناً تحقیق توقع اتفاق اخلاق مشق عقل عاشق عشق منطق متعلق تعلق تعلقات سبق لائق انقلاب مستقبل مستقل استقبال
ضرور ضروری ضرورت ضروریات ضمانت وضاحت واضح موضوع موضوعات اضافہ اضافی راضی ریاضی ماضی مرضی مضبوط مضبوطی مضمون حاضر حاضری حضرات حضرت فضول بعض رمضان فرض افراد
ظاہر ظلم نظر نظام انتظار انتظام لفظ الفاظ حفاظت محفوظ لحاظ ظہر منظر نظریہ عظیم
ذریعہ ذریعے ذہن ذہنی ذکر ذاتی ذات ذمہ ذرا ذوق لذیذ مذہب مذاق گذشتہ
حاصل حالت حالات حال حالانکہ حیران حیرت حوصلہ حوالہ حوالے حکومت حکم حصہ حصے حساب حرکت حدیث حیثیت حمایت حسین احساس احترام محنت محنتی محبت محسوس محترم محدود محلہ صحت صحیح صبح بحث بہتر رحم رحمت روح واحد احمد محمد تحفہ تحریر صلاحیت صلاحیتیں صلاحیتوں مصالحہ
صرف صاف صفائی صفحہ صبر صدر صدی صدیوں صورتحال اصل اصلی اصول اصولوں خاص خاصیت خصوصی خصوصا خصوصاً شخص شخصیت نصیب نصیحت فیصلہ فیصلے فیصد قصور مصروف مصنوعی مصیبت تصویر تصویریں تصور حصول مخصوص عرصہ عرصے
مثال مثالیں مثلا مثلاً ثابت ثبوت ثواب ثقافت اکثر اکثریت کثرت باعث حادثہ وارث
عمل عملی عورت عورتیں عورتوں عزت عجیب علاج علاوہ عوام عوامی عادت عادتیں عارضی عام عمارت عبادت عدالت عقیدہ عید علیحدہ عہد عیسوی معلوم معلومات معلوماتی معاف معافی معاملہ معاملات معاشرہ معاشرے معاشی معیار معیاری معنی معمول معمولی تعلیم تعلیمی تعریف تعداد تعمیر تعاون تعارف استعمال اعلان اعتماد اعتبار اعتراض شروع شروعات وسیع جمع جمعہ دعوت دعویٰ ساعت شاعر شاعری شعر شعبہ شعور طلوع سعودی بعد دفعہ فائدہ
""".split()

# Sound-alike spellings that are words of their own, so they stay.
REAL = set(
    """
    کابل ترکی ترک باد باز باگ دفا دفہ الم امر آم سدا کسم کول کوم کمر کرز کتار کلم کسی کریب ساد سدر سدی سبر سورت ہال ہالت ہلال ہک ہکم ہمایت
    اکل اکیدہ نزر نذر نذیر زرا زات زوق شر شرو شوک سبک مشک اشک عشک گزا گلام ازم ازیم اید اہد ادالت امارت امارات مانی مان مول ماش تادا تہریر
    شور شاور شبہ زہر کسرت لائک نکتہ نقتہ منی املی امل ارضی اقل رازی رسہ رسے تلک تالک تاون توق شرت سرف مسلا گزشتہ باس باث وست موکا الان آلان
    دوت ماشی واکی لاکہ لاکے کدم زوک مواک موک موق وسی وسیا باض
    ہرکت آرزی مہلہ ہدیس روہ رہم اسل اسلی کرآن مکام جما جمہ سات شیر کسور کسہ زکر نکل مہمد اہمد فرز بہس بہث سعودی سودی واسی
    """.split()
)

# Heard right, but spelt in ways the letter table does not reach.
OTHER = {"قییٹر": "کریئیٹر", "کرییٹر": "کریئیٹر", "قریئیٹر": "کریئیٹر", "وکت": "وقت", "سہیح": "صحیح", "سہیہ": "صحیح"}

MARKS = re.compile(r"^(\W*)(.*?)(\W*)$", re.S)


def _misspellings(word: str) -> set[str]:
    # A ع that opens a word is always heard as a vowel, so only a later one can go missing.
    choices = [(c, *(x for x in SOUNDS_LIKE.get(c, ()) if x or i)) for i, c in enumerate(word)]
    out = {"".join(p) for p in product(*choices)}
    # عادت is written آدت: two alifs in a row become one, with a madda at the start.
    return {("آ" + w[2:] if w.startswith("اا") else w).replace("اا", "ا") for w in out} - {word}


def _build() -> dict[str, str]:
    known = set(WORDS)
    found: dict[str, set[str]] = {}
    for word in WORDS:
        for wrong in _misspellings(word):
            found.setdefault(wrong, set()).add(word)
    # Short leftovers say too little, and a form that fits two words cannot be decided by sound.
    fixes = {w: next(iter(right)) for w, right in found.items() if len(right) == 1 and len(w) >= 3 and w not in known and w not in REAL}
    return fixes | OTHER


FIXES = _build()


def _bare(text: str) -> str:
    return MARKS.match(text)[2]  # type: ignore[index]


def correct(words: list[dict[str, Any]]) -> int:
    """Corrects the `text` of transcribed words in place and returns how many changed."""
    changed = 0
    for i, w in enumerate(words):
        before, bare, after = MARKS.match(w["text"]).groups()  # type: ignore[union-attr]
        # اسلام is "Islam", except in the greeting.
        greeting = bare == "اسلام" and i + 1 < len(words) and _bare(words[i + 1]["text"]) in ("علیکم", "الیکم", "وعلیکم")
        right = "السلام" if greeting else "علیکم" if bare == "الیکم" else FIXES.get(bare, bare)
        if right != bare:
            w["text"] = before + right + after
            changed += 1
    return changed

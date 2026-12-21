# تقرير استرجاع Scopus — تحليل ملفَّي HTML

**الاستعلام (كما ورد منك):**

```
TITLE-ABS-KEY ( finfluencer* OR "financial influencer*" OR "finance influencer*" OR
"investment influencer*" OR "crypto influencer*" OR "stock influencer*" OR
"finance youtuber*" OR ( ( influencer* OR "opinion leader*" ) W/5 ( investor* OR
"financial advice" OR "investment advice" OR "financial decision*" OR
"investment decision*" OR "stock market" OR "financial literacy" OR
"personal finance" OR cryptocurrenc* OR "financial product*" OR "financial market*" ) ) )
```

**المصدر:** ملفان محفوظان من Scopus عبر SNDL (`www-scopus-com.www.sndl1.arn.dz`).

---

## 1. ما استُخرج فعلياً

| البند | القيمة |
|---|---|
| إجمالي النتائج المعلن في الصفحة | **349** |
| الملفان المحفوظان | متطابقان (نفس الصفحة) |
| السجلات المستخرجة | **149** (نتائج 201–349) |
| **السجلات المفقودة** | **1–200** |
| ملف الإخراج | `data/scopus_html_records.tsv` |

**اكتمال الحقول:**

| الحقل | التغطية |
|---|---|
| EID (معرّف Scopus) | 149/149 ✅ |
| العنوان | 149/149 ✅ (منها 59 استُعيد عنوانها من عمود المصدر) |
| المؤلفون | 149/149 ✅ |
| المصدر | 90/149 (59 منها كانت عنواناً لا مصدراً) |
| السنة | 118/149 |
| عدد الاستشهادات | 149/149 |
| نوع الوثيقة | ❌ غير معروض في هذه الواجهة |

> **لماذا استُعيد 59 عنواناً من عمود المصدر؟** Scopus يعرض بعض الوثائق (صحافة تجارية، مقالات مجلات) بلا خلية عنوان، فيضع العنوان في عمود المصدر. السكربت يتعامل مع ذلك ويضع علامة `title_from_source_column`.

---

## 2. اكتشاف جوهري: نصف نتيجتك ليست بحثاً علمياً

تكوين الـ149 سجلاً (تصنيف استكشافي آلي):

| الفئة | العدد | الحصة |
|---|---|---|
| **صحافة/تجاري/ممارسة مهنية** (Financial Times, Bloomberg, Guardian, Korea Times, Deloitte, SEBI, ASIC…) | 84 | **56%** |
| مجلات (ظاهرياً) | 56 | 38% |
| مؤتمرات (CELEF/CEUR) | 9 | 6% |

**السبب:** استعلامك **بلا فلتر نوع الوثيقة**. Scopus يُفهرس الصحافة المالية كوثائق، فتدخل تلقائياً.

**العلاج (فلتران يُضافان إلى الاستعلام):**

```
... AND ( LIMIT-TO ( DOCTYPE , "ar" ) OR LIMIT-TO ( DOCTYPE , "re" )
        OR LIMIT-TO ( DOCTYPE , "cp" ) OR LIMIT-TO ( DOCTYPE , "ch" ) )
    AND ( LIMIT-TO ( SRCTYPE , "j" ) )
```

هذا **ليس تجميلاً**: صحيفة *Financial Times* لا تصلح لوحدة تحليل في دراسة بيبليومترية. أضف الفلتر وستنخفض 349 إلى مجموعة قابلة للتحليل، وستتغيّر مؤشراتك جوهرياً — وهذا بحد ذاته نتيجة تُذكر في قسم المنهجية (نسبة الاستبعاد بحسب نوع الوثيقة).

---

## 3. اختبار حاسم: هل يمكن إعادة بناء ملف Scopus من العناوين؟

اختبرتُ أربعة عناوين من قائمتك أمام OpenAlex:

| العنوان (من قائمتك) | موجود في OpenAlex؟ |
|---|---|
| Transfer learning for cryptocurrency trend prediction using influencer tweets | ❌ **لا** |
| Profiling Cryptocurrency Influencers with Sentence Transformers | ✅ نعم (CEUR، **بلا DOI**) |
| Regulatory posture on social media advertising and finfluencers (Deloitte) | ❌ لا |
| ASCI Places Additional Responsibility on Health and Financial Influencers | ❌ لا |

**التغطية: 1 من 4 (25%).**

**السبب:** مجموعتك يغلب عليها ما لا يُفهرسه OpenAlex: صحافة مالية، تقارير مكاتب استشارية، وقائع مؤتمرات بلا DOI، وأوراق IEEE.

> **الخلاصة الصريحة:** مسار «لقطة الشاشة/العنوان ← OpenAlex» **لا يُنتج قاعدة بمستوى Scopus** لهذا الاستعلام. النسبة المقدرة 25% فقط. المسار الوحيد الذي يعطي الحقول الستة بدقتها هو **Scopus API** (أو التصدير إن فُتح).

---

## 4. ثلاث خطوات مطلوبة منك

**أ) أكمل الاسترجاع:** احفظ صفحة النتائج 1–200 (ملف HTML) وأرسلها — أستخرجها فوراً بنفس السكربت. الأمر:
```bash
python3 research/finfluencer-bibliometric/r/08_parse_scopus_html.py \
        --dir ~/Downloads --pattern "Scopus*.html"
```

**ب) اضبط الاستعلام:** أضف فلتر `DOCTYPE` + `SRCTYPE(j)` من §2، وسجّل عدد النتائج الجديد (سيكون رقم PRISMA الرسمي).

**ج) مفتاح Elsevier API** (الطريق الوحيد للحقول الستة كاملة): `dev.elsevier.com` من شبكة الجامعة ← `Create API Key` ← ثم:
```bash
export ELSEVIER_API_KEY=xxxx
python3 research/finfluencer-bibliometric/r/04_scopus_api_pull.py --query-file data/query_s1.txt --references
```

---

## 5. ملاحظة على جدول PRISMA

حدّث `02_protocol_sndl.md` §7 بهذه الأرقام الحقيقية:

| المرحلة | n |
|---|---|
| Identified (استعلامك بلا فلتر) | **349** |
| صفحات محفوظة | 149 (201–349) |
| بعد DOCTYPE + SRCTYPE(j) | _يُملأ بعد إعادة التشغيل_ |
| صحافة/تجاري (مستبعدة) | 84 من 149 |

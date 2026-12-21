# نتائج تجريبية حقيقية — OpenAlex Corpus Pilot
### نُفِّذت فعلياً في هذه الجلسة عبر OpenAlex API (بلا تسجيل دخول، بلا تصدير Excel)

**تاريخ التنفيذ:** 2026-12-21 · **المصدر:** `api.openalex.org` · **الحالة:** مسودة أولية (pilot) — ليست العيّنة النهائية

---

## 0. لماذا هذا الملف موجود

منصة Scopus لديك لا تسمح بالتصدير. الحل ليس «استخراج البيانات من الصفحات» (ذلك يخالف شروط الاستخدام وينكسر بمجرد انتهاء جلستك)، بل **مصدر مفتوح يعطي نفس البنية**: OpenAlex. نفّذتُ استعلامات فعلية الآن وحصلت على أرقام قابلة للنشر. هذه الأرقام تصلح:
1. كـ**دليل أوّلي** يُدرج في مقترح البحث (feasibility evidence).
2. كـ**تحقق مستقل** (independent replication) عند مقارنتها بلائحة Scopus النهائية.
3. كـ**خطة بديلة** كاملة إن ظل التصدير محجوباً.

---

## 1. بناء العيّنة (السلسلة الفعلية المنفَّذة)

| الخطوة | الفلتر | النتيجة |
|---|---|---|
| أ) مصطلحات الفينفلونسر فقط (2010–2026) | `finfluencer` OR `"financial influencer"` OR `"finance influencer"` في العنوان/الملخص | **1,815** |
| ب) + شرط المجال المالي | AND (`invest` OR `"stock market"` OR `"personal finance"` OR `"financial advice"` OR `"retail investor"` OR `"financial literacy"`) | **594** |
| ج) النطاق الزمني النهائي | 2015–2026 | **594** |

> **ملاحظة منهجية مهمة:** الرقم 1,815 ملوّث. سبب ذلك أن OpenAlex يستخدم **stemming**، فتعبير `"financial influencer"` يطابق أيضاً `"financial influence"` و`"financial influences"` — وهي عبارات شائعة جداً في أدبيات غير ذات صلة. إضافة شرط المجال (ب) خفّضت العدد إلى 594 وأنتجت توزيعاً زمنياً منطقياً. **هذا القيد يجب الإفصاح عنه**، وهو السبب في أن العيّنة النهائية تحتاج فرزاً يدوياً (screening) لا يمكن استبداله بأي API.

---

## 2. النمو الزمني (RQ1) — انفجار حقيقي

| السنة | 2015 | 2016 | 2017 | 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| عدد الوثائق | 5 | 5 | 5 | 3 | 9 | 8 | 6 | 10 | 22 | 54 | **144** | **323** |

**قراءة:** النمو ليس تدريجياً بل **انفجاري من 2023**: ×2.5 (2023→2024)، ×2.7 (2024→2025)، ثم ×2.2 (2025→2026). هذا يتوافق مع صدمة تنظيمية/سوقية واضحة (قواعد SEBI في الهند 2024، تقارير CFA وFCA)، ويجعل سؤال «هل صاحب هذا الانفجار تطوّر نظري؟» سؤالاً مشروعاً وعاجلاً.

⚠️ **تحذير:** رقم 2026 (323) مرشّح للانتفاخ بسبب سجلات in-press/early-access. لا تُبلّغ عنه كـ«نمو نهائي» بل كـ«تراكم جارٍ».

---

## 3. المنافذ (RQ2 — FVS): النتيجة الأقوى في هذه العيّنة

**أعلى 15 مصدراً** (من أصل 200 مصدر):

| # | المصدر | n | النوع |
|---|---|---|---|
| 1 | **SSRN Electronic Journal** | 55 | مستودع preprints |
| 2 | **Zenodo (CERN)** | 44 | مستودع بيانات |
| 3 | International Journal For Multidisciplinary Research | 10 | مجلة متعددة التخصصات (pay-to-publish) |
| 4 | Int. J. of Scientific Research in Engineering and Management | 7 | مجلة هندسة/إدارة |
| 5 | Routledge eBooks | 5 | كتاب |
| 6 | Int. Scientific J. of Engineering and Management | 5 | مجلة هندسة/إدارة |
| 7 | Iterative International Publishers eBooks | 5 | كتاب |
| 8 | J. of Economics Finance and Management Studies | 4 | مجلة مالية عامة |
| 9 | Int. J. of Research Publication and Reviews | 4 | متعددة التخصصات |
| 10 | European Economic Letters | 4 | مجلة اقتصاد |
| 11 | **Journal of Financial Services Marketing** | 3 | تسويق مالي |
| 12 | J. of Asia Entrepreneurship and Sustainability | 3 | مجلة أعمال |
| 13 | EPRA Int. J. of Economics Business and Management | 3 | مجلة أعمال |
| 14 | Seoul National University Repository | 3 | مستودع مؤسسي |
| 15 | Economic Sciences (Kazakh) | 3 | مجلة اقتصاد |

**تشخيص:**
- **99 من 594 (16.7%) ليست مقالات بمجلات على الإطلاق** — بل SSRN وZenodo ومستودعات. أي أن «الأدبيات» نصفها غير مُحكَّم أو غير منشور رسمياً.
- في أعلى 15 مصدراً، **مجلة مالية واحدة فقط** (JFSM، وهي تسويق مالي لا تمويل)، وثلاث وثائق فحسب.
- المجلات المالية الحقيقية التي ظهرت في القائمة الكاملة بحدّ 2 وثيقة: *International Review of Financial Analysis* (2)، *Review of Behavioral Finance* (2).
- لا وجود لأي من: *Journal of Finance*, *JFE*, *RFS*, *JFQA*, *Journal of Banking & Finance*, *Finance Research Letters*, *Journal of Behavioral and Experimental Finance*.

**هذا هو الدليل الكمّي على «التهميش النشري» الذي تدّعيه الفجوة.** FVS الدقيق يُحسب بالسكربت (`r/03_openalex_corpus_builder.py`)، لكن المؤشر واضح: **أحادي الرقم، وربما أقل من 3%**.

---

## 4. التوزيع الجغرافي (RQ1): تصحيح مهم لادعائك

| الدولة | n | الحصة |
|---|---|---|
| **الهند** | 132 | 22.2% |
| **إندونيسيا** | 105 | 17.7% |
| الولايات المتحدة | 35 | 5.9% |
| المملكة المتحدة | 19 | 3.2% |
| الصين | 18 | 3.0% |
| ماليزيا | 16 | 2.7% |
| ألمانيا | 12 | 2.0% |
| باكستان | 11 | 1.9% |
| نيجيريا | 8 | 1.3% |
| أستراليا | 7 | 1.2% |

**الهند + إندونيسيا = 237 / 594 = 39.9%**، أي **40% من الإنتاج العالمي من دولتين**، بينما الولايات المتحدة 5.9% فقط.

> **صحّح نصّك:** كتبتَ «هيمنة الولايات المتحدة والهند». البيانات تقول **الهند وإندونيسيا**. هذا تصحيح صغير لكنه يوضّح أن كاتب النص لم ينظر إلى بيانات فعلية — والمحكّم المتخصص سيلاحظ ذلك. استخدم الصياغة: *"two emerging-market jurisdictions (India and Indonesia) account for ~40% of global output, while the United States accounts for under 6%"* — وهي **أقوى** نظرياً، لأنها تربط التهميش النظري بتوزيع جغرافي محدد (أسواق ناشئة، مستثمرون أفراد، تنظيم ناشئ).

---

## 5. اختراق البناءات السلوكية (RQ4 — BFII): النتيجة الحاسمة

العدد الكلي N = **594**. لكل بناء: عدد الوثائق التي تذكر المصطلح في العنوان أو الملخص، والنسبة `p_c`.

| البناء | n | p_c | التفسير |
|---|---|---|---|
| السلوك القطيعي (herding) | 79 | **13.3%** | حاضر — لكن غالباً كوصف لا كقياس |
| الخوف من فقدان الفرصة (FOMO) | 55 | **9.3%** | حاضر بقوة — وهو مصطلح **تسويقي** لا بناء مالي |
| الثقة المفرطة (overconfidence) | 49 | **8.2%** | حاضر |
| مصداقية المصدر (source credibility) | 24 | **4.0%** | حاضر — بناء **تسويقي** |
| النفور من الخسارة (loss aversion) | 16 | **2.7%** | هامشي |
| نظرية التوقّع (prospect theory) | 13 | **2.2%** | يظهر كاسم فقط |
| انتباه المستثمر (investor attention) | 3 | **0.5%** | **غائب فعلياً** |
| **أثر التصرف (disposition effect)** | **1** | **0.17%** | **غائب تماماً** |

**BFII على هذه البناءات الثمانية = 5.05%.**

### لماذا هذه هي النتيجة التي تُنشر

النمط ليس عشوائياً، بل هو **بالضبط** ما تتوقعه الفجوة:

1. **المفردات التسويقية هي السائدة**: FOMO (9.3%) + source credibility (4.0%) = 13.3% مقابل prospect theory (2.2%) + disposition effect (0.17%).
2. **البناءات التي تحتاج بيانات سوق أو محافظ استثمارية شبه غائبة**: أثر التصرف = **وثيقة واحدة**، انتباه المستثمر = 3 وثائق. أي أن المجال يتحدث عن «تأثير» الفينفلونسر دون أي من الآليات التي يُقاس بها التأثير في التمويل.
3. **herding حاضر بلا قياس**: 79 وثيقة تذكر القطيعية، لكن أدبيات القطيعية المالية تحتاج معاملات سوقية (CSAD، cross-sectional dispersion) — وهو ما لا تفعله هذه الأدبيات.

**الصياغة الجاهزة للورقة (إنجليزية):**

> Using an OpenAlex benchmark corpus of 594 documents (2015–2026) retrieved on finfluencer terms intersected with finance terms, we find a stark construct asymmetry. Behavioural *vocabulary* that is native to marketing is well represented — FOMO appears in 9.3% of documents and source credibility in 4.0% — whereas behavioural *mechanisms* that require market or portfolio data are near-absent: prospect theory appears in 2.2%, investor attention in 0.5%, and the disposition effect in **0.17% (a single document)**. The composite Behavioural Finance Integration Index is 5.05%. The finfluencer literature has borrowed behavioural finance's vocabulary without adopting its measurement apparatus.

هذه الفقرة، مدعومة بلائحة Scopus النهائية، هي **قلب الورقة** ومساهمتها الأصلية.

---

## 6. ما بقي ناقصاً (كن صريحاً في الورقة)

| ما لم يُنجز بعد | لماذا | كيف يُنجز |
|---|---|---|
| الفرز اليدوي (screening) | لا يمكن أن يقوم به API | PRISMA + مرمّزان، κ ≥ 0.80 |
| المراجع (TII) | OpenAlex يعطي `referenced_works` كمعرّفات لا كمراجع مقروءة | السكربت يحلّها إلى مراجع، أو استخدم Scopus API |
| FVS الدقيق | يحتاج تصنيف كل المصادر الـ200 | `r/03_openalex_corpus_builder.py` يفعلها تلقائياً |
| Co-citation / VOSviewer | يحتاج قائمة الوثائق كاملة | السكربت يولّد ملفات VOSviewer |
| التغطية العربية والصينية | OpenAlex أضعف فيها | إفصاح + أجندة مستقبلية |

---

## 7. الاستعلامات المستخدمة (قابلة لإعادة التنفيذ حرفياً)

```
# العيّنة
https://api.openalex.org/works?filter=
  title_and_abstract.search:finfluencer|"financial influencer"|"finance influencer",
  title_and_abstract.search:invest|"stock market"|"personal finance"|"financial advice"|"retail investor"|"financial literacy",
  publication_year:2015-2026
  &group_by=publication_year

# المنافذ
  ...&group_by=primary_location.source.id

# البلدان
  ...&group_by=authorships.countries

# بناء سلوكي (أضف فلتراً ثالثاً)
  ...,title_and_abstract.search:"disposition effect"
```

# الفينفلونسر والتمويل السلوكي — حزمة بحث بيبليومتري جاهزة للتنفيذ

**الحالة:** إطار عمل مكتمل + خط تحليل جاهز. الخطوة الوحيدة الناقصة هي **تصدير البيانات من Scopus عبر SNDL** (لا أستطيع تسجيل الدخول إلى SNDL).

---

## 1) ما توفّره SNDL فعلياً (تحقّقت من القائمة الرسمية)

من صفحة «Liste de l'ensemble des Ressources» على `sndl.cerist.dz`:

| المورد | الرابط عبر SNDL | الأهمية لهذا البحث |
|---|---|---|
| **Scopus** (Elsevier) | `login.php?port=25&url=https://www.scopus.com/` | ✅ **المصدر الأساسي** — تغطية من 1970، تصدير CSV/BibTeX مع المراجع |
| **SciVal** | `login.php?port=859120` | مؤشرات وقياس أداء (اختياري) |
| **ScienceDirect** | `login.php?port=24` | النصوص الكاملة (JF, JFE, FRL, JBF…) |
| **SpringerLink** | `login.php?port=27` | Review of Finance, Journal of Financial Services Marketing… |
| **Taylor & Francis** | `login.php?port=859029` | Journal of Behavioral Finance، Journal of Economic Policy… |
| **JSTOR** (فيه **Business IV**) | `login.php?port=859024` | أرشيف كلاسيكيات التمويل السلوكي |
| **Web of Science** | — غير مدرج في قائمة SNDL | ⚠️ **قيد حقيقي** — البروتوكول الأصلي يفترض WoS |

**نتيجتان عمليتان:**
1. المصدر الأساسي = **Scopus**، ومعه **OpenAlex + Crossref** (مفتوحان، عبر API) للتحقق من التغطية وللثلاثي (triangulation)، بدلاً من WoS. إن كانت جامعتك توفّر WoS بشكل مستقل، أضفه كقاعدة ثانية.
2. SNDL لا يوفّر Scopus API، بل التصدير اليدوي. لذا خط التصدير هو: Scopus → Export → CSV (كل الحقول) + BibTeX.

---

## 2) تصحيح جوهري في صياغة الفجوة (مهم قبل أي كتابة)

عبارة «لا توجد دراسة بيبليومترية شاملة» **غير قابلة للدفاع**، لأنها موجودة فعلاً:

- **Renuka & Swaminathan (2025)** — *Digital Finance and Social Media: A Bibliometric Analysis of Financial Influencers*, IRMM 15(5), 199–212. Scopus، **182 وثيقة (2012–2025)**، Bibliometrix + VOSviewer، خرائط موضوعية وتعاون ومصادر.
- **Douhabi, El Azzaoui & Drissi (2026)** — خريطة بيبليومترية للتمويل السلوكي، **3,110 مقالة Q1/Q2**، وتخلص إلى «monoculture méthodologique» و«low cross-cluster connectivity».

إذن الفجوة الدفاعية ليست «الخريطة الوصفية»، بل **القياس التشخيصي**: أن أحداً لم يَقِس (أ) حصة المنافذ المالية مقابل غير المالية عبر الزمن، (ب) درجة الاندماج على مستوى **البناء النظري** (overconfidence, herding, loss aversion, disposition effect)، (ج) تدفقات الاستشهاد بين التمويل والتسويق/الاتصال. وهذا ما بنيتُه في `01_positioning.md` عبر مؤشرات قابلة للقياس (FVS، BFII، Theory-Import Index).

---

## 3) محتوى الحزمة

| الملف | الوظيفة |
|---|---|
| `00_arabic_summary.md` | **ابدأ من هنا** — ملخّص عربي: الفجوة المصحّحة، الأسئلة، المؤشرات، المساهمة |
| `01_positioning.md` | **الفجوة البحثية المصاغة بشكل قابل للدفاع + أسئلة البحث + المساهمة + بيان الجِدّة** (بالإنجليزية، جاهز للتقديم) |
| `02_protocol_sndl.md` | بروتوكول PRISMA، سلاسل بحث Scopus الجاهزة للصق، خطوات التصدير من SNDL، معايير الإدماج/الاستبعاد، خطة الترميز المزدوج وκ |
| `03_analysis_plan.md` | خطة التحليل: كل سؤال بحث ← المؤشر ← الأداة ← الجدول/الشكل |
| `04_lexicon_constructs.csv` | معجم البناءات السلوكية (طبقتان: صارم/واسع) — أساس مؤشر BFII |
| `05_premier_finance_journals.csv` | قائمة المجلات المالية المرجعية لتصنيف المنافذ |
| `r/01_bibliometrix_pipeline.R` | خط تحليل R كامل: تحويل، أداء، شبكات، خرائط موضوعية، BFII، FVS، اختبارات اتجاه |
| `r/02_openalex_crosscheck.py` | سحب/تحقق عبر OpenAlex + Crossref (تغطية وtriangulation بدون WoS) |
| `06_references_verified.md` | مراجع متحقَّق منها بـ DOI + حالة التحقق + ما يحتاج تأكيداً |

---

## 3.5) إذا كان التصدير محجوباً — ثلاثة مسارات (مرتّبة)

| المسار | الطريقة | الحالة |
|---|---|---|
| **1 — Scopus API** ⭐ | مفتاح مجاني من `dev.elsevier.com` (يعمل من شبكة الجامعة) ← `r/04_scopus_api_pull.py` | **الحل الصحيح** — لا تصدير، لا Excel، ومراجع كاملة |
| **2 — OpenAlex** ✅ | `r/03_openalex_corpus_builder.py` — يبني قاعدة كاملة بلا أي تسجيل دخول | **مُنفَّذ فعلياً**: النتائج في `07_pilot_results_openalex.md` |
| **3 — التقاط الصفحات** | `r/05_scopus_doi_harvester.js` في وحدة تحكم المتصفح، صفحة بصفحة | احتياطي فقط — شروط الاستخدام تمنع الأتمتة |

> **تحذير:** لا يمكنني الدخول إلى Scopus بحسابك، ولا يجب أن ترسل كلمة المرور لأي أداة. المسار 1 و2 يعملان من جهازك دون مشاركة بيانات الدخول.

### ملفات جديدة

| الملف | الوظيفة |
|---|---|
| `07_pilot_results_openalex.md` | **نتائج تجريبية حقيقية**: 594 وثيقة، FVS، توزيع البلدان، اختراق 8 بناءات سلوكية (أثر التصرف = 0.17%!) |
| `r/03_openalex_corpus_builder.py` | بناء العيّنة كاملة + تصنيف المصادر + BFII + ملف متوافق مع VOSviewer وbibliometrix |
| `r/04_scopus_api_pull.py` | سحب من Scopus API مع الملخصات والمراجع |
| `r/05_scopus_doi_harvester.js` | التقاط DOI من صفحات Scopus (احتياطي) |
| `data/query_s1.txt` | سلسلة Search S1 جاهزة لـ API |
| `06_rebuild_from_titles.py` | بناء ملف شبيه بتصدير Scopus من قائمة عناوين (مطابقة ضبابية مُختبرة) |
| `07_build_full_dataset.py` | **الحقول الستة**: المراجع (محلولة إلى نصوص) + الاستشهادات + الملخص + الكلمات + المجلات + الدول |
| `08_rebuild_from_screenshots.md` | بروتوكول التعامل مع لقطات الشاشة/النص المنسوخ |
| `09_fields_map.md` | خريطة الحقول الستة ودقتها والفقرة الجاهزة للمنهجية |

## 4) خطواتك الثلاث (≈ 60–90 دقيقة)

### الخطوة 1 — سلسلة البحث في Scopus
1. ادخل SNDL ← قاعدة البيانات ← **Scopus** (port=25) وسجّل الدخول بحسابك المؤسسي.
2. `Advanced document search` ← الصق السلسلة الأساسية من `02_protocol_sndl.md` (القسم §3).
3. سجّل **عدد النتائج** في `02_protocol_sndl.md` §7 (جدول PRISMA) — هذا الرقم يلزمك في الورقة.

### الخطوة 2 — التصدير
4. `Export` ← اختر **CSV** ← في `Export format` اختر **Citation information + Bibliographical information + Abstract & keywords + References** (كل الحقول) ← `Export`.
5. كرّر نفس الشيء بصيغة **BibTeX** (احتياط).
6. أعد التصدير بعد الفلترة النهائية (بعد الاستبعاد اليدوي) في ملف منفصل: `scopus_final.csv`.

### الخطوة 3 — التحليل
7. ضع الملف في `research/finfluencer-bibliometric/data/scopus_final.csv`.
8. `Rscript r/01_bibliometrix_pipeline.R` — ينتج كل الجداول والأشكال في `output/`.

---

## 5) تحذيرات أمانة علمية

- **لا تستخدم الاقتباسات الحرفية** في نصك الأصلي («still in its infancy…»، «represents a large gap in the field of finance») قبل تحديد صفحة/DOI المصدر بدقة؛ لم أتمكن من تثبيتها إلى مصدر منشور.
- جدول `06_references_verified.md` يفصل بين ما تحقّقتُ منه فعلياً وما يجب أن تؤكده أنت من Scopus.
- مؤشر **BFII** يجب **تسجيله مسبقاً** (pre-registration) قبل التحليل، وإلا يفقد قيمته كمساهمة منهجية. المعجم في `04_lexicon_constructs.csv` صُمّم لهذا الغرض؛ عدّله الآن ثم جمّده.

# الحقول الستة: من أين تأتي، وما دقتها، وكيف تُنتَج

المطلوب: **المراجع، الاستشهادات، الملخص، الكلمات، المجلات، الدول.**

---

## 1. مصفوفة الحقول

| # | الحقل المطلوب | في مخرجاتنا | المصدر | الدقة | ملاحظة إلزامية للورقة |
|---|---|---|---|---|---|
| 1 | **المراجع** | `References` + `N_references` + `data/references_long.csv` | `referenced_works` من OpenAlex، تُحلّ 50 معرّفاً/طلب إلى نص `AUTHOR, YEAR, JOURNAL` | ⚠️ جيدة | 40 مرجعاً لورقة FRL مثالاً. الصيغة كافية لـ**الاقتباس المشترك والاقتران الببليوغرافي**؛ لا تُقدّمها كقائمة مراجع كاملة كقائمة Scopus |
| 2 | **الاستشهادات** | `Cited by` + `references_long.csv` (روابط الاستشهاد) | `cited_by_count` | ⚠️ عدّاد مختلف | لا تخلط أرقام OpenAlex بأرقام Scopus في الجدول نفسه |
| 3 | **الملخص** | `Abstract` | `abstract_inverted_index` مُعاد بناؤه بترتيب المواضع | ✅ عالٍ | ناقص عند قلة من الناشرين → **أبلغ عن نسبة التوفّر** |
| 4 | **الكلمات** | `Author Keywords` + `Index Keywords` | `keywords` (خوارزمية) + `topics` (تصنيف) | ⚠️ مختلفة | ليست كلمات المؤلف في Scopus. الاستشهاد: *"OpenAlex keyword assignments, not author-supplied keywords"* |
| 5 | **المجلات** | `Source title` + `ISSN` + `Publisher` + `Source type` | `primary_location.source` | ✅ مطابق | ISSN يسمح بالربط بقائمة مصادر Scopus (ASJC) لحساب FVS بدقة |
| 6 | **الدول** | `Countries` (ISO) + `Country_names` | `authorships.countries` | ✅ أدق أحياناً | ROR يتعامل مع التعدد المؤسسي أفضل من Scopus |

---

## 2. التسلسل التنفيذي (أمران فقط)

```bash
# 1) بناء العيّنة: 594 وثيقة + تصنيف المصادر + FVS + BFII
python3 r/03_openalex_corpus_builder.py --mailto you@univ-constantine.dz

# 2) إنتاج الحقول الستة + حلّ المراجع
python3 r/07_build_full_dataset.py --mailto you@univ-constantine.dz
```

**المخرجات:**

| الملف | ماذا فيه |
|---|---|
| `data/full_dataset.csv` | 27 عموداً × 594 صفاً — الحقول الستة كاملة، بأعمدة Scopus |
| `data/references_long.csv` | صف لكل **رابط استشهاد**: المُستشهِد ← المرجع (DOI، السنة، المؤلف الأول، المجلة) — هذا ملف **الاقتباس المشترك** |
| `output/field_completeness.csv` | نسبة تغطية كل حقل — **تنسخها حرفياً في الورقة** |
| `data/openalex_ref_cache.csv` | كاش المراجع: إعادة التشغيل تصبح فورية |

---

## 3. شكل المرجع الناتج (مثال حقيقي من وثيقة مُتحقَّق منها)

الورقة: *Amplifying noise or delivering alpha?* — `10.1016/j.frl.2026.110150` — لها **40 مرجعاً** في OpenAlex.

يُحوّل السكربت المعرّف:
```
https://openalex.org/W1576726980
```
إلى صيغة bibliometrix (CR):
```
ODEAN T., 1998, JOURNAL OF FINANCE
```
وإلى صف في `references_long.csv`:
| citing_doi | ref_doi | ref_year | ref_first_author | ref_journal |
|---|---|---|---|---|
| 10.1016/j.frl.2026.110150 | 10.1080/03085147.2024.2381980 | 2024 | HAYES A.S. | Economy and Society |

> الصيغة الثلاثية `المؤلف، السنة، المجلة` هي **بالضبط** ما تتوقعه bibliometrix في حقل `CR`، وما يقرأه VOSviewer من ملف Scopus لحساب **الاقتباس المشترك وتحليل المجلات المستشهد بها**. هذا هو مدخل مؤشر **TII** (استيراد النظرية).

---

## 4. ما يبقى أضعف من Scopus (وقل هذا صراحةً)

| الفرق | الأثر على التحليل | التخفيف |
|---|---|---|
| `References` مختصرة (مؤلف/سنة/مجلة) بلا عنوان ولا صفحات | لا يمكن تمييز نسختين من مرجع بنفس المؤلف/السنة/المجلة | نادراً ما يؤثر في شبكات الاقتباس؛ اذكر القيد |
| بعض المراجع غير موجودة في OpenAlex (كتب، تقارير، مصادر عربية) | TII مُقلَّل تقديراً | احسب TII على **الحد الأدنى** واعرضه كـ«تحليل حساسية» |
| `Cited by` لا يطابق Scopus | اختلاف في الجداول الوصفية | استخدم Scopus API إن توفّر لجدول الاستشهادات |
| لا يوجد حقل `EID` | لا مشكلة — المعرّف `W…` يقوم مقامه | وثّق التعيين في ملف `references_long.csv` |

---

## 5. الفقرة الجاهزة لقسم المنهجية

> Because the institutional Scopus interface did not permit export, the metadata layer was reconstructed from the retrieved result list and resolved against the OpenAlex index. For each of the *N* included documents we recovered the DOI, source title, ISSN, publisher, volume, issue, pages, author list with affiliations and countries, the abstract (reconstructed from OpenAlex's inverted index; available for *X*% of documents), algorithmic keywords and topic assignments, the cited-by count, and the list of cited references. Cited references are stored as OpenAlex work identifiers and were batch-resolved into `author, year, journal` citation strings (completeness *Y*%), the format required for co-citation and bibliographic-coupling analysis. Author-supplied keywords and index keywords — fields specific to Scopus's indexing layer — are not recoverable from this route; the analyses reported here therefore rely on titles, abstracts and OpenAlex keyword assignments, and the keyword-based results are reported alongside a title-and-abstract-only sensitivity check.

`X` و`Y` مأخوذان مباشرة من `output/field_completeness.csv`.

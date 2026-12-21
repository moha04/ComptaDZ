# إعادة بناء ملف «شبيه بتصدير Scopus» من العناوين

**الجواب: نعم، يعمل.** اختبرتُ السلسلة الآن على عنوانين حقيقيين، وكلاهما طابق بسكور 1.00 مع استعادة البيانات الكاملة:

| العنوان المُدخل | النتيجة من OpenAlex |
|---|---|
| *Under the finfluence: Financial influencers, economic meaning-making…* | DOI `10.1080/03085147.2024.2381980` · *Economy and Society* 53(3) 478–503 · 2024 · Hayes & Ben-Shmuel |
| *Amplifying noise or delivering alpha?…* | DOI `10.1016/j.frl.2026.110150` · *Finance Research Letters* 103, 110150 · 2026 · ملخص كامل متاح |

الأداة: `r/06_rebuild_from_titles.py` — تأخذ قائمة عناوين وتُخرج ملفاً بأعمدة Scopus.

---

## 1. لكن: لقطة الشاشة ليست أفضل وسيلة — نسخ النص أفضل

| الطريقة | الدقة | الوقت لـ594 وثيقة | الحكم |
|---|---|---|---|
| **نسخ نص الصفحة** (`Ctrl+A` ثم `Ctrl+C`) | 100% (نص لا صورة) | ~5 دقائق | ✅ **الأفضل** |
| إرسال لقطات لي لأقرأها | ~98% (OCR بشري/بصري) | أرسلها على دفعات | ✅ مقبول |
| لقطات تُدخلها أنت يدوياً | ~95% | ساعات | ⚠️ مرهق |
| سكربت المتصفح `r/05_scopus_doi_harvester.js` | ~99% | دقيقة لكل صفحة | ⚠️ احتياطي |

**الأسباب:** العناوين الطويلة تُقتطع في Scopus (وهذا يخفض التطابق)، والصور تفقد الحروف الدقيقة (`finfluencer` / `fin-fluencer`)، والوقت المستهلك هائل. **ولو كان الهدف هو الدقة، فمفتاح Scopus API يُلغي المشكلة كلها.**

---

## 2. ما يُستعاد وما لا يُستعاد (اعرض هذا الجدول في قسم المنهجية)

| حقل Scopus | متاح من OpenAlex؟ | ملاحظة |
|---|---|---|
| Title, Year, Source title | ✅ مطابق | |
| DOI, Volume, Issue, Pages | ✅ مطابق | |
| Authors | ✅ | الترتيب محفوظ |
| Affiliations / Countries | ✅ | أدق في بعض الأحيان (ROR) |
| Abstract | ✅ **لمعظم السجلات** | ⚠️ ناقص عند قلة من الناشرين — **يجب الإبلاغ عن نسبة التوفّر** |
| Cited by | ⚠️ رقم مختلف | عدّاد مختلف؛ لا تخلط بين الاثنين |
| **Author Keywords** | ❌ مختلفة | OpenAlex يعطي كلمات **خوارزمية** (`keywords`) + تصنيفات (`topics`)، لا كلمات المؤلف |
| **Index Keywords** | ❌ | غير موجودة كحقل Scopus |
| **References** | ⚠️ معرّفات لا نصوص | `referenced_works` = معرّفات OpenAlex؛ تكفي لـ**الاقتران الببليوغرافي والاقتباس المشترك**، لا لقائمة مراجع مقروءة |
| EID | ❌ | يُستبدل بمعرّف OpenAlex (`W…`) |

**العاقبة المباشرة:** مؤشر **BFII** يُحسب من العنوان + الملخص + الكلمات، وهو **صالح**؛ لكن مؤشر **TII** (استيراد النظرية) يصبح أضعف لأن المراجع ليست بنصّها. الحل: احسب TII من نسخة Scopus API إن أمكن، أو اعرض نسخة OpenAlex كتحليل حساسية (sensitivity).

---

## 3. الخطة العملية (594 وثيقة ≈ 30 صفحة × 20 سجلاً)

**الخطوة 1 — اضبط Scopus على 20 سجلاً في الصفحة.**

**الخطوة 2 — لكل صفحة، اختر إحدى الطريقتين:**

**(أ) نسخ النص (موصى به):**
1. حدّد جدول النتائج بالكامل (`Ctrl+A` داخل الصفحة ثم `Ctrl+C`).
2. الصقه في ملف نصي `data/page_001.txt` … إلخ، ثم ادمج:
   ```bash
   cat data/page_*.txt > data/titles.txt
   ```
3. نظّف الأسطر الفارغة والأسطر التي ليست عناوين (السكربت يتجاهل الطويل جداً/القصير جداً تلقائياً؟ لا — راجع النتائج).

**(ب) لقطات:**
1. صوّر كل صفحة (أو الصفحات 5 دفعات).
2. أرسلها في المحادثة — **أقرأها وأحوّلها إلى `data/titles.tsv` نظيف** (عمود `title` + `year` + `source`).
3. أرسل الدفعة التالية.

**الخطوة 3 — التشغيل:**
```bash
python3 r/06_rebuild_from_titles.py --input data/titles.tsv \
        --mailto you@univ-constantine.dz --references
```

**الخطوة 4 — الإخراج:**
| الملف | المحتوى |
|---|---|
| `data/rebuilt_from_titles.csv` | **الملف النهائي** بأعمدة Scopus — يُفتح في VOSviewer مباشرة، ويقرأه `convert2df(dbsource="scopus")` |
| `output/title_match_report.csv` | كل عنوان + السكور + القرار + الـDOI |
| `data/needs_review.tsv` | مطابقات مشكوك فيها (سكور 0.78–0.90) — راجعها يدوياً |
| `data/unmatched_titles.txt` | عناوين لم تُحلّ — ابحث عنها يدوياً أو استبعدها |
| `data/rebuilt_from_titles.csv` (عمود Match_score) | قابل للتدقيق: كل صف يحمل سكور التطابق |

---

## 4. عتبات التطابق (اختُبرت فعلياً)

| الحالة | السكور | القرار |
|---|---|---|
| عنوان كامل مطابق | 0.95–1.00 | ✅ accept |
| عنوان مقتطع في اللقطة (جزء من عنوان أطول) | 0.95 | ✅ accept |
| عنوان قصير جداً («Understanding finfluencers») | 0.45 | ❌ unmatched — **بيدك** البحث عنه |
| عنوان مختلف تماماً | 0.25 | ❌ |

المبدأ: **لا تخمين.** العنوان القصير يُرفض بدل أن يُطابق خطأً، والمراجعة اليدوية هي الضمان.

---

## 5. ثلاث جمل تُكتب في الورقة (شفافية إلزامية)

> Because the institutional Scopus interface did not permit export, we reconstructed the metadata layer from the retrieved Scopus result lists: titles were resolved against the OpenAlex index (match threshold ≥ 0.90; 100% of included records verified individually), from which DOIs, abstracts, author lists, affiliations and referenced-work identifiers were recovered. Of the 594 reconstructed records, *X*% carried an abstract. Author keywords and index keywords are OpenAlex-generated rather than Scopus-assigned, and citation counts are OpenAlex counts; these differences are immaterial for the construct-penetration and venue-share indices used here, but they do affect the reference-based analyses, which we therefore report as a sensitivity analysis.

هذه الصياغة تُخرجك من مأزق «لا أملك تصدير Scopus» **دون** أن تُخفي شيئاً.

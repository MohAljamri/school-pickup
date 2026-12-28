# استلام الطلبة

أداة ويب بالعربية لتنظيم استلام الطلبة: يرسل ولي الأمر طلباً من هاتفه، يراه معلم الصف، ويسلّم موظف الاستقبال الطالب للمستلم.
تعمل على الخطة المجانية في Cloudflare، ولكل مدرسة نسختها وقاعدة بياناتها المستقلة.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/MohAljamri/school-pickup)

**دليل التثبيت والتشغيل:** [docs-ar/install.md](docs-ar/install.md)

## ما فيها

- صفحة ولي الأمر: بحث بالاسم، عدة أبناء في طلب واحد، رابط متابعة وتأكيد وصول.
- صفحة المعلم: طلبات صفه، «خرج»، إيقاف مؤقت، تراجع، إخراج يدوي.
- صفحة الاستقبال: من ينتظر، ومن المستلم، وتأكيد التسليم.
- لوحة الإدارة: تشغيل الخدمة، استيراد الطلاب (Excel أو CSV)، أسماء الموظفين، رمز QR، إلغاء الطلبات، إحصائيات.
- ميزة اختيارية للموقع الجغرافي: تأخير طلب البعيد أو رفضه.

## للمطوّر

```
npm install
cp .dev.vars.example .dev.vars   # اكتب رمز إعداد تجريبياً
npm run dev
npm test
```

المكتبتان في `public/vendor` منسوختان من npm بالأمر `npm run vendor` (الرخص في `public/vendor/LICENSES.txt`). وخط Alexandria مستضاف مع الأداة في `public/vendor/fonts` برخصة OFL.

## الرخصة

MIT — انظر [LICENSE](LICENSE).

// ينسخ مكتبتي المتصفح من node_modules إلى public/vendor (الناتج محفوظ في المستودع)
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('public/vendor', { recursive: true });
copyFileSync('node_modules/read-excel-file/bundle/read-excel-file.min.js', 'public/vendor/read-excel-file.min.js');
copyFileSync('node_modules/qrcode-generator/dist/qrcode.js', 'public/vendor/qrcode.js');

const version = (p) => JSON.parse(readFileSync(`node_modules/${p}/package.json`, 'utf8')).version;
writeFileSync('public/vendor/LICENSES.txt', [
  `read-excel-file ${version('read-excel-file')}`,
  readFileSync('node_modules/read-excel-file/LICENSE', 'utf8'),
  `qrcode-generator ${version('qrcode-generator')} — MIT License — Copyright (c) 2009 Kazuhiko Arase`,
].join('\n\n'));

// خط الإسكندرية (رخصة OFL) مستضاف مع الأداة: لا طلبات لطرف ثالث
mkdirSync('public/vendor/fonts', { recursive: true });
for (const set of ['arabic', 'latin']) {
  copyFileSync(`node_modules/@fontsource-variable/alexandria/files/alexandria-${set}-wght-normal.woff2`, `public/vendor/fonts/alexandria-${set}.woff2`);
}
copyFileSync('node_modules/@fontsource-variable/alexandria/LICENSE', 'public/vendor/fonts/OFL.txt');

// يولّد sample/students.xlsx من sample/students.csv (ملف xlsx بسيط دون مكتبات)
import { readFileSync, writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { parseCsv } from '../public/js/students-file.js';

const rows = parseCsv(readFileSync('sample/students.csv', 'utf8'));
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS = 'http://schemas.openxmlformats.org';
const files = {
  '[Content_Types].xml': `<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
  '_rels/.rels': `<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets><sheet name="students" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  'xl/worksheets/sheet1.xml': `<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetData>${rows
    .map((r, i) => `<row r="${i + 1}">${r.map((v, j) => `<c r="${'AB'[j]}${i + 1}" t="inlineStr"><is><t>${xml(v)}</t></is></c>`).join('')}</row>`)
    .join('')}</sheetData></worksheet>`,
};

// أرشيف zip بلا ضغط
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const local = [], central = [];
let offset = 0;
for (const [name, body] of Object.entries(files)) {
  const n = Buffer.from(name), data = Buffer.from(head + body);
  const meta = [u16(20), u16(0), u16(0), u32(0x00210000), u32(crc32(data)), u32(data.length), u32(data.length), u16(n.length), u16(0)];
  const entry = Buffer.concat([u32(0x04034b50), ...meta, n, data]);
  central.push(Buffer.concat([u32(0x02014b50), u16(20), ...meta, u16(0), u16(0), u16(0), u32(0), u32(offset), n]));
  local.push(entry);
  offset += entry.length;
}
const dir = Buffer.concat(central);
writeFileSync('sample/students.xlsx', Buffer.concat([...local, dir, u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(dir.length), u32(offset), u16(0)]));

const MARKS = /[\u064B-\u0655\u0640\u200E\u200F]/g;

/** تطبيع للبحث: بلا تشكيل، وتوحيد الهمزات والتاء المربوطة والألف المقصورة، و«عبد الله» = «عبدالله» */
export function normalizeName(s: string): string {
  return s
    .normalize('NFKC') // الأسماء المنسوخة من PDF تأتي بأشكال العرض
    .replace(MARKS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىئی]/g, 'ي')
    .replace(/ک/g, 'ك')
    .replace(/ؤ/g, 'و')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(^| )عبد /g, '$1عبد');
}

export function collapse(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFKC')
    .replace(/[\x00-\x1F\x7F\u200E\u200F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanName(raw: unknown): string | null {
  const s = collapse(raw);
  return s.length >= 3 && s.length <= 120 && /\p{L}{2,}/u.test(s) ? s : null;
}

export function asciiDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

export function cleanPhone(raw: unknown): string | null {
  const s = asciiDigits(String(raw ?? '').trim());
  const digits = s.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return (s.startsWith('+') ? '+' : '') + digits;
}

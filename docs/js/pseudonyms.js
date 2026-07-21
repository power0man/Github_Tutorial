// مولّد أسماء مستعارة عربية جميلة مع مراعاة التذكير والتأنيث في الصفة

const MASCULINE_NOUNS = [
  "الصقر", "النسر", "الفهد", "البدر", "النجم", "الغيم", "النسيم",
  "الموج", "الشلال", "الياقوت", "العنبر", "المرجان", "الفجر", "الشفق",
  "النورس", "الغصن", "الطيف", "الوتر", "المطر", "السنديان",
];

const MASCULINE_ADJECTIVES = [
  "الذهبي", "الفضي", "الأزرق", "الهادئ", "الحالم", "الشجاع", "الحكيم",
  "اللطيف", "الودود", "الساهر", "المشرق", "الدافئ", "العميق", "الرقيق",
];

const FEMININE_NOUNS = [
  "الغزالة", "اللؤلؤة", "السحابة", "النجمة", "الفراشة", "الوردة",
  "النسمة", "الزهرة", "الجوهرة", "الشمعة", "السنبلة", "الياسمينة",
  "القطرة", "الموجة", "النخلة", "البلورة",
];

const FEMININE_ADJECTIVES = [
  "الذهبية", "الفضية", "الزرقاء", "الهادئة", "الحالمة", "الشجاعة",
  "الحكيمة", "اللطيفة", "الودودة", "الساهرة", "المشرقة", "الدافئة",
  "العميقة", "الرقيقة",
];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

// يولّد اسماً مستعاراً غير مستخدم من قبل. usedNames: مجموعة الأسماء الحالية
export function generatePseudonym(usedNames = new Set()) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const feminine = Math.random() < 0.5;
    const name = feminine
      ? `${pick(FEMININE_NOUNS)} ${pick(FEMININE_ADJECTIVES)}`
      : `${pick(MASCULINE_NOUNS)} ${pick(MASCULINE_ADJECTIVES)}`;
    if (!usedNames.has(name)) return name;
  }
  // احتياط نظري عند نفاد التركيبات (أكثر من ٥٠٠ تركيبة متاحة)
  let i = 2;
  let base = `${pick(MASCULINE_NOUNS)} ${pick(MASCULINE_ADJECTIVES)}`;
  while (usedNames.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}

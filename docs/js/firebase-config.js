// ═══════════════════════════════════════════════════════════════
//  هذا هو الملف الوحيد الذي تحتاج لتعديله!
//  الصق هنا إعدادات مشروع Firebase الخاص بك (انظر README.md)
// ═══════════════════════════════════════════════════════════════

export const firebaseConfig = {
  apiKey: "PASTE_YOUR_API_KEY",
  authDomain: "PASTE_YOUR_PROJECT.firebaseapp.com",
  databaseURL: "https://PASTE_YOUR_PROJECT-default-rtdb.firebaseio.com",
  projectId: "PASTE_YOUR_PROJECT",
  appId: "PASTE_YOUR_APP_ID",
};

// رمز الدخول الذي يكتبه المشاركون عند التسجيل (غيّره لأي كلمة تريدها)
export const JOIN_CODE = "JALSA";

// الرقم السري للوحة المنظّم (بوابة شكلية فقط — الحماية الحقيقية في قواعد Firebase)
export const ORGANIZER_PIN = "1234";

// مدة كل جولة بالدقائق، وعدد الجولات
export const ROUND_MINUTES = 20;
export const TOTAL_ROUNDS = 3;

// اسم الفعالية (يظهر في أعلى الصفحات)
export const EVENT_NAME = "جلسات";

// هل الإعدادات ما زالت فارغة؟ (تُستخدم لعرض رسالة إرشادية بدل انهيار الصفحة)
export const isConfigured = !firebaseConfig.apiKey.startsWith("PASTE_");

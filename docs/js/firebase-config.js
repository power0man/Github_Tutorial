// ═══════════════════════════════════════════════════════════════
//  هذا هو الملف الوحيد الذي تحتاج لتعديله!
//  الصق هنا إعدادات مشروع Firebase الخاص بك (انظر README.md)
// ═══════════════════════════════════════════════════════════════

export const firebaseConfig = {
  apiKey: "AIzaSyCZYM1APDQn5TtXrSEOZa8SMJudzZHFy1M",
  authDomain: "test-9801c.firebaseapp.com",
  // إن كانت قاعدة البيانات في منطقة غير أمريكا فالرابط ينتهي بـ firebasedatabase.app —
  // انسخه من أعلى صفحة Realtime Database ← Data في لوحة Firebase
  databaseURL: "https://test-9801c-default-rtdb.firebaseio.com",
  projectId: "test-9801c",
  storageBucket: "test-9801c.firebasestorage.app",
  messagingSenderId: "520734016606",
  appId: "1:520734016606:web:5ccc7726a4f2673740a0cf",
  measurementId: "G-4ZR1XPHREL",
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

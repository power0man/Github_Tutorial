// تهيئة Firebase والمصادقة المجهولة ومزامنة توقيت الخادم.
// كل الصفحات تستورد دوال Firebase من هنا حتى تبقى نسخة الـ SDK واحدة.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase,
  ref,
  onValue,
  set,
  update,
  remove,
  get,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig, isConfigured } from "./firebase-config.js";

export { ref, onValue, set, update, remove, get, serverTimestamp };

let app = null;
let db = null;
let auth = null;

if (isConfigured) {
  app = initializeApp(firebaseConfig);
  db = getDatabase(app);
  auth = getAuth(app);
}

export function eventRef(path) {
  return ref(db, path ? `event/${path}` : "event");
}

// يضمن وجود جلسة مصادقة مجهولة ويعيد uid (يبقى ثابتاً في نفس المتصفح)
export function ensureSignedIn() {
  return new Promise((resolve, reject) => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user) {
        unsub();
        resolve(user.uid);
      } else {
        signInAnonymously(auth).catch((err) => {
          unsub();
          reject(err);
        });
      }
    });
  });
}

// فرق التوقيت بين جهاز المستخدم وخادم Firebase — لمزامنة العدّاد بين الأجهزة
let serverOffset = 0;
export function watchServerOffset() {
  onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
    serverOffset = snap.val() || 0;
  });
}
export function serverNow() {
  return Date.now() + serverOffset;
}

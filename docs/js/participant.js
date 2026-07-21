// منطق صفحة المشارك: تسجيل → انتظار → جولة → استراحة → اختيار → نهاية

import {
  isConfigured,
  ROUND_MINUTES,
  EVENT_NAME,
} from "./firebase-config.js";
import { partnersOf } from "./matching.js";

// وحدة Firebase تُحمَّل ديناميكياً حتى لا تنهار الصفحة إن تعذّر الوصول للـ CDN
let fb = null;

const $ = (id) => document.getElementById(id);

const SUGGESTED_INTERESTS = [
  "قراءة", "سفر", "رياضة", "طبخ", "تصوير", "أفلام", "تقنية",
  "رسم", "قهوة", "تطوير ذات", "ريادة أعمال", "ألعاب", "شعر", "موسيقى",
];

// ─── حالة عامة ──────────────────────────────────────────────
let myUid = null;
let myData = null;          // participants/$uid
let phase = null;           // registration | round | break | picking | ended
let currentRound = 0;
let pseudonyms = {};        // uid -> pseudonym
let rounds = {};            // شجرة الجولات
let selectedInterests = new Set();
let selectedPick = null;
let savedPick = null;
let countdownTimer = null;

function showScreen(name) {
  const target = $(`screen-${name}`);
  if (target.classList.contains("active")) return; // لا تعِد تشغيل حركة الظهور
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  target.classList.add("active");
}

function showError(msg) {
  $("error-message").textContent = msg;
  showScreen("error");
}

// ─── نموذج التسجيل ──────────────────────────────────────────
function initJoinForm() {
  const grid = $("purpose-grid");
  grid.querySelectorAll(".purpose-card").forEach((card) => {
    card.addEventListener("click", () => {
      grid.querySelectorAll(".purpose-card").forEach((c) => c.classList.remove("selected"));
      card.classList.add("selected");
      card.querySelector("input").checked = true;
    });
  });

  const sugg = $("interest-suggestions");
  SUGGESTED_INTERESTS.forEach((name) => sugg.appendChild(makeChip(name)));

  $("add-interest-btn").addEventListener("click", addCustomInterest);
  $("custom-interest").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addCustomInterest();
    }
  });

  $("join-form").addEventListener("submit", onJoinSubmit);
}

function makeChip(name, preselected = false) {
  const chip = document.createElement("span");
  chip.className = "chip" + (preselected ? " selected" : "");
  chip.textContent = name;
  if (preselected) selectedInterests.add(name);
  chip.addEventListener("click", () => {
    if (selectedInterests.has(name)) {
      selectedInterests.delete(name);
      chip.classList.remove("selected");
    } else {
      selectedInterests.add(name);
      chip.classList.add("selected");
    }
  });
  return chip;
}

function addCustomInterest() {
  const input = $("custom-interest");
  const name = input.value.trim();
  if (!name || selectedInterests.has(name)) return;
  $("interest-suggestions").appendChild(makeChip(name, true));
  input.value = "";
}

async function onJoinSubmit(e) {
  e.preventDefault();
  const errBox = $("join-error");
  errBox.style.display = "none";

  const realName = $("real-name").value.trim();
  const purpose = document.querySelector('input[name="purpose"]:checked')?.value;
  if (!realName || !purpose) {
    errBox.textContent = "أكمل الاسم واختر الغرض من الحضور.";
    errBox.style.display = "flex";
    return;
  }

  $("join-submit").disabled = true;
  try {
    await fb.set(fb.eventRef(`participants/${myUid}`), {
      realName,
      purpose,
      interests: [...selectedInterests],
      status: "pending", // القواعد تمنع غير المنظّم من كتابة أي قيمة أخرى
      joinedAt: Date.now(),
    });
    // onValue على participants/$uid سيلتقط التغيير وينقلنا للانتظار
  } catch (err) {
    $("join-submit").disabled = false;
    errBox.textContent =
      "تعذّر التسجيل — قد يكون التسجيل مغلقاً الآن. تواصل مع المنظّم. (" + err.code + ")";
    errBox.style.display = "flex";
  }
}

// ─── عرض الحالة المناسبة ────────────────────────────────────
function render() {
  if (phase === null) return; // لم تصل البيانات بعد

  if (!myData) {
    // غير مسجّل بعد (أو رفضه المنظّم فحُذف تسجيله)
    if (phase === "registration") {
      $("join-submit").disabled = false;
      showScreen("join");
    } else showScreen("closed");
    return;
  }

  if (myData.status !== "approved") {
    // مسجّل لكن بانتظار موافقة المنظّم
    stopCountdown();
    showScreen("pending");
    return;
  }

  const myPseudo = pseudonyms[myUid] || null;
  $("my-pseudonym").textContent = myPseudo || "…بانتظار المنظّم";
  $("pseudo-badge").classList.toggle("waiting", !myPseudo);
  $("round-my-pseudonym").textContent = myPseudo || "—";
  $("break-my-pseudonym").textContent = myPseudo || "—";

  if (phase === "registration" || phase === "break" || !phase) {
    stopCountdown();
    if (currentRound > 0 && phase === "break") showScreen("break");
    else showScreen("lobby");
  } else if (phase === "round") {
    renderRound();
  } else if (phase === "picking") {
    stopCountdown();
    renderPickScreen();
  } else if (phase === "ended") {
    stopCountdown();
    showScreen("ended");
  } else {
    showScreen("lobby");
  }
}

// ─── شاشة الجولة ────────────────────────────────────────────
function renderRound() {
  const round = rounds[currentRound];
  const pairs = round?.pairs || {};
  let myPair = null;
  for (const pair of Object.values(pairs)) {
    if ((pair.members || []).includes(myUid)) {
      myPair = pair;
      break;
    }
  }

  $("round-title").textContent = `الجولة ${toArabicDigits(currentRound)}`;

  if (!myPair) {
    // لم يُدرج في هذه الجولة (سجّل متأخراً مثلاً)
    $("table-title").textContent = "🪑 لم يتم إدراجك في هذه الجولة";
    $("partners-list").innerHTML =
      '<p class="hint">تواصل مع المنظّم ليضيفك إلى الجولة القادمة.</p>';
  } else {
    $("table-title").textContent = `🪑 طاولة ${toArabicDigits(myPair.table)}`;
    const others = (myPair.members || []).filter((m) => m !== myUid);
    $("partners-list").innerHTML = "";
    for (const uid of others) {
      const row = document.createElement("div");
      row.className = "partner-row";
      row.innerHTML = `<div class="avatar">🎭</div><div class="p-name"></div>`;
      row.querySelector(".p-name").textContent = pseudonyms[uid] || "مشارك";
      $("partners-list").appendChild(row);
    }
    if (others.length === 0) {
      $("partners-list").innerHTML = '<p class="hint">بمفردك هذه الجولة — انتظر توجيهات المنظّم.</p>';
    }
  }

  startCountdown(round?.startedAt);
  showScreen("round");
}

function startCountdown(startedAt) {
  stopCountdown();
  const el = $("countdown");
  const total = ROUND_MINUTES * 60 * 1000;

  function tick() {
    if (!startedAt) {
      el.textContent = "--:--";
      return;
    }
    const remaining = total - (fb.serverNow() - startedAt);
    if (remaining <= 0) {
      el.textContent = "انتهى الوقت ⏰";
      el.className = "countdown done";
      return;
    }
    const mins = Math.floor(remaining / 60000);
    const secs = Math.floor((remaining % 60000) / 1000);
    el.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    el.className = "countdown" + (remaining < 3 * 60000 ? " warning" : "");
  }

  tick();
  countdownTimer = setInterval(tick, 1000);
}

function stopCountdown() {
  if (countdownTimer) clearInterval(countdownTimer);
  countdownTimer = null;
}

// ─── شاشة الاختيار النهائي ──────────────────────────────────
function renderPickScreen() {
  const partners = partnersOf(myUid, rounds);
  const list = $("pick-list");
  list.innerHTML = "";

  if (partners.length === 0) {
    list.innerHTML = '<p class="hint">لا يوجد أشخاص جلست معهم في هذه الفعالية.</p>';
    $("pick-submit").style.display = "none";
  } else {
    for (const uid of partners) {
      const opt = document.createElement("div");
      opt.className = "pick-option" + (selectedPick === uid ? " selected" : "");
      opt.innerHTML = `<div class="avatar" style="font-size:1.3rem;">🎭</div><div class="p-name"></div><span class="check">✔</span>`;
      opt.querySelector(".p-name").textContent = pseudonyms[uid] || "مشارك";
      opt.addEventListener("click", () => {
        selectedPick = uid;
        $("pick-submit").disabled = false;
        renderPickScreen();
      });
      list.appendChild(opt);
    }
    $("pick-submit").style.display = "";
    $("pick-submit").disabled = !selectedPick;
  }

  $("pick-status").textContent = savedPick
    ? `✅ تم حفظ اختيارك (${pseudonyms[savedPick] || "مشارك"}) — يمكنك تغييره ما دامت المرحلة مفتوحة.`
    : "";

  showScreen("pick");
}

async function submitPick() {
  if (!selectedPick) return;
  $("pick-submit").disabled = true;
  $("pick-error").style.display = "none";
  try {
    await fb.set(fb.eventRef(`picks/${myUid}`), selectedPick);
    savedPick = selectedPick;
    renderPickScreen();
  } catch (err) {
    $("pick-error").textContent = "تعذّر حفظ الاختيار — حاول مرة أخرى. (" + err.code + ")";
    $("pick-error").style.display = "flex";
    $("pick-submit").disabled = false;
  }
}

function toArabicDigits(n) {
  return String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);
}

// ─── نقطة البداية ───────────────────────────────────────────
async function main() {
  document.title = `${EVENT_NAME} — التسجيل في الفعالية`;
  $("event-title").textContent = EVENT_NAME;

  if (!isConfigured) {
    showScreen("config");
    return;
  }

  initJoinForm();
  $("pick-submit").addEventListener("click", submitPick);

  try {
    fb = await import("./db.js");
  } catch (err) {
    showError("تعذّر تحميل مكتبة Firebase — تحقق من اتصالك بالإنترنت ثم أعد تحميل الصفحة.");
    return;
  }

  try {
    myUid = await fb.ensureSignedIn();
  } catch (err) {
    showError("تعذّر الاتصال — تأكد من تفعيل Anonymous Authentication في Firebase. (" + err.code + ")");
    return;
  }

  fb.watchServerOffset();

  // بيانات تسجيلي (يقرؤها صاحبها فقط بحسب القواعد)
  fb.onValue(fb.eventRef(`participants/${myUid}`), (snap) => {
    myData = snap.val();
    render();
  });

  fb.onValue(fb.eventRef("phase"), (snap) => {
    phase = snap.val() || "registration";
    render();
  });

  fb.onValue(fb.eventRef("currentRound"), (snap) => {
    currentRound = snap.val() || 0;
    render();
  });

  fb.onValue(fb.eventRef("pseudonyms"), (snap) => {
    pseudonyms = snap.val() || {};
    render();
  });

  fb.onValue(fb.eventRef("rounds"), (snap) => {
    rounds = snap.val() || {};
    render();
  });

  // اختياري المحفوظ سابقاً (القواعد تسمح لصاحبه بقراءته)
  fb.get(fb.eventRef(`picks/${myUid}`))
    .then((snap) => {
      if (snap.exists()) {
        savedPick = snap.val();
        selectedPick = savedPick;
        render();
      }
    })
    .catch(() => {}); // لا مشكلة إن مُنعت القراءة
}

main();

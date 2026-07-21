// منطق لوحة المنظّم: المشاركون، الأسماء المستعارة، توزيع الجولات، العدّاد، الاختيارات

import {
  isConfigured,
  ORGANIZER_PIN,
  ROUND_MINUTES,
  TOTAL_ROUNDS,
} from "./firebase-config.js";
import { generatePseudonym } from "./pseudonyms.js";
import { matchRound, buildHistory, findRepeats } from "./matching.js";

// وحدة Firebase تُحمَّل ديناميكياً حتى لا تنهار الصفحة إن تعذّر الوصول للـ CDN
let fb = null;

const $ = (id) => document.getElementById(id);

const PURPOSE_LABEL = { vent: "فضفضة", meet: "تعارف", listen: "مستمع" };
const PHASE_LABEL = {
  registration: "التسجيل مفتوح",
  round: "جولة جارية",
  break: "استراحة",
  picking: "مرحلة الاختيار",
  ended: "انتهت الفعالية",
};

// ─── حالة عامة ──────────────────────────────────────────────
let myUid = null;
let participants = {};   // uid -> {realName, purpose, interests, joinedAt}
let pseudonyms = {};     // uid -> pseudonym
let rounds = {};         // 1..3 -> {startedAt, pairs}
let picks = {};          // uid -> pickedUid
let phase = "registration";
let currentRound = 0;
let organizerUid = null; // من config

let selectedRoundTab = 1;        // الجولة المعروضة في تبويب الجولات
let draft = null;                // مسودة توزيع الجولة المعروضة [{table, members[]}]
let draftForRound = 0;           // لأي جولة تعود المسودة
let swapSelection = null;        // {table, index} للعضو المحدد للتبديل
let countdownTimer = null;

function showScreen(name) {
  const target = $(`screen-${name}`);
  if (target.classList.contains("active")) return; // لا تعِد تشغيل حركة الظهور
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  target.classList.add("active");
}

function toArabicDigits(n) {
  return String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);
}

function label(uid) {
  const p = participants[uid];
  return p ? p.realName : "؟";
}
function pseudo(uid) {
  return pseudonyms[uid] || "بدون اسم مستعار";
}

// ─── بوابة PIN ──────────────────────────────────────────────
function initPinGate() {
  if (sessionStorage.getItem("organizerOk") === "1") {
    startDashboard();
    return;
  }
  showScreen("pin");
  $("pin-form").addEventListener("submit", (e) => {
    e.preventDefault();
    if ($("pin-input").value === ORGANIZER_PIN) {
      sessionStorage.setItem("organizerOk", "1");
      startDashboard();
    } else {
      $("pin-error").style.display = "flex";
    }
  });
}

// ─── تشغيل اللوحة ───────────────────────────────────────────
async function startDashboard() {
  showScreen("dash");
  try {
    fb = await import("./db.js");
    myUid = await fb.ensureSignedIn();
  } catch (err) {
    alert("تعذّر الاتصال بـ Firebase — تحقق من الإنترنت ومن تفعيل Anonymous Authentication، ثم أعد تحميل الصفحة.");
    return;
  }
  fb.watchServerOffset();

  fb.onValue(fb.eventRef("config/organizerUid"), (snap) => {
    organizerUid = snap.val();
    renderSetupBanner();
  });
  fb.onValue(fb.eventRef("participants"), (snap) => {
    participants = snap.val() || {};
    renderAll();
  });
  fb.onValue(fb.eventRef("pseudonyms"), (snap) => {
    pseudonyms = snap.val() || {};
    renderAll();
  });
  fb.onValue(fb.eventRef("rounds"), (snap) => {
    rounds = snap.val() || {};
    renderRoundsTab();
    renderPicksTab();
  });
  fb.onValue(fb.eventRef("picks"), (snap) => {
    picks = snap.val() || {};
    renderPicksTab();
  });
  fb.onValue(fb.eventRef("phase"), (snap) => {
    phase = snap.val() || "registration";
    $("phase-badge").textContent = PHASE_LABEL[phase] || phase;
    renderRoundsTab();
  });
  fb.onValue(fb.eventRef("currentRound"), (snap) => {
    currentRound = snap.val() || 0;
    renderRoundsTab();
  });

  initTabs();
  initButtons();
}

function renderSetupBanner() {
  const banner = $("setup-banner");
  if (organizerUid && organizerUid === myUid) {
    banner.style.display = "none";
    return;
  }
  banner.style.display = "block";
  $("my-uid-display").textContent = myUid;
}

function renderAll() {
  renderStats();
  renderParticipantsTab();
  renderRoundsTab();
  renderPicksTab();
}

// المشاركون المقبولون فقط — هم من يدخلون التوزيع والأسماء المستعارة
function approvedUids() {
  return Object.keys(participants).filter((uid) => participants[uid].status === "approved");
}

// ─── الإحصائيات ─────────────────────────────────────────────
function renderStats() {
  const all = Object.values(participants);
  const approved = all.filter((p) => p.status === "approved");
  $("stat-pending").textContent = all.length - approved.length;
  $("stat-total").textContent = approved.length;
  $("stat-vent").textContent = approved.filter((p) => p.purpose === "vent").length;
  $("stat-meet").textContent = approved.filter((p) => p.purpose === "meet").length;
  $("stat-listen").textContent = approved.filter((p) => p.purpose === "listen").length;
}

// ─── تبويب المشاركين ────────────────────────────────────────
function renderParticipantsTab() {
  const tbody = $("participants-tbody");
  tbody.innerHTML = "";
  // المنتظرون أولاً حتى لا تفوت المنظّم طلبات القبول
  const uids = Object.keys(participants).sort((a, b) => {
    const pa = participants[a].status === "approved" ? 1 : 0;
    const pb = participants[b].status === "approved" ? 1 : 0;
    return pa - pb || (participants[a].joinedAt || 0) - (participants[b].joinedAt || 0);
  });
  $("no-participants").style.display = uids.length ? "none" : "block";

  for (const uid of uids) {
    const p = participants[uid];
    const isApproved = p.status === "approved";
    const tr = document.createElement("tr");

    const tdName = document.createElement("td");
    tdName.textContent = p.realName;
    tdName.style.fontWeight = "700";

    const tdPurpose = document.createElement("td");
    tdPurpose.innerHTML = `<span class="tag ${p.purpose}">${PURPOSE_LABEL[p.purpose] || p.purpose}</span>`;

    const tdInterests = document.createElement("td");
    tdInterests.textContent = (p.interests || []).join("، ") || "—";
    tdInterests.className = "muted";
    tdInterests.style.fontSize = "0.8rem";

    const tdPseudo = document.createElement("td");
    if (isApproved) {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "pseudo-input";
      input.value = pseudonyms[uid] || "";
      input.placeholder = "اسم مستعار…";
      input.addEventListener("change", () => {
        const v = input.value.trim();
        if (v) fb.set(fb.eventRef(`pseudonyms/${uid}`), v);
        else fb.remove(fb.eventRef(`pseudonyms/${uid}`));
      });
      tdPseudo.appendChild(input);
    } else {
      tdPseudo.innerHTML = '<span class="muted">—</span>';
    }

    const tdStatus = document.createElement("td");
    tdStatus.innerHTML = isApproved
      ? '<span class="tag listen">مقبول</span>'
      : '<span class="tag" style="background:rgba(251,191,36,0.15); color:var(--amber);">بانتظار</span>';

    const tdActions = document.createElement("td");
    tdActions.style.whiteSpace = "nowrap";
    if (isApproved) {
      const genBtn = document.createElement("button");
      genBtn.className = "btn small secondary";
      genBtn.textContent = "🎲";
      genBtn.title = "توليد اسم مستعار";
      genBtn.addEventListener("click", () => {
        const used = new Set(Object.values(pseudonyms));
        fb.set(fb.eventRef(`pseudonyms/${uid}`), generatePseudonym(used)).catch(showWriteError);
      });
      tdActions.appendChild(genBtn);
    } else {
      const approveBtn = document.createElement("button");
      approveBtn.className = "btn small green";
      approveBtn.textContent = "✓ قبول";
      approveBtn.addEventListener("click", () =>
        fb.set(fb.eventRef(`participants/${uid}/status`), "approved").catch(showWriteError)
      );
      tdActions.appendChild(approveBtn);
    }
    const rejectBtn = document.createElement("button");
    rejectBtn.className = "btn small danger";
    rejectBtn.textContent = "✕";
    rejectBtn.title = isApproved ? "إزالة المشارك" : "رفض الطلب";
    rejectBtn.style.marginInlineStart = "6px";
    rejectBtn.addEventListener("click", () => {
      if (!confirm(`${isApproved ? "إزالة" : "رفض"} ${p.realName}؟ سيُحذف تسجيله${isApproved ? " واسمه المستعار" : ""}.`)) return;
      fb.update(fb.eventRef(), {
        [`participants/${uid}`]: null,
        [`pseudonyms/${uid}`]: null,
        [`picks/${uid}`]: null,
      }).catch(showWriteError);
    });
    tdActions.appendChild(rejectBtn);

    tr.append(tdName, tdPurpose, tdInterests, tdPseudo, tdStatus, tdActions);
    tbody.appendChild(tr);
  }
}

function generateAllPseudonyms() {
  const used = new Set(Object.values(pseudonyms));
  const updates = {};
  for (const uid of approvedUids()) {
    if (!pseudonyms[uid]) {
      const name = generatePseudonym(used);
      used.add(name);
      updates[`pseudonyms/${uid}`] = name;
    }
  }
  if (Object.keys(updates).length) fb.update(fb.eventRef(), updates);
}

// ─── تبويب الجولات ──────────────────────────────────────────
function renderRoundsTab() {
  // أزرار الجولات
  const tabs = $("round-tabs");
  tabs.innerHTML = "";
  for (let n = 1; n <= TOTAL_ROUNDS; n++) {
    const btn = document.createElement("button");
    const published = !!rounds[n]?.pairs;
    btn.className =
      "tab-btn" + (selectedRoundTab === n ? " active" : "") + (published ? " published" : "");
    btn.textContent = `الجولة ${toArabicDigits(n)}` + (published ? " ✓" : "");
    btn.addEventListener("click", () => {
      selectedRoundTab = n;
      draft = null;
      swapSelection = null;
      renderRoundsTab();
    });
    tabs.appendChild(btn);
  }

  // مسودة العرض: إن كانت الجولة منشورة ولا مسودة محلية، حمّلها
  if ((!draft || draftForRound !== selectedRoundTab) && rounds[selectedRoundTab]?.pairs) {
    draft = Object.values(rounds[selectedRoundTab].pairs).map((p) => ({
      table: p.table,
      members: (p.members || []).slice(),
    }));
    draft.sort((a, b) => a.table - b.table);
    draftForRound = selectedRoundTab;
  }
  if (draft && draftForRound !== selectedRoundTab) {
    draft = null;
  }

  renderDraftTables();
  renderOrgCountdown();

  const isLive = phase === "round" && currentRound === selectedRoundTab;
  $("publish-round-btn").textContent = isLive
    ? "🔄 إعادة نشر التعديلات"
    : "📢 نشر وبدء الجولة ⏱";
  $("end-round-btn").style.display = phase === "round" ? "" : "none";
}

function renderDraftTables() {
  const grid = $("tables-grid");
  grid.innerHTML = "";
  $("no-draft").style.display = draft ? "none" : "block";
  $("round-warnings").innerHTML = "";
  if (!draft) return;

  // تحذيرات التكرار (مقارنة بالجولات الأخرى غير المعروضة)
  const otherRounds = {};
  for (const [n, r] of Object.entries(rounds)) {
    if (Number(n) !== selectedRoundTab) otherRounds[n] = r;
  }
  const history = buildHistory(otherRounds);
  const repeats = findRepeats(draft, history);
  const repeatSet = new Set(repeats.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
  if (repeats.length) {
    const w = document.createElement("div");
    w.className = "notice warn";
    w.textContent = `⚠️ ${toArabicDigits(repeats.length)} ثنائية مكررة من جولات أخرى: ` +
      repeats.map(([a, b]) => `${label(a)} + ${label(b)}`).join("، ");
    $("round-warnings").appendChild(w);
  }

  // مشاركون مقبولون غير مدرجين في المسودة (قُبلوا بعد التوزيع)
  const inDraft = new Set(draft.flatMap((p) => p.members));
  const missing = approvedUids().filter((uid) => !inDraft.has(uid));
  if (missing.length) {
    const w = document.createElement("div");
    w.className = "notice warn";
    w.textContent = `⚠️ مشاركون مقبولون غير مدرجين في هذا التوزيع: ${missing.map(label).join("، ")} — أعد التوزيع التلقائي لإدراجهم.`;
    $("round-warnings").appendChild(w);
  }

  for (const pair of draft) {
    const cardEl = document.createElement("div");
    const hasWarning = pair.members.some((a) =>
      pair.members.some((b) => a !== b && repeatSet.has(`${a}|${b}`))
    );
    cardEl.className = "table-card" + (hasWarning ? " has-warning" : "");
    const h = document.createElement("h4");
    h.textContent = `🪑 طاولة ${toArabicDigits(pair.table)}` +
      (pair.members.length === 3 ? " (ثلاثي)" : pair.members.length === 1 ? " (فردي!)" : "");
    cardEl.appendChild(h);

    pair.members.forEach((uid, idx) => {
      const btn = document.createElement("button");
      const isSel = swapSelection && swapSelection.table === pair.table && swapSelection.index === idx;
      btn.className = "member-chip" + (isSel ? " selected-for-swap" : "");
      const p = participants[uid];
      btn.innerHTML = `<strong></strong> <span class="tag ${p?.purpose || ""}">${PURPOSE_LABEL[p?.purpose] || "؟"}</span><br><span class="m-pseudo"></span>`;
      btn.querySelector("strong").textContent = label(uid);
      btn.querySelector(".m-pseudo").textContent = pseudo(uid);
      btn.addEventListener("click", () => onMemberClick(pair.table, idx));
      cardEl.appendChild(btn);
    });

    grid.appendChild(cardEl);
  }
}

// تبديل عضوين بالنقر
function onMemberClick(table, index) {
  if (!swapSelection) {
    swapSelection = { table, index };
  } else if (swapSelection.table === table && swapSelection.index === index) {
    swapSelection = null;
  } else {
    const pairA = draft.find((p) => p.table === swapSelection.table);
    const pairB = draft.find((p) => p.table === table);
    const tmp = pairA.members[swapSelection.index];
    pairA.members[swapSelection.index] = pairB.members[index];
    pairB.members[index] = tmp;
    swapSelection = null;
  }
  renderDraftTables();
}

function autoMatch() {
  const people = approvedUids().map((uid) => ({
    uid,
    purpose: participants[uid].purpose,
    interests: participants[uid].interests || [],
  }));
  if (people.length < 2) {
    alert("تحتاج مشاركَين مقبولَين على الأقل للتوزيع.");
    return;
  }
  const otherRounds = {};
  for (const [n, r] of Object.entries(rounds)) {
    if (Number(n) !== selectedRoundTab) otherRounds[n] = r;
  }
  draft = matchRound(people, buildHistory(otherRounds));
  draftForRound = selectedRoundTab;
  swapSelection = null;
  renderDraftTables();
}

async function publishRound() {
  if (!draft || !draft.length) {
    alert("لا توجد مسودة توزيع — اضغط توزيع تلقائي أولاً.");
    return;
  }
  const missingPseudo = draft.flatMap((p) => p.members).filter((uid) => !pseudonyms[uid]);
  if (missingPseudo.length) {
    if (!confirm(`⚠️ ${missingPseudo.length} مشارك بدون اسم مستعار (${missingPseudo.map(label).join("، ")}). هل تريد المتابعة رغم ذلك؟`)) return;
  }

  const pairsObj = {};
  draft.forEach((p, i) => {
    pairsObj[`p${i + 1}`] = { table: p.table, members: p.members };
  });

  const alreadyLive = phase === "round" && currentRound === selectedRoundTab;
  const updates = {
    [`rounds/${selectedRoundTab}/pairs`]: pairsObj,
    phase: "round",
    currentRound: selectedRoundTab,
  };
  // لا نُعيد ضبط العدّاد عند إعادة نشر تعديل أثناء جولة جارية
  if (!alreadyLive) {
    updates[`rounds/${selectedRoundTab}/startedAt`] = fb.serverTimestamp();
  }
  await fb.update(fb.eventRef(), updates);
}

async function endRound() {
  await fb.update(fb.eventRef(), { phase: "break" });
}

function renderOrgCountdown() {
  const el = $("org-countdown");
  if (countdownTimer) clearInterval(countdownTimer);

  if (phase !== "round" || !rounds[currentRound]?.startedAt) {
    el.style.display = "none";
    return;
  }
  el.style.display = "block";
  const startedAt = rounds[currentRound].startedAt;
  const total = ROUND_MINUTES * 60 * 1000;

  function tick() {
    const remaining = total - (fb.serverNow() - startedAt);
    if (remaining <= 0) {
      el.textContent = "⏰ انتهى وقت الجولة " + toArabicDigits(currentRound);
      el.className = "countdown done mt";
      return;
    }
    const mins = Math.floor(remaining / 60000);
    const secs = Math.floor((remaining % 60000) / 1000);
    el.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    el.className = "countdown mt" + (remaining < 3 * 60000 ? " warning" : "");
  }
  tick();
  countdownTimer = setInterval(tick, 1000);
}

// ─── تبويب الاختيارات ───────────────────────────────────────
function renderPicksTab() {
  const list = $("picks-list");
  list.innerHTML = "";
  const entries = Object.entries(picks);
  if (!entries.length) {
    list.innerHTML = '<p class="hint">لا توجد اختيارات بعد.</p>';
    return;
  }
  for (const [uid, pickedUid] of entries) {
    const mutual = picks[pickedUid] === uid;
    const row = document.createElement("div");
    row.className = "pick-row" + (mutual ? " mutual" : "");
    row.innerHTML = `
      <span><strong class="a-name"></strong> <span class="muted a-pseudo"></span></span>
      <span class="arrow">اختار ←</span>
      <span><strong class="b-name"></strong> <span class="muted b-pseudo"></span></span>
      ${mutual ? '<span class="mutual-badge">💚 اختيار متبادل</span>' : ""}
    `;
    row.querySelector(".a-name").textContent = label(uid);
    row.querySelector(".a-pseudo").textContent = `(${pseudo(uid)})`;
    row.querySelector(".b-name").textContent = label(pickedUid);
    row.querySelector(".b-pseudo").textContent = `(${pseudo(pickedUid)})`;
    list.appendChild(row);
  }
}

// ─── التبويبات والأزرار ─────────────────────────────────────
function initTabs() {
  document.querySelectorAll(".tab-btn[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn[data-tab]").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      $(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });
}

function initButtons() {
  $("generate-all-btn").addEventListener("click", generateAllPseudonyms);
  $("auto-match-btn").addEventListener("click", autoMatch);
  $("publish-round-btn").addEventListener("click", () => publishRound().catch(showWriteError));
  $("end-round-btn").addEventListener("click", () => endRound().catch(showWriteError));

  $("open-picking-btn").addEventListener("click", () =>
    fb.update(fb.eventRef(), { phase: "picking" }).catch(showWriteError)
  );
  $("end-event-btn").addEventListener("click", () => {
    if (confirm("إنهاء الفعالية؟ لن يستطيع المشاركون تعديل اختياراتهم بعدها."))
      fb.update(fb.eventRef(), { phase: "ended" }).catch(showWriteError);
  });

  document.querySelectorAll("[data-phase]").forEach((btn) => {
    btn.addEventListener("click", () =>
      fb.update(fb.eventRef(), { phase: btn.dataset.phase }).catch(showWriteError)
    );
  });

  $("reset-picks-btn").addEventListener("click", () => {
    if (confirm("حذف كل اختيارات المشاركين؟")) fb.remove(fb.eventRef("picks")).catch(showWriteError);
  });
  $("reset-rounds-btn").addEventListener("click", () => {
    if (confirm("حذف كل الجولات وتوزيعاتها؟")) {
      draft = null;
      fb.remove(fb.eventRef("rounds")).catch(showWriteError);
      fb.update(fb.eventRef(), { currentRound: 0, phase: "break" }).catch(showWriteError);
    }
  });
  $("reset-all-btn").addEventListener("click", () => {
    if (confirm("⚠️ تصفير الفعالية بالكامل: حذف كل المشاركين والأسماء والجولات والاختيارات. متأكد؟") &&
        confirm("تأكيد أخير — لا يمكن التراجع!")) {
      draft = null;
      fb.update(fb.eventRef(), {
        participants: null,
        pseudonyms: null,
        rounds: null,
        picks: null,
        phase: "registration",
        currentRound: 0,
      }).catch(showWriteError);
    }
  });

  $("copy-uid-btn").addEventListener("click", () => {
    navigator.clipboard.writeText(myUid).then(() => {
      $("copy-uid-btn").textContent = "✅ تم النسخ";
      setTimeout(() => ($("copy-uid-btn").textContent = "📋 نسخ المعرّف"), 2000);
    });
  });
  $("claim-organizer-btn").addEventListener("click", () =>
    fb.set(fb.eventRef("config/organizerUid"), myUid).catch(() =>
      alert("تعذّر الاعتماد — انشر القواعد بمعرّف هذا الجهاز أولاً (أو فعّل وضع الاختبار مؤقتاً).")
    )
  );
}

function showWriteError(err) {
  alert(
    "تعذّر تنفيذ العملية — تأكد أن هذا الجهاز معتمد كمنظّم في قواعد الأمان. (" +
      (err?.code || err) + ")"
  );
}

// ─── نقطة البداية ───────────────────────────────────────────
if (!isConfigured) {
  showScreen("config");
} else {
  initPinGate();
}

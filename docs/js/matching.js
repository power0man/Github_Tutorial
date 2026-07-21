// خوارزمية توزيع المشاركين ثنائيات (مع ثلاثي عند العدد الفردي).
// دوال نقية بدون أي اعتماد على Firebase حتى يسهل اختبارها.
//
// participant = { uid, purpose: "vent"|"meet"|"listen", interests: [..] }
// history = Map(uid -> Set(uids جلس معهم في جولات سابقة))

const REPEAT_PENALTY = -100;

export function jaccard(a = [], b = []) {
  const setA = new Set(a.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const setB = new Set(b.map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  return inter / (setA.size + setB.size - inter);
}

export function pairScore(a, b, history) {
  let s;
  const p = [a.purpose, b.purpose].sort().join("+");
  if (p === "listen+vent") s = 10; // مثالي: فضفضة مع مستمع
  else if (p === "meet+meet") s = 6 + 4 * jaccard(a.interests, b.interests);
  else if (p === "listen+meet" || p === "meet+vent") s = 3;
  else if (p === "listen+listen") s = 2;
  else s = 1; // vent+vent — آخر الحلول
  if (history.get(a.uid)?.has(b.uid)) s += REPEAT_PENALTY;
  return s;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// يبني history من شجرة الجولات في قاعدة البيانات (rounds/$n/pairs/$p/members)
export function buildHistory(rounds = {}) {
  const history = new Map();
  for (const round of Object.values(rounds)) {
    for (const pair of Object.values(round?.pairs || {})) {
      const members = pair.members || [];
      for (const m of members) {
        if (!history.has(m)) history.set(m, new Set());
        for (const other of members) {
          if (other !== m) history.get(m).add(other);
        }
      }
    }
  }
  return history;
}

// greedy عشوائي مع عدة إعادات — يعيد أفضل توزيع وجده
// النتيجة: [{ table: 1, members: [uid, uid] }, ...]
export function matchRound(people, history = new Map(), restarts = 300) {
  if (people.length < 2) {
    return people.length === 1 ? [{ table: 1, members: [people[0].uid] }] : [];
  }

  const byUid = new Map(people.map((p) => [p.uid, p]));
  let best = null;

  for (let r = 0; r < restarts; r++) {
    const order = shuffle(people);
    const candidates = [];
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        candidates.push({
          a: order[i].uid,
          b: order[j].uid,
          score: pairScore(order[i], order[j], history),
          tiebreak: Math.random(),
        });
      }
    }
    candidates.sort((x, y) => y.score - x.score || y.tiebreak - x.tiebreak);

    const unmatched = new Set(order.map((p) => p.uid));
    const pairs = [];
    let total = 0;
    for (const c of candidates) {
      if (unmatched.has(c.a) && unmatched.has(c.b)) {
        pairs.push({ members: [c.a, c.b], score: c.score });
        unmatched.delete(c.a);
        unmatched.delete(c.b);
      }
    }
    total = pairs.reduce((s, p) => s + p.score, 0);

    // العدد الفردي: إلحاق المتبقي بأفضل ثنائي ليصير ثلاثياً
    if (unmatched.size === 1) {
      const leftover = byUid.get([...unmatched][0]);
      let bestPair = null;
      let bestAttach = -Infinity;
      for (const pair of pairs) {
        const attach = Math.min(
          ...pair.members.map((m) => pairScore(leftover, byUid.get(m), history))
        );
        if (attach > bestAttach) {
          bestAttach = attach;
          bestPair = pair;
        }
      }
      if (bestPair) {
        bestPair.members.push(leftover.uid);
        total += bestAttach;
      } else {
        pairs.push({ members: [leftover.uid], score: 0 });
      }
    }

    if (!best || total > best.total) best = { pairs, total };
  }

  return best.pairs.map((p, i) => ({ table: i + 1, members: p.members }));
}

// يحسب الثنائيات المكررة في توزيع معيّن (لعرض تحذير للمنظّم)
export function findRepeats(pairs, history) {
  const repeats = [];
  for (const pair of pairs) {
    const m = pair.members;
    for (let i = 0; i < m.length; i++) {
      for (let j = i + 1; j < m.length; j++) {
        if (history.get(m[i])?.has(m[j])) repeats.push([m[i], m[j]]);
      }
    }
  }
  return repeats;
}

// شركاء شخص معيّن عبر كل الجولات (لشاشة الاختيار النهائي)
export function partnersOf(uid, rounds = {}) {
  const partners = new Set();
  for (const round of Object.values(rounds)) {
    for (const pair of Object.values(round?.pairs || {})) {
      const members = pair.members || [];
      if (members.includes(uid)) {
        for (const m of members) if (m !== uid) partners.add(m);
      }
    }
  }
  return [...partners];
}

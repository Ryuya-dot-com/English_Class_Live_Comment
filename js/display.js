// コメント表示ロジック（全機能統合）

const params = new URLSearchParams(window.location.search);
const roomCode = params.get("room");
if (!roomCode) { window.location.href = "index.html"; }

document.getElementById("roomCodeDisplay").textContent = roomCode;
document.getElementById("waitingCode").textContent = roomCode;

(async function initDisplayPage() {
const appConnection = await ConnectionLimit.registerAppConnection("display", roomCode);
if (!appConnection.allowed) {
  alert(appConnection.message);
  window.location.href = "index.html";
  return;
}

// QRコード
const postUrl = `${window.location.origin}/post.html?room=${roomCode}`;
const qrImg = document.createElement("img");
qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(postUrl)}&size=200x200&margin=0`;
qrImg.alt = "QR Code";
document.getElementById("qrCode").appendChild(qrImg);

// DOM
const flowContainer = document.getElementById("flowContainer");
const chatContainer = document.getElementById("chatContainer");
const chatList = document.getElementById("chatList");
const waitingScreen = document.getElementById("waitingScreen");
const flowModeBtn = document.getElementById("flowModeBtn");
const chatModeBtn = document.getElementById("chatModeBtn");
const fullscreenBtn = document.getElementById("fullscreenBtn");
const dashboardBtn = document.getElementById("dashboardBtn");
const dashboardPanel = document.getElementById("dashboardPanel");
const dashboardClose = document.getElementById("dashboardClose");
const pauseToggle = document.getElementById("pauseToggle");
const clearCommentsBtn = document.getElementById("clearCommentsBtn");
const closeRoomBtn = document.getElementById("closeRoomBtn");
const participantBadge = document.getElementById("participantBadge");
const commentCounter = document.getElementById("commentCounter");
const dashCommentList = document.getElementById("dashCommentList");
const activityEndBtn = document.getElementById("activityEndBtn");
const activityTabs = document.getElementById("activityTabs");
const classTimerEl = document.getElementById("classTimer");
const understandingDisplay = document.getElementById("understandingDisplay");
const understandingFill = document.getElementById("understandingFill");
const understandingPct = document.getElementById("understandingPct");
const exportCsvBtn = document.getElementById("exportCsvBtn");

// 表示エリア
const pollResults = document.getElementById("pollResults");
const pollResultsQuestion = document.getElementById("pollResultsQuestion");
const pollResultsBars = document.getElementById("pollResultsBars");
const wordcloudDisplay = document.getElementById("wordcloudDisplay");
const qaDisplay = document.getElementById("qaDisplay");
const scaleDisplay = document.getElementById("scaleDisplay");
const quizDisplay = document.getElementById("quizDisplay");
const stickyDisplay = document.getElementById("stickyDisplay");
const peerDisplay = document.getElementById("peerDisplay");
const peerShowResultsBtn = document.getElementById("peerShowResultsBtn");
const peerExportBtn = document.getElementById("peerExportBtn");
const roleplayDisplay = document.getElementById("roleplayDisplay");
const groupDisplay = document.getElementById("groupDisplay");
const peerEditDisplay = document.getElementById("peerEditDisplay");
const speedQuizDisplay = document.getElementById("speedQuizDisplay");
const speedQuizNextBtn = document.getElementById("speedQuizNextBtn");

// 状態
let currentMode = "flow";
const MAX_CHAT_MESSAGES = 50;
const FLOW_DURATION_MS = 8000;
const FLOW_LANES = 12;
const laneLastUsed = new Array(FLOW_LANES).fill(0);
let totalComments = 0;
const chatElements = new Map();
let quizTimerInterval = null;
let classTimerInterval = null;
let roomCreatedAt = null;

// ルーム作成時刻を取得
db.ref(`rooms/${roomCode}/createdAt`).once("value", (s) => { roomCreatedAt = s.val(); });

// ========================================
// 参加人数
// ========================================
db.ref(`rooms/${roomCode}/participants`).on("value", (s) => {
  const count = s.numChildren();
  participantBadge.textContent = `${count}人参加中`;
  const wp = document.getElementById("waitingParticipants");
  if (wp) wp.textContent = count;
});

// ========================================
// モード切替
// ========================================
function setMode(mode) {
  currentMode = mode;
  flowContainer.classList.toggle("hidden", mode !== "flow");
  chatContainer.classList.toggle("hidden", mode !== "chat");
  flowModeBtn.classList.toggle("active", mode === "flow");
  chatModeBtn.classList.toggle("active", mode === "chat");
  db.ref(`rooms/${roomCode}/settings/mode`).set(mode);
}
flowModeBtn.addEventListener("click", () => setMode("flow"));
chatModeBtn.addEventListener("click", () => setMode("chat"));

// ========================================
// フルスクリーン
// ========================================
fullscreenBtn.addEventListener("click", () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen();
  else document.exitFullscreen();
});
document.addEventListener("fullscreenchange", () => {
  fullscreenBtn.textContent = document.fullscreenElement ? "全画面解除" : "全画面";
});

// ========================================
// ダッシュボード（PIN認証付き・ハッシュ比較）
// ========================================
async function hashPin(pin) {
  const data = new TextEncoder().encode(pin);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

let isAdminAuthenticated = !!sessionStorage.getItem(`pin_${roomCode}`);

dashboardBtn.addEventListener("click", async () => {
  if (!isAdminAuthenticated) {
    const enteredPin = prompt("管理PINを入力してください:");
    if (!enteredPin) return;
    const enteredHash = await hashPin(enteredPin);
    const snap = await db.ref(`rooms/${roomCode}/adminPinHash`).once("value");
    if (snap.val() !== enteredHash) {
      alert("PINが正しくありません。");
      return;
    }
    isAdminAuthenticated = true;
    sessionStorage.setItem(`pin_${roomCode}`, enteredHash);
  }
  dashboardPanel.classList.toggle("open");
});
dashboardClose.addEventListener("click", () => dashboardPanel.classList.remove("open"));

let isPaused = false;
pauseToggle.addEventListener("click", () => {
  isPaused = !isPaused;
  pauseToggle.classList.toggle("active", !isPaused);
  db.ref(`rooms/${roomCode}/settings/paused`).set(isPaused);
});
db.ref(`rooms/${roomCode}/settings/paused`).on("value", (s) => {
  isPaused = s.val() === true;
  pauseToggle.classList.toggle("active", !isPaused);
});

clearCommentsBtn.addEventListener("click", async () => {
  if (!confirm("全てのコメントを削除しますか？")) return;
  await db.ref(`rooms/${roomCode}/comments`).remove();
  await db.ref(`rooms/${roomCode}/stamps`).remove();
  totalComments = 0; commentCounter.textContent = ""; dashCommentList.innerHTML = "";
});

closeRoomBtn.addEventListener("click", async () => {
  if (!confirm("ルームを終了しますか？")) return;
  await db.ref(`rooms/${roomCode}/settings/closed`).set(true);
});

// ========================================
// 理解度メーター（教員トグル）
// ========================================
const understandingToggle = document.getElementById("understandingToggle");
understandingToggle.addEventListener("click", () => {
  const active = !understandingToggle.classList.contains("active");
  understandingToggle.classList.toggle("active", active);
  db.ref(`rooms/${roomCode}/settings/understandingEnabled`).set(active);
});
db.ref(`rooms/${roomCode}/settings/understandingEnabled`).on("value", (s) => {
  const enabled = s.val() === true;
  understandingToggle.classList.toggle("active", enabled);
  understandingDisplay.classList.toggle("hidden", !enabled);
});
db.ref(`rooms/${roomCode}/understanding`).on("value", (s) => {
  const data = s.val() || {};
  const vals = Object.values(data);
  if (vals.length === 0) return;
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  understandingFill.style.width = `${avg}%`;
  const hue = (avg / 100) * 120;
  understandingFill.style.background = `hsl(${hue}, 70%, 50%)`;
  understandingPct.textContent = `${Math.round(avg)}%`;
});

// ========================================
// ニックネーム表示トグル
// ========================================
const nicknameToggle = document.getElementById("nicknameToggle");
nicknameToggle.addEventListener("click", () => {
  const active = !nicknameToggle.classList.contains("active");
  nicknameToggle.classList.toggle("active", active);
  db.ref(`rooms/${roomCode}/settings/nicknameEnabled`).set(active);
});
db.ref(`rooms/${roomCode}/settings/nicknameEnabled`).on("value", (s) => {
  nicknameToggle.classList.toggle("active", s.val() === true);
});

// ========================================
// 授業タイマー
// ========================================
const timerStartBtn = document.getElementById("timerStartBtn");
const timerStopBtn = document.getElementById("timerStopBtn");
const timerMinutesInput = document.getElementById("timerMinutes");

timerStartBtn.addEventListener("click", () => {
  const m = parseInt(timerMinutesInput.value);
  if (!m || m < 1) return;
  const endAt = Date.now() + m * 60 * 1000;
  db.ref(`rooms/${roomCode}/timer`).set({ endAt });
});
timerStopBtn.addEventListener("click", () => {
  db.ref(`rooms/${roomCode}/timer`).remove();
});

db.ref(`rooms/${roomCode}/timer`).on("value", (s) => {
  if (classTimerInterval) { clearInterval(classTimerInterval); classTimerInterval = null; }
  const timer = s.val();
  if (!timer || !timer.endAt) {
    classTimerEl.classList.add("hidden");
    timerStartBtn.style.display = ""; timerStopBtn.style.display = "none";
    return;
  }
  timerStartBtn.style.display = "none"; timerStopBtn.style.display = "";
  classTimerEl.classList.remove("hidden");

  function updateTimer() {
    const rem = Math.max(0, Math.floor((timer.endAt - Date.now()) / 1000));
    const min = Math.floor(rem / 60);
    const sec = rem % 60;
    classTimerEl.textContent = `${min}:${String(sec).padStart(2, "0")}`;
    classTimerEl.classList.toggle("warning", rem <= 60 && rem > 0);
    if (rem <= 0) { classTimerEl.textContent = "終了"; clearInterval(classTimerInterval); }
  }
  updateTimer();
  classTimerInterval = setInterval(updateTimer, 1000);
});

// ========================================
// テンプレート
// ========================================
document.querySelector(".template-row").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tpl]");
  if (!btn) return;
  const tpl = btn.dataset.tpl;
  const templates = {
    review: { type: "qa", topic: "授業の振り返り（良かった点・改善点・質問など）" },
    understand: { type: "scale", question: "今日の内容は理解できましたか？" },
    brainstorm: { type: "wordcloud", question: "今日のキーワードを自由に入力してください" },
    question: { type: "qa", topic: "質問・疑問を自由に投稿してください" },
  };
  const t = templates[tpl];
  if (!t) return;
  // タブ切替
  activityTabs.querySelectorAll(".activity-type-tab").forEach((tab) => tab.classList.remove("active"));
  activityTabs.querySelector(`[data-type="${t.type}"]`).classList.add("active");
  document.querySelectorAll(".activity-form").forEach((f) => f.classList.remove("active"));
  document.getElementById(`form-${t.type}`).classList.add("active");
  // フォーム入力
  if (t.type === "qa") document.getElementById("qaTopicInput").value = t.topic;
  if (t.type === "scale") document.getElementById("scaleQuestionInput").value = t.question;
  if (t.type === "wordcloud") document.getElementById("wcQuestionInput").value = t.question;
});

// ========================================
// CSVエクスポート
// ========================================
const allComments = [];

// CSV安全エスケープ（カンマ・改行・ダブルクォート対応）
function csvField(val) {
  const s = String(val == null ? "" : val);
  return `"${s.replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
}

// ファイル名安全化
function safeFilename(name) {
  return (name || "export").replace(/[\/\\:*?"<>|]/g, "_");
}

exportCsvBtn.addEventListener("click", () => {
  if (allComments.length === 0) { alert("コメントがありません。"); return; }
  const header = `"timestamp","elapsed","nickname","text","replyTo"\n`;
  const rows = allComments.map((c) => {
    const t = new Date(c.timestamp);
    const ts = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")} ${String(t.getHours()).padStart(2,"0")}:${String(t.getMinutes()).padStart(2,"0")}:${String(t.getSeconds()).padStart(2,"0")}`;
    const elapsed = roomCreatedAt ? `${Math.floor((c.timestamp - roomCreatedAt) / 60000)}分` : "N/A";
    return [ts, elapsed, c.nickname || "", c.text || "", c.replyTo || ""].map(csvField).join(",");
  });
  const csv = "\uFEFF" + header + rows.join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `room-${roomCode}-comments.csv`;
  a.click();
});

// ========================================
// アクティビティタブ切替
// ========================================
activityTabs.addEventListener("click", (e) => {
  const tab = e.target.closest(".activity-type-tab");
  if (!tab) return;
  activityTabs.querySelectorAll(".activity-type-tab").forEach((t) => t.classList.remove("active"));
  tab.classList.add("active");
  document.querySelectorAll(".activity-form").forEach((f) => f.classList.remove("active"));
  const form = document.getElementById(`form-${tab.dataset.type}`);
  if (form) form.classList.add("active");
});

// ========================================
// アクティビティ共通
// ========================================
function hideAllActivityDisplays() {
  [pollResults, wordcloudDisplay, qaDisplay, scaleDisplay, quizDisplay, stickyDisplay, peerDisplay, roleplayDisplay, groupDisplay, peerEditDisplay, speedQuizDisplay].forEach((el) => el.classList.add("hidden"));
  peerShowResultsBtn.classList.add("hidden"); peerExportBtn.classList.add("hidden"); speedQuizNextBtn.classList.add("hidden");
  if (quizTimerInterval) { clearInterval(quizTimerInterval); quizTimerInterval = null; }
}
function showActivityForms() {
  document.querySelectorAll(".activity-form").forEach((f) => f.style.display = "");
  activityTabs.style.display = ""; activityEndBtn.classList.add("hidden");
}
function hideActivityForms() {
  document.querySelectorAll(".activity-form").forEach((f) => f.style.display = "none");
  activityTabs.style.display = "none"; activityEndBtn.classList.remove("hidden");
}
activityEndBtn.addEventListener("click", async () => {
  await db.ref(`rooms/${roomCode}/activity`).remove();
  hideAllActivityDisplays(); showActivityForms();
});

// アクティビティ開始ボタン
document.getElementById("pollStartBtn").addEventListener("click", async () => {
  const q = document.getElementById("pollQuestionInput").value.trim();
  const opts = ["pollOption1","pollOption2","pollOption3","pollOption4"].map((id)=>document.getElementById(id).value.trim()).filter(Boolean);
  if (!q || opts.length < 2) { alert("質問と2つ以上の選択肢を入力してください。"); return; }
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"poll", active:true, question:q, options:opts, votes:{} });
});
document.getElementById("wcStartBtn").addEventListener("click", async () => {
  const q = document.getElementById("wcQuestionInput").value.trim();
  if (!q) { alert("テーマを入力してください。"); return; }
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"wordcloud", active:true, question:q });
});
document.getElementById("qaStartBtn").addEventListener("click", async () => {
  const t = document.getElementById("qaTopicInput").value.trim() || "質問を受け付けます";
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"qa", active:true, topic:t });
});
document.getElementById("scaleStartBtn").addEventListener("click", async () => {
  const q = document.getElementById("scaleQuestionInput").value.trim();
  if (!q) { alert("質問を入力してください。"); return; }
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"scale", active:true, question:q });
});
document.getElementById("quizStartBtn").addEventListener("click", async () => {
  const q = document.getElementById("quizQuestionInput").value.trim();
  const opts = ["quizOpt1","quizOpt2","quizOpt3","quizOpt4"].map((id)=>document.getElementById(id).value.trim()).filter(Boolean);
  const ci = parseInt(document.getElementById("quizCorrect").value) - 1;
  if (!q || opts.length < 2 || isNaN(ci) || ci < 0 || ci >= opts.length) { alert("正しく入力してください。"); return; }
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"quiz", active:true, question:q, options:opts, correctIndex:ci, startedAt:firebase.database.ServerValue.TIMESTAMP, timeLimit:30 });
});
document.getElementById("stickyStartBtn").addEventListener("click", async () => {
  const t = document.getElementById("stickyTopicInput").value.trim() || "自由に付箋を貼ってください";
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"sticky", active:true, topic:t });
});

// ロールプレイ: 役割エディタ + 開始
const ROLE_COLORS = ["#ef4444","#3b82f6","#22c55e","#f59e0b","#8b5cf6","#ec4899","#14b8a6","#f97316"];
const roleEditor = document.getElementById("roleEditor");
document.getElementById("addRoleBtn").addEventListener("click", () => {
  const idx = roleEditor.children.length;
  const c = ROLE_COLORS[idx % ROLE_COLORS.length];
  const row = document.createElement("div"); row.className = "role-editor-row";
  row.innerHTML = `<input type="text" placeholder="役割名"><span class="role-color-dot selected" data-color="${c}" style="background:${c};"></span><button class="criteria-remove">✕</button>`;
  roleEditor.appendChild(row);
});
roleEditor.addEventListener("click", (e) => {
  if (!e.target.closest(".criteria-remove")) return;
  if (roleEditor.children.length <= 2) return;
  e.target.closest(".role-editor-row").remove();
});
document.getElementById("roleplayStartBtn").addEventListener("click", async () => {
  const topic = document.getElementById("roleplayTopicInput").value.trim();
  if (!topic) { alert("トピックを入力してください。"); return; }
  const roles = [...roleEditor.querySelectorAll(".role-editor-row")].map((row) => ({
    name: row.querySelector("input").value.trim() || "役割",
    color: row.querySelector(".role-color-dot").dataset.color || "#888",
  }));
  if (roles.length < 2) { alert("2つ以上の役割を設定してください。"); return; }
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"roleplay", active:true, topic, roles });
});

// グループ: 開始
document.getElementById("groupStartBtn").addEventListener("click", async () => {
  const raw = document.getElementById("groupNamesInput").value.trim();
  const groups = raw.split(/[,、]/).map((s) => s.trim()).filter(Boolean);
  if (groups.length < 2) { alert("2つ以上のグループを入力してください。"); return; }
  const groupColors = {};
  groups.forEach((g, i) => { groupColors[g] = ROLE_COLORS[i % ROLE_COLORS.length]; });
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"group", active:true, groups, groupColors });
});

// 相互添削: 開始
document.getElementById("peerEditStartBtn").addEventListener("click", async () => {
  const prompt = document.getElementById("peerEditPromptInput").value.trim();
  if (!prompt) { alert("テーマを入力してください。"); return; }
  await db.ref(`rooms/${roomCode}/activity`).set({ type:"peer-edit", active:true, prompt });
});

// 早押しクイズ: 問題エディタ + 開始
const sqEditor = document.getElementById("sqQuestionEditor");
document.getElementById("addSqQuestionBtn").addEventListener("click", () => {
  const n = sqEditor.children.length + 1;
  const block = document.createElement("div"); block.className = "sq-question-block";
  block.innerHTML = `<div class="sq-label">第${n}問</div><input type="text" class="sq-q" placeholder="問題文"><input type="text" class="sq-a" placeholder="選択肢A"><input type="text" class="sq-b" placeholder="選択肢B"><input type="text" class="sq-c" placeholder="選択肢C（任意）"><input type="text" class="sq-d" placeholder="選択肢D（任意）"><input type="text" class="sq-correct" placeholder="正解番号（1〜4）">`;
  sqEditor.appendChild(block);
});
document.getElementById("speedQuizStartBtn").addEventListener("click", async () => {
  const blocks = sqEditor.querySelectorAll(".sq-question-block");
  const questions = [];
  for (const block of blocks) {
    const q = block.querySelector(".sq-q").value.trim();
    const opts = [block.querySelector(".sq-a"), block.querySelector(".sq-b"), block.querySelector(".sq-c"), block.querySelector(".sq-d")]
      .map((el) => el.value.trim()).filter(Boolean);
    const ci = parseInt(block.querySelector(".sq-correct").value) - 1;
    if (!q || opts.length < 2 || isNaN(ci) || ci < 0 || ci >= opts.length) continue;
    questions.push({ question: q, options: opts, correctIndex: ci });
  }
  if (questions.length === 0) { alert("有効な問題を1つ以上入力してください。"); return; }
  const tl = parseInt(document.getElementById("sqTimeLimit").value) || 15;
  await db.ref(`rooms/${roomCode}/activity`).set({
    type: "speed-quiz", active: true, questions, currentRound: 0,
    roundState: "answering", roundStartedAt: firebase.database.ServerValue.TIMESTAMP, timeLimit: tl,
  });
});

// 早押しクイズ: 次の問題
speedQuizNextBtn.addEventListener("click", async () => {
  const snap = await db.ref(`rooms/${roomCode}/activity`).once("value");
  const act = snap.val();
  if (!act || act.type !== "speed-quiz") return;

  // 現在のラウンドのスコア計算
  const currentQ = act.questions[act.currentRound];
  const answers = act.answers || {};
  const scores = act.scores || {};
  const pointTable = [10, 8, 6, 5, 4, 3, 2];
  const correct = Object.entries(answers)
    .filter(([, d]) => d.answer === currentQ.correctIndex)
    .sort((a, b) => a[1].answeredAt - b[1].answeredAt);

  correct.forEach(([sid, d], i) => {
    const pts = i < pointTable.length ? pointTable[i] : 1;
    if (!scores[sid]) scores[sid] = { name: d.name, total: 0, rounds: [] };
    scores[sid].total += pts;
    scores[sid].rounds.push(pts);
  });
  // 不正解者のスコアも記録
  Object.entries(answers).forEach(([sid, d]) => {
    if (d.answer !== currentQ.correctIndex) {
      if (!scores[sid]) scores[sid] = { name: d.name, total: 0, rounds: [] };
      scores[sid].rounds.push(0);
    }
  });

  const nextRound = act.currentRound + 1;
  if (nextRound >= act.questions.length) {
    await db.ref(`rooms/${roomCode}/activity`).update({ roundState: "final", scores, answers: null });
  } else {
    await db.ref(`rooms/${roomCode}/activity`).update({
      currentRound: nextRound, roundState: "answering",
      roundStartedAt: firebase.database.ServerValue.TIMESTAMP,
      answers: null, scores,
    });
  }
});

// ピア評価: 項目エディタ
const criteriaEditor = document.getElementById("criteriaEditor");
document.getElementById("addCriteriaBtn").addEventListener("click", () => {
  const row = document.createElement("div"); row.className = "criteria-row";
  row.innerHTML = `<input type="text" placeholder="項目名"><select><option>3</option><option>4</option><option selected>5</option><option>10</option></select><button class="criteria-remove">✕</button>`;
  criteriaEditor.appendChild(row);
});
criteriaEditor.addEventListener("click", (e) => {
  if (!e.target.closest(".criteria-remove")) return;
  if (criteriaEditor.children.length <= 1) return;
  e.target.closest(".criteria-row").remove();
});

// ピア評価: 開始
document.getElementById("peerStartBtn").addEventListener("click", async () => {
  const presenter = document.getElementById("peerPresenterInput").value.trim();
  if (!presenter) { alert("発表者名を入力してください。"); return; }
  const criteria = [...criteriaEditor.querySelectorAll(".criteria-row")].map((row) => ({
    name: row.querySelector("input").value.trim() || "項目",
    max: parseInt(row.querySelector("select").value) || 5,
  })).filter((c) => c.name);
  if (criteria.length === 0) { alert("評価項目を1つ以上設定してください。"); return; }
  await db.ref(`rooms/${roomCode}/activity`).set({
    type: "peer-feedback", active: true, presenter, criteria, showResults: false,
  });
});

// ピア評価: 結果公開
peerShowResultsBtn.addEventListener("click", async () => {
  await db.ref(`rooms/${roomCode}/activity/showResults`).set(true);
});

// ピア評価: CSV出力
peerExportBtn.addEventListener("click", async () => {
  const snap = await db.ref(`rooms/${roomCode}/activity`).once("value");
  const act = snap.val();
  if (!act || act.type !== "peer-feedback") return;
  const evals = act.evaluations || {};
  const criteria = act.criteria || [];
  const header = [csvField("発表者"), csvField("評価者"), ...criteria.map((c) => csvField(c.name)), csvField("コメント")].join(",") + "\n";
  const rows = Object.values(evals).map((ev) => {
    const ratings = criteria.map((_, i) => (ev.ratings && ev.ratings[i]) || "");
    return [csvField(act.presenter), csvField(ev.name), ...ratings, csvField(ev.comment || "")].join(",");
  });
  const csv = "\uFEFF" + header + rows.join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = `peer-feedback-${safeFilename(act.presenter)}-${roomCode}.csv`; a.click();
});

// ========================================
// アクティビティ表示
// ========================================
db.ref(`rooms/${roomCode}/activity`).on("value", (s) => {
  const act = s.val();
  hideAllActivityDisplays();
  if (!act || !act.active) { showActivityForms(); return; }
  hideActivityForms();
  if (act.type === "poll") renderPoll(act);
  else if (act.type === "wordcloud") renderWordcloud(act);
  else if (act.type === "qa") renderQA(act);
  else if (act.type === "scale") renderScale(act);
  else if (act.type === "quiz") renderQuiz(act);
  else if (act.type === "sticky") renderSticky(act);
  else if (act.type === "peer-feedback") renderPeerFeedback(act);
  else if (act.type === "roleplay") renderRoleplay(act);
  else if (act.type === "group") renderGroup(act);
  else if (act.type === "peer-edit") renderPeerEdit(act);
  else if (act.type === "speed-quiz") renderSpeedQuiz(act);
});

function renderPoll(act) {
  const votes = act.votes || {}; const options = act.options || [];
  const vc = new Array(options.length).fill(0);
  Object.values(votes).forEach((v)=>{ if(v>=0&&v<options.length) vc[v]++; });
  if (Object.keys(votes).length === 0) return;
  pollResults.classList.remove("hidden");
  pollResultsQuestion.textContent = act.question;
  pollResultsBars.innerHTML = "";
  const mx = Math.max(...vc, 1);
  options.forEach((o,i)=>{
    const r = document.createElement("div"); r.className = "poll-result-row";
    r.innerHTML = `<span class="poll-result-label">${escapeHtml(o)}</span><div class="poll-result-bar-bg"><div class="poll-result-bar-fill" style="width:${(vc[i]/mx)*100}%"></div></div><span class="poll-result-count">${vc[i]}</span>`;
    pollResultsBars.appendChild(r);
  });
}

function renderWordcloud(act) {
  const words = act.words || {}; const freq = {};
  Object.values(words).forEach((w)=>{ const t=(w.text||"").trim().toLowerCase(); if(t) freq[t]=(freq[t]||0)+1; });
  if (!Object.keys(freq).length) return;
  wordcloudDisplay.classList.remove("hidden"); wordcloudDisplay.innerHTML = "";
  const mx = Math.max(...Object.values(freq));
  const colors = ["#818cf8","#a78bfa","#c084fc","#f472b6","#fb923c","#34d399","#38bdf8","#fbbf24"];
  let ci = 0;
  Object.entries(freq).sort((a,b)=>b[1]-a[1]).forEach(([w,c])=>{
    const span = document.createElement("span"); span.className = "wordcloud-word";
    span.textContent = w; span.style.fontSize = `${16+(c/mx)*48}px`;
    span.style.color = colors[ci++%colors.length]; wordcloudDisplay.appendChild(span);
  });
}

function renderQA(act) {
  const qs = act.questions || {}; qaDisplay.classList.remove("hidden"); qaDisplay.innerHTML = "";
  Object.entries(qs).map(([k,v])=>({ key:k, text:v.text, up:v.upvotes?Object.keys(v.upvotes).length:0 }))
    .sort((a,b)=>b.up-a.up).forEach((q)=>{
      const el = document.createElement("div"); el.className = "qa-display-item";
      el.innerHTML = `<div class="qa-display-votes">${q.up}</div><div class="qa-display-text">${escapeHtml(q.text)}</div>`;
      qaDisplay.appendChild(el);
    });
}

function renderScale(act) {
  const ratings = act.ratings || {}; const counts = [0,0,0,0,0]; let sum=0, total=0;
  Object.values(ratings).forEach((v)=>{ if(v>=1&&v<=5){ counts[v-1]++; sum+=v; total++; }});
  scaleDisplay.classList.remove("hidden");
  document.getElementById("scaleDisplayQuestion").textContent = act.question;
  const sb = document.getElementById("scaleBars"); sb.innerHTML = "";
  const mc = Math.max(...counts, 1);
  for(let i=0;i<5;i++){
    const col = document.createElement("div"); col.className = "scale-bar-col";
    col.innerHTML = `<div class="scale-bar-count">${counts[i]}</div><div class="scale-bar-fill" style="height:${(counts[i]/mc)*120}px"></div><div class="scale-bar-label">${i+1}</div>`;
    sb.appendChild(col);
  }
  document.getElementById("scaleAvg").innerHTML = `平均<span>${total>0?(sum/total).toFixed(1):"-"}</span>`;
}

function renderQuiz(act) {
  quizDisplay.classList.remove("hidden");
  const opts = act.options||[]; const answers = act.answers||{};
  const elapsed = Math.floor((Date.now()-act.startedAt)/1000);
  const rem = Math.max(0,(act.timeLimit||30)-elapsed); const ended = rem<=0;
  document.getElementById("quizDisplayQuestion").textContent = act.question;
  document.getElementById("quizDisplayTimer").textContent = ended?"終了":rem;
  const oc = document.getElementById("quizDisplayOptions"); oc.innerHTML = "";
  const cc = ["quiz-option-a","quiz-option-b","quiz-option-c","quiz-option-d"];
  opts.forEach((o,i)=>{
    const el = document.createElement("div"); el.className = `quiz-display-option ${cc[i]||""}`;
    if(ended&&i===act.correctIndex) el.classList.add("correct-answer"); el.textContent = o; oc.appendChild(el);
  });
  const total = Object.keys(answers).length;
  if(ended){
    const correct = Object.values(answers).filter((a)=>a===act.correctIndex).length;
    document.getElementById("quizDisplayStats").textContent = `${total}人回答 / 正答率 ${total>0?Math.round((correct/total)*100):0}%`;
  } else {
    document.getElementById("quizDisplayStats").textContent = `${total}人が回答済み`;
    if(!quizTimerInterval){
      quizTimerInterval = setInterval(()=>{
        const r = Math.max(0,(act.timeLimit||30)-Math.floor((Date.now()-act.startedAt)/1000));
        document.getElementById("quizDisplayTimer").textContent = r>0?r:"終了";
        if(r<=0) clearInterval(quizTimerInterval);
      }, 1000);
    }
  }
}

function renderSticky(act) {
  const notes = act.notes || {};
  stickyDisplay.classList.remove("hidden"); stickyDisplay.innerHTML = "";
  Object.values(notes).forEach((n) => {
    const el = document.createElement("div"); el.className = "sticky-note";
    el.style.background = n.color || "#fef08a";
    el.textContent = n.text; stickyDisplay.appendChild(el);
  });
}

function renderPeerFeedback(act) {
  const evals = act.evaluations || {};
  const criteria = act.criteria || [];
  const total = Object.keys(evals).length;

  // ダッシュボードボタン表示
  peerShowResultsBtn.classList.remove("hidden");
  peerExportBtn.classList.remove("hidden");

  // 結果が公開されているか、教員側（ダッシュボード開いてる）なら表示
  const dashOpen = dashboardPanel.classList.contains("open");
  if (!act.showResults && !dashOpen && total === 0) return;
  if (!act.showResults && !dashOpen) return;

  peerDisplay.classList.remove("hidden");
  document.getElementById("peerDisplayPresenter").textContent = act.presenter;

  const criteriaContainer = document.getElementById("peerDisplayCriteria");
  criteriaContainer.innerHTML = "";

  // 各項目の平均計算
  criteria.forEach((c, idx) => {
    let sum = 0, count = 0;
    Object.values(evals).forEach((ev) => {
      if (ev.ratings && ev.ratings[idx] !== undefined) { sum += ev.ratings[idx]; count++; }
    });
    const avg = count > 0 ? (sum / count).toFixed(1) : "-";
    const pct = count > 0 ? (sum / count / c.max) * 100 : 0;

    const row = document.createElement("div"); row.className = "peer-display-row";
    row.innerHTML = `<span class="label">${escapeHtml(c.name)}</span>
      <div class="bar-bg"><div class="bar-fill" style="width:${pct}%"></div></div>
      <span class="score">${avg}/${c.max}</span>`;
    criteriaContainer.appendChild(row);
  });

  // コメント（匿名で表示）
  const commentsContainer = document.getElementById("peerDisplayComments");
  commentsContainer.innerHTML = "";
  Object.values(evals).forEach((ev) => {
    if (!ev.comment) return;
    const el = document.createElement("div"); el.className = "peer-display-comment";
    el.textContent = ev.comment;
    commentsContainer.appendChild(el);
  });

  document.getElementById("peerDisplayStats").textContent = `${total}人が評価`;
}

// ========================================
// ロールプレイ表示
// ========================================
function renderRoleplay(act) {
  const roles = act.roles || [];
  const args = act.arguments || {};
  const assignments = act.assignments || {};
  roleplayDisplay.classList.remove("hidden");
  roleplayDisplay.innerHTML = "";

  roles.forEach((role, idx) => {
    const col = document.createElement("div"); col.className = "activity-column";
    const memberCount = Object.values(assignments).filter((a) => a === idx).length;
    const roleArgs = Object.values(args).filter((a) => a.roleIndex === idx);
    col.innerHTML = `<div class="activity-column-header" style="background:${role.color}">${escapeHtml(role.name)}</div>
      <div class="activity-column-stats">${memberCount}人 / ${roleArgs.length}件</div>
      <div class="activity-column-body"></div>`;
    const body = col.querySelector(".activity-column-body");
    roleArgs.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0)).forEach((a) => {
      const item = document.createElement("div"); item.className = "activity-column-item";
      item.textContent = a.text; body.appendChild(item);
    });
    body.scrollTop = body.scrollHeight;
    roleplayDisplay.appendChild(col);
  });
}

// ========================================
// グループ表示
// ========================================
function renderGroup(act) {
  const groups = act.groups || [];
  const colors = act.groupColors || {};
  const members = act.members || {};
  groupDisplay.classList.remove("hidden");
  groupDisplay.innerHTML = "";

  groups.forEach((g) => {
    const col = document.createElement("div"); col.className = "activity-column";
    const memberCount = Object.values(members).filter((m) => m.group === g).length;
    col.innerHTML = `<div class="activity-column-header" style="background:${colors[g] || "#666"}">${escapeHtml(g)}</div>
      <div class="activity-column-stats">${memberCount}人</div>
      <div class="activity-column-body" id="group-body-${g}"></div>`;
    groupDisplay.appendChild(col);
  });
}

// ========================================
// 相互添削表示
// ========================================
function renderPeerEdit(act) {
  const subs = act.submissions || {};
  const corrs = act.corrections || {};
  peerEditDisplay.classList.remove("hidden");
  peerEditDisplay.innerHTML = "";

  Object.entries(subs).forEach(([sid, sub]) => {
    const corrList = Object.values(corrs).filter((c) => c.targetSid === sid);
    const card = document.createElement("div"); card.className = "peer-edit-display-card";
    let badgesHtml = corrList.map((c) => `<span class="correction-badge ${c.type}">${c.type === "spelling" ? "綴り" : c.type === "grammar" ? "文法" : "称賛"}: ${escapeHtml(c.suggestion || c.comment || "")}</span>`).join("");
    card.innerHTML = `<div class="display-author">${escapeHtml(sub.name || "")}</div>
      <div class="display-text">${escapeHtml(sub.text)}</div>
      <div>${badgesHtml || '<span style="font-size:12px;color:rgba(255,255,255,0.3);">添削待ち</span>'}</div>`;
    peerEditDisplay.appendChild(card);
  });
}

// ========================================
// 早押しクイズ表示
// ========================================
let sqTimerInterval = null;

function renderSpeedQuiz(act) {
  speedQuizDisplay.classList.remove("hidden");
  speedQuizNextBtn.classList.remove("hidden");
  if (sqTimerInterval) { clearInterval(sqTimerInterval); sqTimerInterval = null; }

  const questions = act.questions || [];
  const round = act.currentRound || 0;
  const state = act.roundState || "answering";
  const answers = act.answers || {};
  const scores = act.scores || {};
  const answerCount = Object.keys(answers).length;

  if (state === "final") {
    // 最終リーダーボード
    const sorted = Object.values(scores).sort((a, b) => b.total - a.total);
    speedQuizDisplay.innerHTML = `<div class="speed-quiz-round-badge">最終結果</div>
      <div class="speed-quiz-question">リーダーボード</div>
      <div class="speed-quiz-leaderboard">${sorted.map((s, i) =>
        `<div class="speed-quiz-lb-item"><div class="speed-quiz-lb-rank">${i + 1}</div><span class="speed-quiz-lb-name">${escapeHtml(s.name)}</span><span class="speed-quiz-lb-score">${s.total}pt</span></div>`
      ).join("")}</div>`;
    return;
  }

  const currentQ = questions[round];
  if (!currentQ) return;
  const colorClasses = ["quiz-option-a", "quiz-option-b", "quiz-option-c", "quiz-option-d"];

  if (state === "showing-result") {
    const sorted = Object.values(scores).sort((a, b) => b.total - a.total).slice(0, 10);
    speedQuizDisplay.innerHTML = `<div class="speed-quiz-round-badge">第${round + 1}問 / 全${questions.length}問 - 結果</div>
      <div class="speed-quiz-question">${escapeHtml(currentQ.question)}</div>
      <div class="speed-quiz-options">${currentQ.options.map((o, i) =>
        `<div class="speed-quiz-option ${colorClasses[i] || ""} ${i === currentQ.correctIndex ? "correct-reveal" : ""}">${escapeHtml(o)}</div>`
      ).join("")}</div>
      <div class="speed-quiz-answer-count">${answerCount}人が回答</div>
      <div class="speed-quiz-leaderboard">${sorted.map((s, i) =>
        `<div class="speed-quiz-lb-item"><div class="speed-quiz-lb-rank">${i + 1}</div><span class="speed-quiz-lb-name">${escapeHtml(s.name)}</span><span class="speed-quiz-lb-score">${s.total}pt</span></div>`
      ).join("")}</div>`;
    return;
  }

  // answering
  const elapsed = Math.floor((Date.now() - act.roundStartedAt) / 1000);
  const rem = Math.max(0, (act.timeLimit || 15) - elapsed);

  speedQuizDisplay.innerHTML = `<div class="speed-quiz-round-badge">第${round + 1}問 / 全${questions.length}問</div>
    <div class="speed-quiz-timer ${rem <= 5 ? "urgent" : ""}" id="sqDisplayTimer">${rem}</div>
    <div class="speed-quiz-question">${escapeHtml(currentQ.question)}</div>
    <div class="speed-quiz-options">${currentQ.options.map((o, i) =>
      `<div class="speed-quiz-option ${colorClasses[i] || ""}">${escapeHtml(o)}</div>`
    ).join("")}</div>
    <div class="speed-quiz-answer-count">${answerCount}人が回答済み</div>`;

  if (rem > 0) {
    sqTimerInterval = setInterval(() => {
      const r = Math.max(0, (act.timeLimit || 15) - Math.floor((Date.now() - act.roundStartedAt) / 1000));
      const el = document.getElementById("sqDisplayTimer");
      if (el) { el.textContent = r; el.className = `speed-quiz-timer ${r <= 5 ? "urgent" : ""}`; }
      if (r <= 0) clearInterval(sqTimerInterval);
    }, 1000);
  }
}

// ========================================
// コメント表示
// ========================================
function getAvailableLane() {
  const now = Date.now(); let best=0, oldest=laneLastUsed[0];
  for(let i=0;i<FLOW_LANES;i++){
    if(now-laneLastUsed[i]>600){laneLastUsed[i]=now;return i;}
    if(laneLastUsed[i]<oldest){oldest=laneLastUsed[i];best=i;}
  }
  laneLastUsed[best]=now; return best;
}

const FLOW_COLORS = ["#ffffff","#a5f3fc","#c4b5fd","#fbcfe8","#fde68a","#bbf7d0","#bfdbfe","#fecaca"];

function addFlowComment(text, replyToText, nickname) {
  const el = document.createElement("div"); el.className = "flow-comment";
  el.style.color = FLOW_COLORS[Math.floor(Math.random() * FLOW_COLORS.length)];
  let content = "";
  if(replyToText) content += `<span class="flow-reply-quote">${escapeHtml(replyToText)} &gt;</span> `;
  if(nickname) content += `<span style="opacity:0.7;font-size:0.7em;">${escapeHtml(nickname)}</span> `;
  content += escapeHtml(text);
  el.innerHTML = content;
  const lane = getAvailableLane(); const lh = window.innerHeight/FLOW_LANES;
  el.style.top = `${lane*lh+lh*0.1}px`; el.style.animationDuration = `${FLOW_DURATION_MS}ms`;
  flowContainer.appendChild(el); el.addEventListener("animationend",()=>el.remove());
}

function addChatMessage(text, timestamp, replyToText, key, nickname) {
  const el = document.createElement("div"); el.className = "chat-message";
  const t = new Date(timestamp); const ts = `${t.getHours()}:${String(t.getMinutes()).padStart(2,"0")}`;
  let html = "";
  if(replyToText) html += `<div class="chat-reply-quote">${escapeHtml(replyToText)}</div>`;
  if(nickname) html += `<span class="chat-nick">${escapeHtml(nickname)}</span>`;
  html += `<span>${escapeHtml(text)}</span><span class="chat-time">${ts}</span>`;
  el.innerHTML = html;
  if(key){el.dataset.key=key;chatElements.set(key,el);}
  chatList.appendChild(el);
  while(chatList.children.length>MAX_CHAT_MESSAGES){
    const o=chatList.firstChild;if(o.dataset.key)chatElements.delete(o.dataset.key);chatList.removeChild(o);
  }
}

function addDashComment(text, key) {
  const el = document.createElement("div"); el.className = "dash-comment"; el.dataset.key = key;
  el.innerHTML = `<span>${escapeHtml(text)}</span><button class="dash-delete-btn" title="削除">✕</button>`;
  el.querySelector(".dash-delete-btn").addEventListener("click",()=>db.ref(`rooms/${roomCode}/comments/${key}`).remove());
  dashCommentList.prepend(el);
  while(dashCommentList.children.length>100) dashCommentList.lastChild.remove();
}
function removeDashComment(key){const el=dashCommentList.querySelector(`[data-key="${key}"]`);if(el)el.remove();}

function addFloatingStamp(emoji){
  const el=document.createElement("div");el.className="stamp-float";el.textContent=emoji;
  el.style.left=`${60+Math.random()*35}%`;flowContainer.appendChild(el);
  el.addEventListener("animationend",()=>el.remove());
}

function escapeHtml(str){const d=document.createElement("div");d.textContent=str;return d.innerHTML;}

// ========================================
// Firebase リスナー
// ========================================
let initialized = false;

db.ref(`rooms/${roomCode}/settings/mode`).on("value",(s)=>{
  const m=s.val(); if(m&&m!==currentMode){currentMode=m;
    flowContainer.classList.toggle("hidden",m!=="flow");chatContainer.classList.toggle("hidden",m!=="chat");
    flowModeBtn.classList.toggle("active",m==="flow");chatModeBtn.classList.toggle("active",m==="chat");
  }
});

const commentsRef = db.ref(`rooms/${roomCode}/comments`).orderByChild("timestamp");
commentsRef.limitToLast(1).once("value",()=>{
  initialized=true;
  commentsRef.on("child_added",(s)=>{
    if(!initialized) return;
    const d=s.val(); if(!d||!d.text) return;
    waitingScreen.classList.add("hidden");
    totalComments++; commentCounter.textContent=`${totalComments} コメント`;
    if (allComments.length < 5000) {
      allComments.push({ text:d.text, timestamp:d.timestamp||Date.now(), nickname:d.nickname||"", replyTo:d.replyTo||"" });
    }
    addFlowComment(d.text, d.replyTo||null, d.nickname||null);
    addChatMessage(d.text, d.timestamp||Date.now(), d.replyTo||null, s.key, d.nickname||null);
    addDashComment(d.text, s.key);
  });
  commentsRef.on("child_removed",(s)=>{
    const k=s.key;const el=chatElements.get(k);if(el){el.remove();chatElements.delete(k);}
    removeDashComment(k);totalComments=Math.max(0,totalComments-1);
    commentCounter.textContent=totalComments>0?`${totalComments} コメント`:"";
  });
});

const stampsRef=db.ref(`rooms/${roomCode}/stamps`).orderByChild("timestamp");
stampsRef.limitToLast(1).once("value",()=>{
  stampsRef.on("child_added",(s)=>{
    const d=s.val();if(!d||!d.emoji)return;
    waitingScreen.classList.add("hidden");addFloatingStamp(d.emoji);
  });
});

// ページ離脱時のクリーンアップ
window.addEventListener("beforeunload", () => {
  db.ref(`rooms/${roomCode}`).off();
  if (classTimerInterval) clearInterval(classTimerInterval);
  if (quizTimerInterval) clearInterval(quizTimerInterval);
  appConnection.release();
});
})();

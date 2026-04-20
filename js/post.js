// コメント投稿ロジック

const COOLDOWN_MS = 3000;
const STAMP_COOLDOWN_MS = 1000;

const params = new URLSearchParams(window.location.search);
const roomCode = params.get("room");

if (!roomCode) {
  window.location.href = "index.html";
}

// セッションID
let sessionId = sessionStorage.getItem("sessionId");
if (!sessionId) {
  sessionId = crypto.randomUUID();
  sessionStorage.setItem("sessionId", sessionId);
}

document.getElementById("roomCodeDisplay").textContent = roomCode;

(async function initPostPage() {
const appCapacity = await ConnectionLimit.ensureAppCapacity();
if (!appCapacity.allowed) {
  alert(appCapacity.message);
  window.location.href = "index.html";
  return;
}

const roomCapacity = await ConnectionLimit.ensureRoomStudentCapacity(roomCode);
if (!roomCapacity.allowed) {
  alert(roomCapacity.message);
  window.location.href = "index.html";
  return;
}

const appConnection = await ConnectionLimit.registerAppConnection("post", roomCode);
if (!appConnection.allowed) {
  alert(appConnection.message);
  window.location.href = "index.html";
  return;
}

// DOM要素
const postForm = document.getElementById("postForm");
const commentInput = document.getElementById("commentInput");
const sendBtn = document.getElementById("sendBtn");
const postStatus = document.getElementById("postStatus");
const cooldownFill = document.getElementById("cooldownFill");
const stampRow = document.getElementById("stampRow");
const replyBar = document.getElementById("replyBar");
const replyText = document.getElementById("replyText");
const replyCancel = document.getElementById("replyCancel");
const commentFeed = document.getElementById("commentFeed");
const feedEmpty = document.getElementById("feedEmpty");
const exitBtn = document.getElementById("exitBtn");
const pausedOverlay = document.getElementById("pausedOverlay");
const closedOverlay = document.getElementById("closedOverlay");
const participantCount = document.getElementById("participantCount");
const pollPanel = document.getElementById("pollPanel");
const pollQuestion = document.getElementById("pollQuestion");
const pollOptions = document.getElementById("pollOptions");
const pollVotedMsg = document.getElementById("pollVotedMsg");

const understandingCard = document.getElementById("understandingCard");
const understandingSlider = document.getElementById("understandingSlider");
const nicknameBar = document.getElementById("nicknameBar");
const nicknameInput = document.getElementById("nicknameInput");

const MAX_FEED_ITEMS = 100;

let isCooldown = false;
let isStampCooldown = false;
let replyTo = null;
let isPaused = false;
let isClosed = false;
let roomCreatedAt = null;
const commentElements = new Map();

// ルーム作成時刻を取得（経過時間表示用）
db.ref(`rooms/${roomCode}/createdAt`).once("value", (s) => { roomCreatedAt = s.val(); });

// ========================================
// Firebase Presence（参加人数）
// ========================================

const presenceRef = db.ref(`rooms/${roomCode}/participants/${appConnection.id}`);
presenceRef.set({
  sid: sessionId,
  joinedAt: firebase.database.ServerValue.TIMESTAMP,
});
presenceRef.onDisconnect().remove();

db.ref(`rooms/${roomCode}/participants`).on("value", (snapshot) => {
  participantCount.textContent = snapshot.numChildren();
});

// ========================================
// 退出
// ========================================

// ========================================
// 授業タイマー（学生側）
// ========================================

const studentTimer = document.getElementById("studentTimer");
let studentTimerInterval = null;

db.ref(`rooms/${roomCode}/timer`).on("value", (s) => {
  if (studentTimerInterval) { clearInterval(studentTimerInterval); studentTimerInterval = null; }
  const timer = s.val();
  if (!timer || !timer.endAt) {
    studentTimer.classList.add("hidden");
    return;
  }
  studentTimer.classList.remove("hidden");
  function update() {
    const rem = Math.max(0, Math.floor((timer.endAt - Date.now()) / 1000));
    const min = Math.floor(rem / 60);
    const sec = rem % 60;
    studentTimer.textContent = `${min}:${String(sec).padStart(2, "0")}`;
    studentTimer.style.color = rem <= 60 ? "var(--danger)" : "var(--primary)";
    if (rem <= 0) { studentTimer.textContent = "終了"; clearInterval(studentTimerInterval); }
  }
  update();
  studentTimerInterval = setInterval(update, 1000);
});

function cleanupListeners() {
  if (studentTimerInterval) clearInterval(studentTimerInterval);
  db.ref(`rooms/${roomCode}/participants`).off();
  db.ref(`rooms/${roomCode}/settings/paused`).off();
  db.ref(`rooms/${roomCode}/settings/closed`).off();
  db.ref(`rooms/${roomCode}/settings/understandingEnabled`).off();
  db.ref(`rooms/${roomCode}/settings/nicknameEnabled`).off();
  db.ref(`rooms/${roomCode}/comments`).off();
  db.ref(`rooms/${roomCode}/stamps`).off();
  db.ref(`rooms/${roomCode}/activity`).off();
}

exitBtn.addEventListener("click", () => {
  cleanupListeners();
  presenceRef.remove();
  appConnection.release();
  window.location.href = "index.html";
});

window.addEventListener("beforeunload", cleanupListeners);

// ========================================
// 理解度メーター
// ========================================

db.ref(`rooms/${roomCode}/settings/understandingEnabled`).on("value", (s) => {
  understandingCard.classList.toggle("hidden", s.val() !== true);
});

let understandingDebounce = null;
understandingSlider.addEventListener("input", () => {
  clearTimeout(understandingDebounce);
  understandingDebounce = setTimeout(() => {
    db.ref(`rooms/${roomCode}/understanding/${sessionId}`).set(parseInt(understandingSlider.value));
  }, 1000);
});

// ========================================
// ニックネーム
// ========================================

db.ref(`rooms/${roomCode}/settings/nicknameEnabled`).on("value", (s) => {
  nicknameBar.classList.toggle("hidden", s.val() === false);
});

// ========================================
// 一時停止・終了の監視
// ========================================

db.ref(`rooms/${roomCode}/settings/paused`).on("value", (snapshot) => {
  isPaused = snapshot.val() === true;
  pausedOverlay.classList.toggle("hidden", !isPaused);
  if (isPaused) {
    commentInput.disabled = true;
    sendBtn.disabled = true;
  } else if (!isCooldown && !isClosed) {
    commentInput.disabled = false;
    sendBtn.disabled = false;
  }
});

db.ref(`rooms/${roomCode}/settings/closed`).on("value", (snapshot) => {
  isClosed = snapshot.val() === true;
  closedOverlay.classList.toggle("hidden", !isClosed);
  if (isClosed) {
    commentInput.disabled = true;
    sendBtn.disabled = true;
    stampRow.style.pointerEvents = "none";
    stampRow.style.opacity = "0.4";
  }
});

// ========================================
// スタンプ送信
// ========================================

stampRow.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-stamp]");
  if (!btn || isStampCooldown || isPaused || isClosed) return;

  const stamp = btn.dataset.stamp;
  isStampCooldown = true;
  btn.style.transform = "scale(1.3)";
  setTimeout(() => { btn.style.transform = ""; }, 150);

  try {
    await db.ref(`rooms/${roomCode}/stamps`).push({
      emoji: stamp,
      timestamp: firebase.database.ServerValue.TIMESTAMP,
    });
  } catch (_) {}

  setTimeout(() => { isStampCooldown = false; }, STAMP_COOLDOWN_MS);
});

// ========================================
// 返信UI
// ========================================

function setReply(text) {
  replyTo = { text };
  replyText.textContent = text;
  replyBar.classList.remove("hidden");
  commentInput.focus();
}

function clearReply() {
  replyTo = null;
  replyBar.classList.add("hidden");
  replyText.textContent = "";
}

replyCancel.addEventListener("click", clearReply);

// ========================================
// ユーティリティ
// ========================================

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// ========================================
// コメント削除
// ========================================

async function deleteComment(commentKey) {
  try {
    await db.ref(`rooms/${roomCode}/comments/${commentKey}`).remove();
  } catch (_) {
    postStatus.textContent = "削除に失敗しました";
    postStatus.style.color = "#ef4444";
  }
}

// ========================================
// コメントのリアルタイム表示
// ========================================

const commentsRef = db.ref(`rooms/${roomCode}/comments`).orderByChild("timestamp");
commentsRef.limitToLast(1).once("value", () => {
  commentsRef.on("child_added", (snapshot) => {
    const data = snapshot.val();
    if (!data || !data.text) return;

    feedEmpty.classList.add("hidden");

    const key = snapshot.key;
    const isMine = data.sid === sessionId;

    const el = document.createElement("div");
    el.className = "feed-item" + (isMine ? " is-mine" : "");
    el.dataset.key = key;

    const time = new Date(data.timestamp || Date.now());
    const timeStr = `${time.getHours()}:${String(time.getMinutes()).padStart(2, "0")}`;

    let html = "";
    if (data.replyTo) {
      html += `<div class="feed-reply-quote">${escapeHtml(data.replyTo)}</div>`;
    }
    if (data.nickname) {
      html += `<span class="feed-nick">${escapeHtml(data.nickname)}</span>`;
    }
    html += `<span>${escapeHtml(data.text)}</span><span class="feed-time">${timeStr}</span>`;
    if (roomCreatedAt && data.timestamp) {
      const elapsed = Math.floor((data.timestamp - roomCreatedAt) / 60000);
      html += `<span class="feed-elapsed">${elapsed}分</span>`;
    }
    if (isMine) {
      html += `<button class="feed-delete" title="取り消す">✕</button>`;
    }
    el.innerHTML = html;

    const deleteBtn = el.querySelector(".feed-delete");
    if (deleteBtn) {
      deleteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteComment(key);
      });
    }

    el.addEventListener("click", () => setReply(data.text));
    el.style.cursor = "pointer";

    commentElements.set(key, el);
    commentFeed.appendChild(el);
    commentFeed.scrollTop = commentFeed.scrollHeight;

    while (commentFeed.querySelectorAll(".feed-item").length > MAX_FEED_ITEMS) {
      const oldest = commentFeed.querySelector(".feed-item");
      if (oldest.dataset.key) commentElements.delete(oldest.dataset.key);
      oldest.remove();
    }
  });

  commentsRef.on("child_removed", (snapshot) => {
    const el = commentElements.get(snapshot.key);
    if (el) {
      el.remove();
      commentElements.delete(snapshot.key);
    }
  });
});

// スタンプフィード
const stampsRef = db.ref(`rooms/${roomCode}/stamps`).orderByChild("timestamp");
stampsRef.limitToLast(1).once("value", () => {
  stampsRef.on("child_added", (snapshot) => {
    const data = snapshot.val();
    if (!data || !data.emoji) return;

    feedEmpty.classList.add("hidden");
    const el = document.createElement("div");
    el.className = "feed-item is-stamp";
    el.textContent = data.emoji;
    commentFeed.appendChild(el);
    commentFeed.scrollTop = commentFeed.scrollHeight;

    // 3秒後にフェードアウトして消える
    setTimeout(() => {
      el.style.transition = "opacity 0.5s";
      el.style.opacity = "0";
      setTimeout(() => el.remove(), 500);
    }, 3000);

    while (commentFeed.querySelectorAll(".feed-item").length > MAX_FEED_ITEMS) {
      commentFeed.querySelector(".feed-item").remove();
    }
  });
});

// ========================================
// アクティビティ（学生側）
// ========================================

const wordcloudPanel = document.getElementById("wordcloudPanel");
const qaPanel = document.getElementById("qaPanel");
const scalePanel = document.getElementById("scalePanel");
const quizPanel = document.getElementById("quizPanel");
const stickyPanel = document.getElementById("stickyPanel");
const peerPanel = document.getElementById("peerPanel");
const roleplayPanel = document.getElementById("roleplayPanel");
const groupPanel = document.getElementById("groupPanel");
const peerEditPanel = document.getElementById("peerEditPanel");
const speedQuizPanel = document.getElementById("speedQuizPanel");

const allActivityPanels = [pollPanel, wordcloudPanel, qaPanel, scalePanel, quizPanel, stickyPanel, peerPanel, roleplayPanel, groupPanel, peerEditPanel, speedQuizPanel];

let activityState = {};
let quizClientTimer = null;
let sqClientTimer = null;
let currentGroup = null;

const ACTIVITY_NAMES = {
  "poll": "投票", "wordcloud": "ワードクラウド", "qa": "Q&A",
  "scale": "スケール評価", "quiz": "クイズ", "sticky": "付箋",
  "peer-feedback": "ピア評価", "roleplay": "ロールプレイ",
  "group": "グループ", "peer-edit": "相互添削", "speed-quiz": "早押しクイズ",
};

function showToast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function hideAllPanels() {
  allActivityPanels.forEach((p) => p.classList.add("hidden"));
  if (quizClientTimer) { clearInterval(quizClientTimer); quizClientTimer = null; }
  if (sqClientTimer) { clearInterval(sqClientTimer); sqClientTimer = null; }
}

db.ref(`rooms/${roomCode}/activity`).on("value", (snapshot) => {
  const act = snapshot.val();
  hideAllPanels();

  if (!act || !act.active) {
    if (activityState.type) showToast("アクティビティが終了しました");
    activityState = {};
    return;
  }

  // 新しいアクティビティが開始された場合に通知
  if (act.type !== activityState.type) {
    const name = ACTIVITY_NAMES[act.type] || act.type;
    showToast(`${name}が始まりました`);
  }
  activityState = act;

  if (act.type === "poll") renderStudentPoll(act);
  else if (act.type === "wordcloud") renderStudentWordcloud(act);
  else if (act.type === "qa") renderStudentQA(act);
  else if (act.type === "scale") renderStudentScale(act);
  else if (act.type === "quiz") renderStudentQuiz(act);
  else if (act.type === "sticky") renderStudentSticky(act);
  else if (act.type === "peer-feedback") renderStudentPeer(act);
  else if (act.type === "roleplay") renderStudentRoleplay(act);
  else if (act.type === "group") renderStudentGroup(act);
  else if (act.type === "peer-edit") renderStudentPeerEdit(act);
  else if (act.type === "speed-quiz") renderStudentSpeedQuiz(act);
});

// --- 投票 ---
function renderStudentPoll(act) {
  pollPanel.classList.remove("hidden");
  pollQuestion.textContent = act.question;
  pollOptions.innerHTML = "";
  pollVotedMsg.classList.add("hidden");

  const myVote = act.votes && act.votes[sessionId];
  const hasVoted = myVote !== undefined && myVote !== null;

  (act.options || []).forEach((opt, i) => {
    const btn = document.createElement("button");
    btn.className = "poll-option-btn";
    btn.textContent = opt;
    if (hasVoted) {
      btn.disabled = true;
      if (myVote === i) btn.classList.add("selected");
    } else {
      btn.addEventListener("click", () => {
        db.ref(`rooms/${roomCode}/activity/votes/${sessionId}`).set(i);
      });
    }
    pollOptions.appendChild(btn);
  });

  if (hasVoted) pollVotedMsg.classList.remove("hidden");
}

// --- ワードクラウド ---
const wcInput = document.getElementById("wcInput");
const wcSubmitBtn = document.getElementById("wcSubmitBtn");
const wcSubmitted = document.getElementById("wcSubmitted");
let wcSentCount = 0;

wcSubmitBtn.addEventListener("click", async () => {
  const text = wcInput.value.trim();
  if (!text) return;
  await db.ref(`rooms/${roomCode}/activity/words`).push({ text, sid: sessionId });
  wcInput.value = "";
  wcSentCount++;
  wcSubmitted.textContent = `${wcSentCount}個送信済み`;
  wcSubmitted.classList.remove("hidden");
});

function renderStudentWordcloud(act) {
  wordcloudPanel.classList.remove("hidden");
  document.getElementById("wcQuestion").textContent = act.question;
}

// --- Q&A ---
const qaInput = document.getElementById("qaInput");
const qaSubmitBtn = document.getElementById("qaSubmitBtn");
const qaList = document.getElementById("qaList");

qaSubmitBtn.addEventListener("click", async () => {
  const text = qaInput.value.trim();
  if (!text) return;
  await db.ref(`rooms/${roomCode}/activity/questions`).push({
    text, sid: sessionId, timestamp: firebase.database.ServerValue.TIMESTAMP,
  });
  qaInput.value = "";
});

function renderStudentQA(act) {
  qaPanel.classList.remove("hidden");
  document.getElementById("qaTitle").textContent = act.topic;
  qaList.innerHTML = "";

  const questions = act.questions || {};
  const entries = Object.entries(questions)
    .map(([k, v]) => ({
      key: k, text: v.text,
      upvotes: v.upvotes ? Object.keys(v.upvotes).length : 0,
      myVote: v.upvotes && v.upvotes[sessionId],
    }))
    .sort((a, b) => b.upvotes - a.upvotes);

  entries.forEach((q) => {
    const el = document.createElement("div");
    el.className = "qa-item";
    el.innerHTML = `<div class="qa-text">${escapeHtml(q.text)}</div>
      <div class="qa-upvote">
        <button class="qa-upvote-btn ${q.myVote ? "voted" : ""}">▲</button>
        <span class="qa-upvote-count">${q.upvotes}</span>
      </div>`;

    el.querySelector(".qa-upvote-btn").addEventListener("click", () => {
      const ref = db.ref(`rooms/${roomCode}/activity/questions/${q.key}/upvotes/${sessionId}`);
      if (q.myVote) ref.remove();
      else ref.set(true);
    });

    qaList.appendChild(el);
  });
}

// --- スケール ---
const scaleButtons = document.getElementById("scaleButtons");
const scaleSubmitted = document.getElementById("scaleSubmitted");

function renderStudentScale(act) {
  scalePanel.classList.remove("hidden");
  document.getElementById("scaleQuestion").textContent = act.question;
  scaleButtons.innerHTML = "";
  scaleSubmitted.classList.add("hidden");

  const myRating = act.ratings && act.ratings[sessionId];
  const hasRated = myRating !== undefined && myRating !== null;

  for (let i = 1; i <= 5; i++) {
    const btn = document.createElement("button");
    btn.className = "scale-btn" + (hasRated && myRating === i ? " selected" : "");
    btn.textContent = i;
    if (!hasRated) {
      btn.addEventListener("click", () => {
        db.ref(`rooms/${roomCode}/activity/ratings/${sessionId}`).set(i);
      });
    }
    scaleButtons.appendChild(btn);
  }

  if (hasRated) scaleSubmitted.classList.remove("hidden");
}

// --- クイズ ---
const quizTimer = document.getElementById("quizTimer");
const quizQuestion = document.getElementById("quizQuestion");
const quizOptions = document.getElementById("quizOptions");
const quizResult = document.getElementById("quizResult");

function renderStudentQuiz(act) {
  quizPanel.classList.remove("hidden");
  quizQuestion.textContent = act.question;
  quizResult.classList.add("hidden");
  quizOptions.innerHTML = "";

  const elapsed = Math.floor((Date.now() - act.startedAt) / 1000);
  const remaining = Math.max(0, (act.timeLimit || 30) - elapsed);
  const isEnded = remaining <= 0;
  quizTimer.textContent = isEnded ? "終了" : remaining;

  const myAnswer = act.answers && act.answers[sessionId];
  const hasAnswered = myAnswer !== undefined && myAnswer !== null;

  (act.options || []).forEach((opt, i) => {
    const btn = document.createElement("button");
    btn.className = "poll-option-btn";
    btn.textContent = opt;

    if (hasAnswered || isEnded) {
      btn.disabled = true;
      if (hasAnswered && myAnswer === i) btn.classList.add("selected");
      if (isEnded && i === act.correctIndex) btn.style.border = "3px solid var(--success)";
    } else {
      btn.addEventListener("click", () => {
        db.ref(`rooms/${roomCode}/activity/answers/${sessionId}`).set(i);
      });
    }
    quizOptions.appendChild(btn);
  });

  if (isEnded && hasAnswered) {
    quizResult.classList.remove("hidden");
    if (myAnswer === act.correctIndex) {
      quizResult.className = "quiz-result-msg correct";
      quizResult.textContent = "正解!";
    } else {
      quizResult.className = "quiz-result-msg incorrect";
      quizResult.textContent = `不正解 (正解: ${act.options[act.correctIndex]})`;
    }
  }

  if (!isEnded && !quizClientTimer) {
    quizClientTimer = setInterval(() => {
      const now = Math.floor((Date.now() - act.startedAt) / 1000);
      const rem = Math.max(0, (act.timeLimit || 30) - now);
      quizTimer.textContent = rem > 0 ? rem : "終了";
    }, 1000);
  }
}

// ========================================
// 付箋モード（学生側）
// ========================================

const stickyInput = document.getElementById("stickyInput");
const stickySubmitBtn = document.getElementById("stickySubmitBtn");
const stickyColors = document.getElementById("stickyColors");
let selectedStickyColor = "#fef08a";

stickyColors.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-color]");
  if (!btn) return;
  stickyColors.querySelectorAll(".sticky-color-btn").forEach((b) => b.classList.remove("selected"));
  btn.classList.add("selected");
  selectedStickyColor = btn.dataset.color;
});

stickySubmitBtn.addEventListener("click", async () => {
  const text = stickyInput.value.trim();
  if (!text) return;
  await db.ref(`rooms/${roomCode}/activity/notes`).push({
    text, color: selectedStickyColor, sid: sessionId,
  });
  stickyInput.value = "";
});

function renderStudentSticky(act) {
  stickyPanel.classList.remove("hidden");
  document.getElementById("stickyTopic").textContent = act.topic;
}

// ========================================
// ロールプレイ（学生側）
// ========================================

const roleSelectRow = document.getElementById("roleSelectRow");
const roleplayArgForm = document.getElementById("roleplayArgForm");
const roleplayArgInput = document.getElementById("roleplayArgInput");
const roleplayArgBtn = document.getElementById("roleplayArgBtn");
const roleplayFeed = document.getElementById("roleplayFeed");

function renderStudentRoleplay(act) {
  roleplayPanel.classList.remove("hidden");
  document.getElementById("roleplayTopic").textContent = act.topic;
  roleSelectRow.innerHTML = "";
  roleplayFeed.innerHTML = "";

  const roles = act.roles || [];
  const myRole = act.assignments && act.assignments[sessionId];
  const hasRole = myRole !== undefined && myRole !== null;

  roles.forEach((role, idx) => {
    const btn = document.createElement("button");
    btn.className = "role-select-btn";
    btn.textContent = role.name;
    btn.style.borderColor = role.color;
    if (hasRole && myRole === idx) {
      btn.classList.add("selected");
      btn.style.background = role.color;
      btn.style.color = "#fff";
    }
    if (hasRole) { btn.disabled = true; }
    else {
      btn.addEventListener("click", () => {
        db.ref(`rooms/${roomCode}/activity/assignments/${sessionId}`).set(idx);
      });
    }
    roleSelectRow.appendChild(btn);
  });

  if (hasRole) {
    roleplayArgForm.classList.remove("hidden");
  } else {
    roleplayArgForm.classList.add("hidden");
  }

  // フィード
  const args = Object.values(act.arguments || {}).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  args.forEach((a) => {
    const role = roles[a.roleIndex] || {};
    const el = document.createElement("div");
    el.className = "roleplay-feed-item";
    el.style.borderLeftColor = role.color || "#888";
    el.innerHTML = `<span class="role-tag" style="color:${role.color}">${escapeHtml(role.name || "")}</span>${escapeHtml(a.text)}`;
    roleplayFeed.appendChild(el);
  });
  roleplayFeed.scrollTop = roleplayFeed.scrollHeight;
}

roleplayArgBtn.addEventListener("click", async () => {
  const text = roleplayArgInput.value.trim();
  if (!text) return;
  const myRole = activityState.assignments && activityState.assignments[sessionId];
  if (myRole === undefined) return;
  roleplayArgBtn.disabled = true;
  await db.ref(`rooms/${roomCode}/activity/arguments`).push({
    sid: sessionId, roleIndex: myRole, text,
    timestamp: firebase.database.ServerValue.TIMESTAMP,
  });
  roleplayArgInput.value = "";
  setTimeout(() => { roleplayArgBtn.disabled = false; }, 2000);
});

// ========================================
// グループ（学生側）
// ========================================

const groupSelectRow = document.getElementById("groupSelectRow");
const groupJoined = document.getElementById("groupJoined");

function renderStudentGroup(act) {
  groupPanel.classList.remove("hidden");
  groupSelectRow.innerHTML = "";
  groupJoined.classList.add("hidden");

  const groups = act.groups || [];
  const colors = act.groupColors || {};
  const myMember = act.members && act.members[sessionId];
  const hasJoined = !!myMember;

  if (hasJoined) {
    currentGroup = myMember.group;
    groupJoined.textContent = `${myMember.group} に参加中`;
    groupJoined.classList.remove("hidden");
  } else {
    currentGroup = null;
  }

  groups.forEach((g) => {
    const btn = document.createElement("button");
    btn.className = "role-select-btn";
    btn.textContent = g;
    btn.style.borderColor = colors[g] || "#888";
    if (hasJoined && myMember.group === g) {
      btn.classList.add("selected");
      btn.style.background = colors[g] || "#888";
      btn.style.color = "#fff";
    }
    if (hasJoined) { btn.disabled = true; }
    else {
      btn.addEventListener("click", () => {
        db.ref(`rooms/${roomCode}/activity/members/${sessionId}`).set({ group: g });
      });
    }
    groupSelectRow.appendChild(btn);
  });
}

// ========================================
// 相互添削（学生側）
// ========================================

const peerEditPhase1 = document.getElementById("peerEditPhase1");
const peerEditPhase2 = document.getElementById("peerEditPhase2");
const peerEditRealname = document.getElementById("peerEditRealname");
const peerEditTextInput = document.getElementById("peerEditTextInput");
const peerEditSubmitBtn = document.getElementById("peerEditSubmitBtn");
const peerEditSubmissions = document.getElementById("peerEditSubmissions");

const savedPeerEditName = sessionStorage.getItem("peerRealname");
if (savedPeerEditName) peerEditRealname.value = savedPeerEditName;

peerEditSubmitBtn.addEventListener("click", async () => {
  const name = peerEditRealname.value.trim();
  if (!/^.+_.+/.test(name)) { alert("学籍番号_名前 の形式で入力してください。"); return; }
  const text = peerEditTextInput.value.trim();
  if (text.length < 10) { alert("10文字以上の英作文を入力してください。"); return; }
  sessionStorage.setItem("peerRealname", name);
  peerEditSubmitBtn.disabled = true;
  await db.ref(`rooms/${roomCode}/activity/submissions/${sessionId}`).set({
    name, text, timestamp: firebase.database.ServerValue.TIMESTAMP,
  });
});

function renderStudentPeerEdit(act) {
  peerEditPanel.classList.remove("hidden");
  document.getElementById("peerEditPrompt").textContent = act.prompt;

  const subs = act.submissions || {};
  const mySub = subs[sessionId];

  if (!mySub) {
    peerEditPhase1.classList.remove("hidden");
    peerEditPhase2.classList.add("hidden");
    peerEditSubmitBtn.disabled = false;
  } else {
    peerEditPhase1.classList.add("hidden");
    peerEditPhase2.classList.remove("hidden");
    peerEditSubmissions.innerHTML = "";

    const corrs = act.corrections || {};

    Object.entries(subs).forEach(([sid, sub]) => {
      if (sid === sessionId) return; // 自分のは除く
      const subCorrs = Object.values(corrs).filter((c) => c.targetSid === sid);
      const myCorrs = subCorrs.filter((c) => c.sid === sessionId);

      const card = document.createElement("div");
      card.className = "peer-edit-submission-card";
      card.innerHTML = `<div class="author">${escapeHtml(sub.name)}</div>
        <div class="text">${escapeHtml(sub.text)}</div>
        <div class="correction-count">${subCorrs.length}件の添削</div>`;

      if (myCorrs.length === 0) {
        const form = document.createElement("div");
        form.className = "correction-form";
        form.innerHTML = `<div class="correction-type-row">
            <button class="correction-type-btn selected" data-ctype="grammar">文法</button>
            <button class="correction-type-btn" data-ctype="spelling">綴り</button>
            <button class="correction-type-btn" data-ctype="praise">称賛</button>
          </div>
          <input type="text" placeholder="修正案 / コメント" class="corr-suggestion" style="padding:8px;border:1px solid var(--border);border-radius:6px;font-size:14px;font-family:inherit;">
          <button class="btn btn-primary btn-small corr-submit">添削を送信</button>`;

        let selectedType = "grammar";
        form.querySelectorAll(".correction-type-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            form.querySelectorAll(".correction-type-btn").forEach((b) => b.classList.remove("selected"));
            btn.classList.add("selected");
            selectedType = btn.dataset.ctype;
          });
        });

        form.querySelector(".corr-submit").addEventListener("click", async () => {
          const suggestion = form.querySelector(".corr-suggestion").value.trim();
          if (!suggestion) return;
          const name = sessionStorage.getItem("peerRealname") || sessionId;
          await db.ref(`rooms/${roomCode}/activity/corrections`).push({
            sid: sessionId, name, targetSid: sid,
            type: selectedType, suggestion,
            timestamp: firebase.database.ServerValue.TIMESTAMP,
          });
        });

        card.appendChild(form);
      } else {
        card.innerHTML += `<div style="font-size:12px;color:var(--success);margin-top:4px;">添削済み</div>`;
      }

      peerEditSubmissions.appendChild(card);
    });
  }
}

// ========================================
// 早押しクイズ（学生側）
// ========================================

const sqNameInput = document.getElementById("sqNameInput");
const sqRealname = document.getElementById("sqRealname");
const sqGameArea = document.getElementById("sqGameArea");
const sqTimerEl = document.getElementById("sqTimer");
const sqQuestion = document.getElementById("sqQuestion");
const sqOptions = document.getElementById("sqOptions");
const sqResult = document.getElementById("sqResult");
const sqLeaderboard = document.getElementById("sqLeaderboard");

const savedSqName = sessionStorage.getItem("peerRealname");
if (savedSqName) sqRealname.value = savedSqName;

function renderStudentSpeedQuiz(act) {
  speedQuizPanel.classList.remove("hidden");

  const name = sqRealname.value.trim();
  if (!name || !/^.+_.+/.test(name)) {
    sqNameInput.classList.remove("hidden");
    sqGameArea.classList.add("hidden");
    return;
  }
  sqNameInput.classList.add("hidden");
  sqGameArea.classList.remove("hidden");
  sessionStorage.setItem("peerRealname", name);

  const questions = act.questions || [];
  const round = act.currentRound || 0;
  const state = act.roundState || "answering";
  const answers = act.answers || {};
  const scores = act.scores || {};
  const currentQ = questions[round];

  sqResult.classList.add("hidden");
  sqLeaderboard.classList.add("hidden");
  sqOptions.innerHTML = "";

  if (state === "final") {
    sqTimerEl.textContent = "終了";
    sqQuestion.textContent = "最終結果";
    sqLeaderboard.classList.remove("hidden");
    sqLeaderboard.innerHTML = "";
    const sorted = Object.values(scores).sort((a, b) => b.total - a.total);
    sorted.forEach((s, i) => {
      const el = document.createElement("div"); el.className = "speed-quiz-lb-item";
      el.innerHTML = `<div class="speed-quiz-lb-rank">${i + 1}</div><span class="speed-quiz-lb-name">${escapeHtml(s.name)}</span><span class="speed-quiz-lb-score">${s.total}pt</span>`;
      sqLeaderboard.appendChild(el);
    });
    return;
  }

  if (!currentQ) return;

  if (state === "showing-result") {
    sqTimerEl.textContent = "結果";
    sqQuestion.textContent = currentQ.question;
    currentQ.options.forEach((opt, i) => {
      const btn = document.createElement("button");
      btn.className = "poll-option-btn";
      btn.textContent = opt;
      btn.disabled = true;
      if (i === currentQ.correctIndex) btn.style.border = "3px solid var(--success)";
      sqOptions.appendChild(btn);
    });
    const myAnswer = answers[sessionId];
    if (myAnswer && myAnswer.answer === currentQ.correctIndex) {
      sqResult.className = "quiz-result-msg correct"; sqResult.textContent = "正解!";
    } else {
      sqResult.className = "quiz-result-msg incorrect"; sqResult.textContent = "不正解";
    }
    sqResult.classList.remove("hidden");
    // ミニリーダーボード
    sqLeaderboard.classList.remove("hidden");
    sqLeaderboard.innerHTML = "";
    Object.values(scores).sort((a, b) => b.total - a.total).slice(0, 5).forEach((s, i) => {
      const el = document.createElement("div"); el.className = "speed-quiz-lb-item";
      el.innerHTML = `<div class="speed-quiz-lb-rank">${i + 1}</div><span class="speed-quiz-lb-name">${escapeHtml(s.name)}</span><span class="speed-quiz-lb-score">${s.total}pt</span>`;
      sqLeaderboard.appendChild(el);
    });
    return;
  }

  // answering
  sqQuestion.textContent = currentQ.question;
  const elapsed = Math.floor((Date.now() - act.roundStartedAt) / 1000);
  const rem = Math.max(0, (act.timeLimit || 15) - elapsed);
  sqTimerEl.textContent = rem > 0 ? rem : "終了";

  const myAnswer = answers[sessionId];
  const hasAnswered = !!myAnswer;

  currentQ.options.forEach((opt, i) => {
    const btn = document.createElement("button");
    btn.className = "poll-option-btn";
    btn.textContent = opt;
    if (hasAnswered) {
      btn.disabled = true;
      if (myAnswer.answer === i) btn.classList.add("selected");
    } else if (rem <= 0) {
      btn.disabled = true;
    } else {
      btn.addEventListener("click", () => {
        db.ref(`rooms/${roomCode}/activity/answers/${sessionId}`).set({
          answer: i, answeredAt: firebase.database.ServerValue.TIMESTAMP, name,
        });
      });
    }
    sqOptions.appendChild(btn);
  });

  if (hasAnswered) {
    sqResult.className = "quiz-result-msg"; sqResult.textContent = "回答済み - 結果を待っています...";
    sqResult.style.background = "#eef2ff"; sqResult.style.color = "var(--primary)";
    sqResult.classList.remove("hidden");
  }

  if (rem > 0 && !sqClientTimer) {
    sqClientTimer = setInterval(() => {
      const r = Math.max(0, (act.timeLimit || 15) - Math.floor((Date.now() - act.roundStartedAt) / 1000));
      sqTimerEl.textContent = r > 0 ? r : "終了";
      if (r <= 0) { clearInterval(sqClientTimer); sqClientTimer = null; }
    }, 1000);
  }
}

// 実名入力後にゲーム開始
sqRealname.addEventListener("change", () => {
  if (/^.+_.+/.test(sqRealname.value.trim())) {
    sessionStorage.setItem("peerRealname", sqRealname.value.trim());
    // Re-render if activity is active
    if (activityState.type === "speed-quiz") renderStudentSpeedQuiz(activityState);
  }
});

// ========================================
// ピアフィードバック（学生側）
// ========================================

const peerRealname = document.getElementById("peerRealname");
const peerCriteriaList = document.getElementById("peerCriteriaList");
const peerCommentInput = document.getElementById("peerCommentInput");
const peerSubmitBtn = document.getElementById("peerSubmitBtn");
const peerError = document.getElementById("peerError");
const peerSubmitted = document.getElementById("peerSubmitted");

// sessionStorageに実名を保存
const savedRealname = sessionStorage.getItem("peerRealname");
if (savedRealname) peerRealname.value = savedRealname;

peerRealname.addEventListener("input", () => {
  const valid = /^.+_.+/.test(peerRealname.value.trim());
  peerRealname.classList.toggle("valid", valid);
  sessionStorage.setItem("peerRealname", peerRealname.value.trim());
});

let peerRatings = [];

function renderStudentPeer(act) {
  peerPanel.classList.remove("hidden");
  document.getElementById("peerPresenterName").textContent = act.presenter;
  peerError.classList.add("hidden");
  peerSubmitted.classList.add("hidden");

  // 既に評価済みか
  const myEval = act.evaluations && act.evaluations[sessionId];
  if (myEval) {
    peerSubmitBtn.disabled = true;
    peerSubmitted.classList.remove("hidden");
    peerSubmitted.textContent = "評価済みです";
  } else {
    peerSubmitBtn.disabled = false;
  }

  const criteria = act.criteria || [];
  peerRatings = new Array(criteria.length).fill(0);
  peerCriteriaList.innerHTML = "";

  criteria.forEach((c, idx) => {
    const row = document.createElement("div");
    row.className = "peer-criterion";

    let starsHtml = "";
    for (let s = 1; s <= c.max; s++) {
      const filled = myEval && myEval.ratings && myEval.ratings[idx] >= s ? "filled" : "";
      starsHtml += `<button class="star-btn ${filled}" data-idx="${idx}" data-val="${s}">★</button>`;
    }

    row.innerHTML = `<span class="peer-criterion-name">${escapeHtml(c.name)}</span><div class="star-rating">${starsHtml}</div>`;
    peerCriteriaList.appendChild(row);
  });

  if (myEval && myEval.comment) {
    peerCommentInput.value = myEval.comment;
    peerCommentInput.disabled = true;
  } else {
    peerCommentInput.value = "";
    peerCommentInput.disabled = false;
  }
}

// スター選択
peerCriteriaList.addEventListener("click", (e) => {
  const btn = e.target.closest(".star-btn");
  if (!btn || peerSubmitBtn.disabled) return;
  const idx = parseInt(btn.dataset.idx);
  const val = parseInt(btn.dataset.val);
  peerRatings[idx] = val;

  // 同行のスター表示を更新
  const row = btn.closest(".peer-criterion");
  row.querySelectorAll(".star-btn").forEach((s) => {
    s.classList.toggle("filled", parseInt(s.dataset.val) <= val);
  });
});

// 送信
peerSubmitBtn.addEventListener("click", async () => {
  if (peerSubmitBtn.disabled) return;
  const name = peerRealname.value.trim();

  // 実名バリデーション: 学籍番号_名前
  if (!/^.+_.+/.test(name)) {
    peerError.textContent = "「学籍番号_名前」の形式で入力してください（例: A1234_山田太郎）";
    peerError.classList.remove("hidden");
    return;
  }

  // 全項目に評価があるか
  if (peerRatings.some((r) => r === 0)) {
    peerError.textContent = "全ての評価項目を選択してください";
    peerError.classList.remove("hidden");
    return;
  }

  peerError.classList.add("hidden");
  peerSubmitBtn.disabled = true;

  try {
    await db.ref(`rooms/${roomCode}/activity/evaluations/${sessionId}`).set({
      name: name,
      ratings: peerRatings,
      comment: peerCommentInput.value.trim(),
    });
    peerSubmitted.classList.remove("hidden");
    peerSubmitted.textContent = "評価を送信しました!";
    peerCommentInput.disabled = true;
  } catch (_) {
    peerError.textContent = "送信に失敗しました";
    peerError.classList.remove("hidden");
    peerSubmitBtn.disabled = false;
  }
});

// ========================================
// コメント送信
// ========================================

postForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  if (sendBtn.disabled) return;
  const text = commentInput.value.trim();
  if (!text || isCooldown || isPaused || isClosed) return;
  sendBtn.disabled = true;

  if (containsNGWord(text)) {
    postStatus.textContent = "不適切な表現が含まれています";
    postStatus.style.color = "#ef4444";
    setTimeout(() => { postStatus.textContent = ""; }, 3000);
    return;
  }

  sendBtn.disabled = true;
  isCooldown = true;

  try {
    const commentData = {
      text: text,
      timestamp: firebase.database.ServerValue.TIMESTAMP,
      sid: sessionId,
    };
    if (replyTo) {
      commentData.replyTo = replyTo.text;
    }
    const nick = nicknameInput.value.trim();
    if (nick) {
      commentData.nickname = nick;
    }
    if (currentGroup) {
      commentData.group = currentGroup;
    }

    await db.ref(`rooms/${roomCode}/comments`).push(commentData);

    commentInput.value = "";
    clearReply();
    postStatus.textContent = "送信しました!";
    postStatus.style.color = "#22c55e";

    cooldownFill.style.transition = "none";
    cooldownFill.style.width = "100%";
    requestAnimationFrame(() => {
      cooldownFill.style.transition = `width ${COOLDOWN_MS}ms linear`;
      cooldownFill.style.width = "0%";
    });

    setTimeout(() => {
      isCooldown = false;
      if (!isPaused && !isClosed) sendBtn.disabled = false;
      postStatus.textContent = "";
    }, COOLDOWN_MS);
  } catch (e) {
    postStatus.textContent = "送信に失敗しました";
    postStatus.style.color = "#ef4444";
    isCooldown = false;
    sendBtn.disabled = false;
  }
});
})();

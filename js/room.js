// ルーム作成・参加ロジック

const createRoomBtn = document.getElementById("createRoomBtn");
const joinRoomBtn = document.getElementById("joinRoomBtn");
const roomCodeInput = document.getElementById("roomCodeInput");
const codeLengthSelect = document.getElementById("codeLength");
const adminPinInput = document.getElementById("adminPin");

async function hashPin(pin) {
  const data = new TextEncoder().encode(pin);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 指定桁数のルームコードを生成（重複チェック付き）
async function generateUniqueRoomCode(digits) {
  const min = Math.pow(10, digits - 1);
  const max = Math.pow(10, digits) - 1;
  for (let i = 0; i < 10; i++) {
    const code = String(Math.floor(min + Math.random() * (max - min + 1)));
    const snapshot = await db.ref(`rooms/${code}`).once("value");
    if (!snapshot.exists()) return code;
  }
  throw new Error("ルームコード生成に失敗しました");
}

// ルーム作成
createRoomBtn.addEventListener("click", async () => {
  createRoomBtn.disabled = true;
  createRoomBtn.textContent = "作成中...";

  const digits = parseInt(codeLengthSelect.value) || 4;
  const pin = adminPinInput.value.trim();
  if (pin.length < 4) {
    alert("管理PINは4桁以上で設定してください。");
    createRoomBtn.disabled = false;
    createRoomBtn.textContent = "ルームを作成する";
    return;
  }

  try {
    const capacity = await ConnectionLimit.ensureAppCapacity();
    if (!capacity.allowed) {
      alert(capacity.message);
      createRoomBtn.disabled = false;
      createRoomBtn.textContent = "ルームを作成する";
      return;
    }

    const roomCode = await generateUniqueRoomCode(digits);
    const pinHash = await hashPin(pin);
    await db.ref(`rooms/${roomCode}`).set({
      createdAt: firebase.database.ServerValue.TIMESTAMP,
      settings: { mode: "flow", paused: false, closed: false },
      adminPinHash: pinHash,
    });
    sessionStorage.setItem(`pin_${roomCode}`, pinHash);
    window.location.href = `display.html?room=${roomCode}`;
  } catch (e) {
    alert("ルームの作成に失敗しました。Firebase設定を確認してください。");
    createRoomBtn.disabled = false;
    createRoomBtn.textContent = "ルームを作成する";
  }
});

// ルーム参加
joinRoomBtn.addEventListener("click", () => joinRoom());
roomCodeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") joinRoom();
});

async function joinRoom() {
  const code = roomCodeInput.value.trim();
  if (!/^\d{4,6}$/.test(code)) {
    alert("4〜6桁の数字を入力してください。");
    return;
  }

  joinRoomBtn.disabled = true;
  joinRoomBtn.textContent = "確認中...";

  try {
    const capacity = await ConnectionLimit.ensureAppCapacity();
    if (!capacity.allowed) {
      alert(capacity.message);
      return;
    }

    const snapshot = await db.ref(`rooms/${code}`).once("value");
    if (!snapshot.exists()) {
      alert("ルームが見つかりません。コードを確認してください。");
    } else if (snapshot.val().settings?.closed) {
      alert("このルームは終了しています。");
    } else {
      const roomCapacity = await ConnectionLimit.ensureRoomStudentCapacity(code);
      if (!roomCapacity.allowed) {
        alert(roomCapacity.message);
        return;
      }
      window.location.href = `post.html?room=${code}`;
    }
  } catch (e) {
    alert("接続に失敗しました。Firebase設定を確認してください。");
  } finally {
    joinRoomBtn.disabled = false;
    joinRoomBtn.textContent = "参加";
  }
}

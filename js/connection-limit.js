// Firebase Spark plan protection.
// Spark has a 100 simultaneous Realtime Database connection limit, so keep a
// small buffer for the teacher screen, refreshes, and short-lived checks.
const CONNECTION_LIMIT_CONFIG = {
  appConnectionLimit: 95,
  roomStudentLimit: 90,
  staleAfterMs: 2 * 60 * 60 * 1000,
  heartbeatMs: 60 * 1000,
  path: "_appConnections",
};

(function () {
  function createConnectionId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  async function pruneAndCountAppConnections() {
    const ref = db.ref(CONNECTION_LIMIT_CONFIG.path);
    const snapshot = await ref.once("value");
    const cutoff = Date.now() - CONNECTION_LIMIT_CONFIG.staleAfterMs;
    const staleUpdates = {};
    let count = 0;

    snapshot.forEach((child) => {
      const value = child.val() || {};
      if (typeof value.lastSeen === "number" && value.lastSeen < cutoff) {
        staleUpdates[child.key] = null;
      } else {
        count++;
      }
    });

    if (Object.keys(staleUpdates).length > 0) {
      await ref.update(staleUpdates);
    }

    return count;
  }

  function buildFullMessage(count) {
    return [
      "現在、無料枠の同時接続上限に近づいているため、新しい接続を停止しました。",
      `現在の接続数: ${count} / ${CONNECTION_LIMIT_CONFIG.appConnectionLimit}`,
      "少し時間をおいてから再度お試しください。",
    ].join("\n");
  }

  function buildRoomFullMessage(count) {
    return [
      "このルームは参加上限に達しています。",
      `現在の参加数: ${count} / ${CONNECTION_LIMIT_CONFIG.roomStudentLimit}`,
      "教員に確認するか、少し時間をおいてから再度お試しください。",
    ].join("\n");
  }

  function releaseConnection(state) {
    if (!state || state.released) return;
    state.released = true;
    if (state.heartbeatId) clearInterval(state.heartbeatId);
    state.ref.remove();
  }

  async function registerAppConnection(page, roomCode) {
    const beforeCount = await pruneAndCountAppConnections();
    if (beforeCount >= CONNECTION_LIMIT_CONFIG.appConnectionLimit) {
      return {
        allowed: false,
        count: beforeCount,
        limit: CONNECTION_LIMIT_CONFIG.appConnectionLimit,
        message: buildFullMessage(beforeCount),
      };
    }

    const id = createConnectionId();
    const ref = db.ref(`${CONNECTION_LIMIT_CONFIG.path}/${id}`);
    const state = { id, ref, heartbeatId: null, released: false };
    const payload = {
      page: page || "unknown",
      roomCode: roomCode || "",
      lastSeen: firebase.database.ServerValue.TIMESTAMP,
      userAgent: navigator.userAgent.slice(0, 120),
    };

    await ref.set(payload);
    ref.onDisconnect().remove();

    const afterCount = await pruneAndCountAppConnections();
    if (afterCount > CONNECTION_LIMIT_CONFIG.appConnectionLimit) {
      releaseConnection(state);
      return {
        allowed: false,
        count: afterCount,
        limit: CONNECTION_LIMIT_CONFIG.appConnectionLimit,
        message: buildFullMessage(afterCount),
      };
    }

    state.heartbeatId = setInterval(() => {
      ref.update({ lastSeen: firebase.database.ServerValue.TIMESTAMP });
    }, CONNECTION_LIMIT_CONFIG.heartbeatMs);

    window.addEventListener("beforeunload", () => releaseConnection(state));

    return {
      allowed: true,
      id,
      count: afterCount,
      limit: CONNECTION_LIMIT_CONFIG.appConnectionLimit,
      release: () => releaseConnection(state),
    };
  }

  async function ensureAppCapacity() {
    const count = await pruneAndCountAppConnections();
    return {
      allowed: count < CONNECTION_LIMIT_CONFIG.appConnectionLimit,
      count,
      limit: CONNECTION_LIMIT_CONFIG.appConnectionLimit,
      message: buildFullMessage(count),
    };
  }

  async function ensureRoomStudentCapacity(roomCode) {
    const snapshot = await db.ref(`rooms/${roomCode}`).once("value");
    if (!snapshot.exists()) {
      return {
        allowed: false,
        count: 0,
        limit: CONNECTION_LIMIT_CONFIG.roomStudentLimit,
        message: "ルームが見つかりません。コードを確認してください。",
      };
    }
    if (snapshot.val().settings?.closed) {
      return {
        allowed: false,
        count: 0,
        limit: CONNECTION_LIMIT_CONFIG.roomStudentLimit,
        message: "このルームは終了しています。",
      };
    }

    const count = snapshot.child("participants").numChildren();
    return {
      allowed: count < CONNECTION_LIMIT_CONFIG.roomStudentLimit,
      count,
      limit: CONNECTION_LIMIT_CONFIG.roomStudentLimit,
      message: buildRoomFullMessage(count),
    };
  }

  window.ConnectionLimit = {
    config: CONNECTION_LIMIT_CONFIG,
    ensureAppCapacity,
    ensureRoomStudentCapacity,
    registerAppConnection,
  };
})();

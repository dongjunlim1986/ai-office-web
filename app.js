(() => {
  const CFG = window.AI_OFFICE_CONFIG || {};
  const API_BASE = (CFG.RELAY_API_BASE || "").replace(/\/+$/, "");

  const SS_TOKEN = "ai_office_session_token";
  const SS_EMAIL = "ai_office_user_email";
  const SS_MODE = "ai_office_meeting_mode";
  const SS_TURNS = "ai_office_meeting_turns";

  let directTarget = "agent-room";
  let meetingMode = sessionStorage.getItem(SS_MODE) === "meeting";
  let meetingTurns = Number(sessionStorage.getItem(SS_TURNS) || 4);
  if (![4, 6, 8].includes(meetingTurns)) meetingTurns = 4;

  let hiddenIds = new Set();
  let lastHiddenBackup = null;
  let feedTimer = null;
  let directTimer = null;

  const $ = (id) => document.getElementById(id);

  function getToken() {
    return sessionStorage.getItem(SS_TOKEN) || "";
  }

  function logout(msg = "") {
    sessionStorage.removeItem(SS_TOKEN);
    sessionStorage.removeItem(SS_EMAIL);
    clearInterval(feedTimer);
    clearInterval(directTimer);
    $("app").classList.add("hidden");
    $("login-gate").classList.remove("hidden");
    $("login-error").textContent = msg;
  }

  async function api(path, opts = {}) {
    const token = getToken();
    const headers = Object.assign(
      { "Content-Type": "application/json" },
      opts.headers || {},
      token ? { Authorization: `Bearer ${token}` } : {}
    );
    const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
    if (res.status === 401) {
      logout("세션이 만료되었습니다. 다시 로그인해 주세요.");
      throw new Error("401");
    }
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`${res.status}: ${txt}`);
    }
    return res.json();
  }

  // Google Sign-In
  window.handleCredentialResponse = async (response) => {
    try {
      $("login-error").textContent = "";
      const res = await fetch(`${API_BASE}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_token: response.credential })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        $("login-error").textContent = err.detail || "허용되지 않은 계정이거나 로그인 오류입니다.";
        return;
      }
      const data = await res.json();
      sessionStorage.setItem(SS_TOKEN, data.token);
      sessionStorage.setItem(SS_EMAIL, data.email || "");
      enterApp();
    } catch (e) {
      $("login-error").textContent = "릴레이 서버에 연결할 수 없습니다.";
    }
  };

  function initGoogle() {
    if (window.google && window.google.accounts && CFG.GOOGLE_CLIENT_ID) {
      window.google.accounts.id.initialize({
        client_id: CFG.GOOGLE_CLIENT_ID,
        callback: window.handleCredentialResponse
      });
      window.google.accounts.id.renderButton($("gsi-btn"), {
        theme: "outline", size: "large", width: 280
      });
    } else {
      setTimeout(initGoogle, 300);
    }
  }

  function stripMeetingHeader(text) {
    return (text || "").replace(/^\[자동 회의 \d+\/\d+\]\s*/i, "").trim();
  }

  function formatTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function syncComposerUI() {
    $("mode-single").classList.toggle("active", !meetingMode);
    $("mode-meeting").classList.toggle("active", meetingMode);
    $("turn-pills").classList.toggle("hidden", !meetingMode);
    document.querySelectorAll(".turn-pill").forEach((p) => {
      p.classList.toggle("active", Number(p.dataset.turns) === meetingTurns);
    });
    if (meetingMode) {
      $("composer-hint").textContent = `자동 회의 모드 (${meetingTurns}턴) · 뮤즈와 피클AI가 번갈아 회의합니다.`;
      $("room-input").placeholder = `자동 회의(${meetingTurns}턴) 주제를 입력하세요`;
    } else {
      $("composer-hint").textContent = "1회 질문 모드 · 에이전트 방에 한 번 질문합니다.";
      $("room-input").placeholder = "에이전트 방에 보낼 질문을 입력하세요";
    }
  }

  function renderFeed(items) {
    const feed = $("chat-feed");
    const visible = items.filter((it) => !hiddenIds.has(it.id));
    let html = "";
    let hasPending = false;

    for (const it of visible) {
      if (it.status === "pending") hasPending = true;
      const isMeeting = (it.max_turns || 1) >= 2;
      const turnBadge = isMeeting ? `<span class="turn-tag">회의 ${it.turn_index}/${it.max_turns}</span>` : "";

      if (it.turn_index === 1 || !isMeeting) {
        const cleanMsg = it.turn_index === 1 && isMeeting ? stripMeetingHeader(it.message) : it.message;
        html += `
          <div class="msg-row me">
            <div class="avatar av-me">나</div>
            <div class="msg-col">
              <div class="sender-line">${turnBadge}<span>나</span></div>
              <div class="bubble b-me">${escapeHtml(cleanMsg)}</div>
              <div class="time-meta">${formatTime(it.created_at)}</div>
            </div>
          </div>`;
      } else {
        const targetName = it.source === "pickle" ? "피클AI" : "메타 뮤즈";
        html += `
          <div class="relay-badge-row">
            <span class="relay-badge">🤝 회의 ${it.turn_index}/${it.max_turns} · ${targetName}에게 전달 중</span>
          </div>`;
      }

      if (it.status === "done" && it.reply) {
        const isPickle = it.source === "pickle";
        const cls = isPickle ? "pickle" : "muse";
        const label = isPickle ? "피클AI" : "메타 뮤즈";
        const av = isPickle ? "ㅍ" : "ㅁ";
        html += `
          <div class="msg-row">
            <div class="avatar av-${cls}">${av}</div>
            <div class="msg-col">
              <div class="sender-line"><span>${label}</span>${turnBadge}</div>
              <div class="bubble b-${cls}">${escapeHtml(it.reply)}</div>
              <div class="time-meta">${formatTime(it.replied_at)}</div>
            </div>
          </div>`;
      }
    }

    feed.innerHTML = html || `<div class="relay-badge-row"><span class="relay-badge">아직 대화가 없어요. 첫 주제를 보내보세요.</span></div>`;
    $("room-status").textContent = hasPending ? "다음 답변을 기다려요" : "28초마다 자동 동기화";
    feed.scrollTop = feed.scrollHeight;
  }

  function renderDirect(items) {
    const list = $("direct-list");
    const singles = items.filter((it) => (it.max_turns || 1) === 1).reverse();
    list.innerHTML = singles.map((it) => {
      const targetName = it.source === "pickle" ? "피클AI" : "메타 뮤즈";
      const status = it.status === "done" ? "완료" : "대기 중";
      return `
        <div class="direct-card">
          <div class="dc-top"><span>${targetName} · ${status}</span><span>${formatTime(it.created_at)}</span></div>
          <div class="dc-q">${escapeHtml(it.message)}</div>
          ${it.reply ? `<div class="dc-a">${escapeHtml(it.reply)}</div>` : `<div class="dc-a" style="color:#6B7280">다음 답변을 기다려요</div>`}
        </div>`;
    }).join("") || `<div class="relay-badge-row"><span class="relay-badge">지시 내역이 없습니다.</span></div>`;
  }

  async function refreshFeed() {
    try {
      const data = await api("/api/agent-chat/feed");
      renderFeed(data.items || []);
      renderDirect(data.items || []);
    } catch (_) {}
  }

  async function pollRepliesAndAck() {
    try {
      const data = await api("/api/muse-chat/replies?unacked_only=true");
      const unacked = data.items || [];
      if (unacked.length > 0) {
        await api("/api/muse-chat/ack", {
          method: "POST",
          body: JSON.stringify({ ids: unacked.map((x) => x.id) })
        });
        await refreshFeed();
      }
    } catch (_) {}
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function enterApp() {
    $("login-gate").classList.add("hidden");
    $("app").classList.remove("hidden");
    $("user-email").textContent = sessionStorage.getItem(SS_EMAIL) || "";
    syncComposerUI();
    refreshFeed();
    clearInterval(feedTimer);
    clearInterval(directTimer);
    feedTimer = setInterval(refreshFeed, 28000);
    directTimer = setInterval(pollRepliesAndAck, 25000);
  }

  // Events
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      $("panel-" + t.dataset.tab).classList.add("active");
    });
  });

  $("mode-single").addEventListener("click", () => {
    meetingMode = false;
    sessionStorage.setItem(SS_MODE, "single");
    syncComposerUI();
  });

  $("mode-meeting").addEventListener("click", () => {
    meetingMode = true;
    sessionStorage.setItem(SS_MODE, "meeting");
    syncComposerUI();
  });

  document.querySelectorAll(".turn-pill").forEach((p) => {
    p.addEventListener("click", () => {
      meetingTurns = Number(p.dataset.turns);
      sessionStorage.setItem(SS_TURNS, String(meetingTurns));
      syncComposerUI();
    });
  });

  document.querySelectorAll(".target-btn").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll(".target-btn").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      directTarget = b.dataset.target;
    });
  });

  $("room-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("room-input").value.trim();
    if (!text) return;
    $("room-input").value = "";
    const turns = meetingMode ? meetingTurns : 1;
    await api("/api/muse-chat/send", {
      method: "POST",
      body: JSON.stringify({
        message: text,
        source: meetingMode ? "agent-room" : "agent-room",
        meeting_turns: turns,
        topic: text
      })
    });
    await refreshFeed();
  });

  $("direct-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("direct-input").value.trim();
    if (!text) return;
    $("direct-input").value = "";
    await api("/api/muse-chat/send", {
      method: "POST",
      body: JSON.stringify({
        message: text,
        source: directTarget,
        meeting_turns: 1
      })
    });
    await refreshFeed();
  });

  $("btn-clear-view").addEventListener("click", async () => {
    const data = await api("/api/agent-chat/feed").catch(() => ({ items: [] }));
    lastHiddenBackup = new Set(hiddenIds);
    (data.items || []).forEach((x) => hiddenIds.add(x.id));
    $("btn-restore-view").classList.remove("hidden");
    renderFeed(data.items || []);
  });

  $("btn-restore-view").addEventListener("click", async () => {
    hiddenIds = lastHiddenBackup || new Set();
    lastHiddenBackup = null;
    $("btn-restore-view").classList.add("hidden");
    await refreshFeed();
  });

  $("btn-sync").addEventListener("click", refreshFeed);
  $("btn-logout").addEventListener("click", () => logout(""));

  if (getToken()) {
    enterApp();
  } else {
    initGoogle();
  }
})();

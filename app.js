(() => {
  const CFG = window.AI_OFFICE_CONFIG || {};
  const API_BASE = (CFG.RELAY_API_BASE || "").replace(/\/+$/, "");

  const SS_TOKEN = "ai_office_session_token";
  const SS_EMAIL = "ai_office_user_email";
  const SS_MODE = "ai_office_meeting_mode";
  const SS_TURNS = "ai_office_meeting_turns";
  const SS_DIRECT_MODE = "ai_office_direct_mode";
  const SS_DIRECT_TARGET = "ai_office_direct_target";
  const SS_HEAD_TARGETS = "ai_office_head_targets";

  const AGENTS = {
    claude: { label: "클로드", short: "👑", role: "head" },
    pickle: { label: "피클AI", short: "ㅍ" },
    muse: { label: "메타 뮤즈", short: "ㅁ" },
    gemini: { label: "제미나이", short: "ㄱ" },
    grok: { label: "그록", short: "그" }
  };
  const ALIAS = { web: "muse", "agent-room": "muse", agent_room: "muse" };
  const WORKERS = ["pickle", "muse", "gemini", "grok"];
  const JOB_STATUS = {
    dispatched: "배분됨",
    running: "진행 중",
    reviewing: "종합 대기",
    completed: "완료"
  };

  let meetingMode = sessionStorage.getItem(SS_MODE) === "meeting";
  let meetingTurns = Number(sessionStorage.getItem(SS_TURNS) || 5);
  if (![5, 10].includes(meetingTurns)) meetingTurns = 5;

  let directMode = sessionStorage.getItem(SS_DIRECT_MODE) || "head";
  if (!["head", "single"].includes(directMode)) directMode = "head";
  let directTarget = sessionStorage.getItem(SS_DIRECT_TARGET) || "claude";
  let headTargets = new Set(
    (sessionStorage.getItem(SS_HEAD_TARGETS) || WORKERS.join(",")).split(",").filter((x) => WORKERS.includes(x))
  );
  if (!headTargets.size) headTargets = new Set(WORKERS);

  let feedFilter = "all";
  let hiddenIds = new Set();
  let lastHiddenBackup = null;
  let feedTimer = null;
  let directTimer = null;
  let jobsTimer = null;
  let lastItems = [];

  const $ = (id) => document.getElementById(id);

  if (window.AwardKit) AwardKit.init();

  function fmtBriefDate(iso) {
    const d = iso ? new Date(iso) : new Date();
    const dd = isNaN(d.getTime()) ? new Date() : d;
    const wd = ["일", "월", "화", "수", "목", "금", "토"];
    return `${dd.getMonth() + 1}월 ${dd.getDate()}일 ${wd[dd.getDay()]}요일`;
  }

  /* 최종 종합 판별: kind=summary, 완료된 summary_request, 그리고 회의 뒤 자동화가 남기는
     '[클로드 최종 종합] …' 지시 답변까지 같은 어워드 브리핑으로 조판한다. */
  function isSummaryItem(it) {
    const kind = it.kind || "instruction";
    if (kind === "summary") return true;
    if (kind === "summary_request") return it.status === "done" && !!it.reply;
    if (kind === "instruction" && agentOf(it.source) === "claude" && it.status === "done" && it.reply) {
      const msg = String(it.message || "");
      const ttl = String(it.title || "");
      return /^\s*\[\s*클로드\s*최종\s*(?:종합|브리핑)\s*\]/.test(msg) || /클로드\s*최종\s*(?:종합|브리핑)\s*$/.test(ttl);
    }
    return false;
  }

  function awardRender(src, opts) {
    if (window.AwardKit) return AwardKit.render(src, opts);
    return `<div class="aw-fallback">${escapeHtml(src)}</div>`;
  }

  function getToken() {
    return sessionStorage.getItem(SS_TOKEN) || "";
  }

  function agentOf(source) {
    const key = ALIAS[source] || source;
    return AGENTS[key] ? key : "muse";
  }

  function agentLabel(source) {
    return AGENTS[agentOf(source)].label;
  }

  function logout(msg = "") {
    sessionStorage.removeItem(SS_TOKEN);
    sessionStorage.removeItem(SS_EMAIL);
    clearInterval(feedTimer);
    clearInterval(directTimer);
    clearInterval(jobsTimer);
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

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function agentChip(source, extra = "") {
    const id = agentOf(source);
    const crown = id === "claude" ? " 👑" : "";
    return `<span class="agent-chip chip-${id} ${extra}">${AGENTS[id].label}${crown}</span>`;
  }

  // --- Composer UI -----------------------------------------------------------
  function syncComposerUI() {
    $("mode-single").classList.toggle("active", !meetingMode);
    $("mode-meeting").classList.toggle("active", meetingMode);
    $("turn-pills").classList.toggle("hidden", !meetingMode);
    document.querySelectorAll(".turn-pill").forEach((p) => {
      p.classList.toggle("active", Number(p.dataset.turns) === meetingTurns);
    });
    if (meetingMode) {
      $("composer-hint").textContent = `자동 회의 모드 (${meetingTurns}턴) · 뮤즈 → 피클 → 제미나이 → 그록 → 클로드 순으로 이어집니다.`;
      $("room-input").placeholder = `자동 회의(${meetingTurns}턴) 주제를 입력하세요`;
    } else {
      $("composer-hint").textContent = "질문은 클로드(헤드)가 받아 조율합니다.";
      $("room-input").placeholder = "방에 보낼 질문을 입력하세요";
    }
  }

  function syncDirectUI() {
    $("direct-mode-head").classList.toggle("active", directMode === "head");
    $("direct-mode-single").classList.toggle("active", directMode === "single");
    $("head-targets").classList.toggle("hidden", directMode !== "head");
    $("single-targets").classList.toggle("hidden", directMode !== "single");
    document.querySelectorAll("[data-head]").forEach((b) => {
      b.classList.toggle("active", headTargets.has(b.dataset.head));
    });
    document.querySelectorAll("[data-target]").forEach((b) => {
      b.classList.toggle("active", b.dataset.target === directTarget);
    });
    if (directMode === "head") {
      $("direct-hint").textContent = "헤드 모드 · 클로드가 일을 쪼개 배분하고 결과를 모아 종합합니다.";
      $("direct-input").placeholder = "클로드에게 지시하면 하위 AI에게 나눠 배분합니다";
    } else {
      $("direct-hint").textContent = "직접 지시 모드 · 선택한 AI의 큐로 바로 전달합니다.";
      $("direct-input").placeholder = "선택한 AI에게 보낼 지시를 입력하세요";
    }
  }

  // --- Room feed -------------------------------------------------------------
  function meetingBadge(it) {
    const parts = (it.participants && it.participants.length ? it.participants : Object.keys(AGENTS))
      .map((a) => {
        const active = a === agentOf(it.source) ? "active" : "";
        const crown = a === "claude" ? "👑" : "";
        return `<span class="flow-chip ${active} chip-${a}">${crown}${AGENTS[a] ? AGENTS[a].label : a}</span>`;
      })
      .join("");
    return `
      <div class="relay-badge-row">
        <div class="flow-box">
          <div class="relay-badge">🤝 회의 ${it.turn_index}/${it.max_turns} · ${agentLabel(it.source)} 차례</div>
          <div class="flow-chips">${parts}</div>
        </div>
      </div>`;
  }

  function renderFeed(items) {
    lastItems = items;
    const feed = $("chat-feed");
    let visible = items.filter((it) => !hiddenIds.has(it.id));
    if (feedFilter !== "all") {
      visible = visible.filter((it) => agentOf(it.source) === feedFilter);
    }
    let html = "";
    let hasPending = false;

    for (const it of visible) {
      if (it.status === "pending") hasPending = true;
      const isMeeting = (it.max_turns || 1) >= 2;
      const turnBadge = isMeeting ? `<span class="turn-tag">회의 ${it.turn_index}/${it.max_turns}</span>` : "";
      const kind = it.kind || "instruction";
      const summaryLike = isSummaryItem(it);

      if (kind === "task") {
        html += `
          <div class="relay-badge-row">
            <span class="relay-badge head-badge">🧠 클로드 → ${agentLabel(it.source)} 작업 배분${it.job_id ? " · " + escapeHtml(it.job_id) : ""}</span>
          </div>`;
      } else if (kind === "summary_request") {
        html += `
          <div class="relay-badge-row">
            <span class="relay-badge head-badge">🧠 종합 요청 · 모든 보고 도착 → 클로드</span>
          </div>`;
      } else if (isMeeting) {
        if (it.turn_index === 1) {
          html += `
            <div class="msg-row me">
              <div class="avatar av-me">나</div>
              <div class="msg-col">
                <div class="sender-line">${turnBadge}<span>회의 주제</span></div>
                <div class="bubble b-me">${escapeHtml(stripMeetingHeader(it.message))}</div>
                <div class="time-meta">${formatTime(it.created_at)}</div>
              </div>
            </div>`;
        } else {
          html += meetingBadge(it);
        }
      } else if (!summaryLike) {
        const fromLabel = it.batch_id ? "전체 지시" : agentLabel(it.source);
        html += `
          <div class="msg-row me">
            <div class="avatar av-me">나</div>
            <div class="msg-col">
              <div class="sender-line"><span>${escapeHtml(fromLabel)}에게</span>${agentChip(it.source)}</div>
              <div class="bubble b-me">${escapeHtml(it.message)}</div>
              <div class="time-meta">${formatTime(it.created_at)}</div>
            </div>
          </div>`;
      }

      if (it.status === "done" && it.reply) {
        const id = agentOf(it.source);
        const content = summaryLike
          ? awardRender(it.reply, { id: "item:" + it.id, date: fmtBriefDate(it.replied_at || it.created_at) })
          : escapeHtml(it.reply);
        html += `
          <div class="msg-row">
            <div class="avatar av-${id}">${AGENTS[id].short}</div>
            <div class="msg-col">
              <div class="sender-line">${agentChip(it.source)}${turnBadge}${summaryLike ? '<span class="turn-tag">최종 종합</span>' : ""}</div>
              <div class="bubble b-${id}${summaryLike ? " bubble-summary" : ""}">${content}</div>
              <div class="time-meta">${formatTime(it.replied_at)}</div>
            </div>
          </div>`;
      } else if (it.status === "pending" && kind !== "task" && kind !== "summary_request") {
        html += `<div class="relay-badge-row"><span class="relay-badge">⏳ ${agentLabel(it.source)} 응답 대기</span></div>`;
      }
    }

    const feedHtml = html || `<div class="relay-badge-row"><span class="relay-badge">아직 대화가 없어요. 첫 주제를 보내보세요.</span></div>`;
    /* 20~28초 폴링마다 통째로 갈아 끼우면 복사 '복사됨', 코드 펼침, 계산자 재생이 초기화된다.
       내용이 바뀐 경우에만 교체한다. */
    if (feed._lastHtml !== feedHtml) { feed.innerHTML = feedHtml; feed._lastHtml = feedHtml; if (window.AwardKit) AwardKit.sync(feed); }
    $("room-status").textContent = hasPending ? "답변을 기다리는 중" : "28초마다 자동 동기화";
    feed.scrollTop = feed.scrollHeight;
    renderCrew(items);
  }

  function renderCrew(items) {
    const counts = {};
    for (const a of Object.keys(AGENTS)) counts[a] = 0;
    for (const it of items) {
      if (it.status === "pending") counts[agentOf(it.source)] += 1;
    }
    document.querySelectorAll("[data-crew]").forEach((el) => {
      const a = el.dataset.crew;
      const badge = el.querySelector(".crew-count");
      if (badge) badge.remove();
      if (counts[a] > 0) {
        const span = document.createElement("i");
        span.className = "crew-count";
        span.textContent = counts[a];
        el.appendChild(span);
      }
    });
  }

  // --- Jobs (orchestration) --------------------------------------------------
  function renderJobs(jobs) {
    const list = $("job-list");
    if (!jobs.length) {
      const empty = `<div class="relay-badge-row"><span class="relay-badge">아직 배분된 작업이 없습니다.</span></div>`;
      if (list._lastHtml !== empty) { list.innerHTML = empty; list._lastHtml = empty; if (window.AwardKit) AwardKit.sync(list); }
      return;
    }
    const jobsHtml = jobs.map((job) => {
      const status = JOB_STATUS[job.status] || job.status;
      const tasks = (job.tasks || []).map((t) => {
        const done = t.status === "done";
        return `
          <div class="job-task ${done ? "done" : "wait"}">
            <div class="jt-line">
              ${agentChip(t.agent)}
              <span class="jt-state">${done ? "보고 완료" : "대기 중"}</span>
            </div>
            ${done && t.reply ? `<div class="jt-reply">${escapeHtml(t.reply)}</div>` : ""}
          </div>`;
      }).join("");
      const summary = job.summary
        ? `<div class="job-summary">${awardRender(job.summary, { id: "job:" + job.id, date: fmtBriefDate(job.summarized_at || job.updated_at || job.created_at) })}</div>`
        : job.status === "reviewing"
        ? `<div class="job-wait">🧠 클로드가 종합을 작성 중입니다.</div>`
        : "";
      return `
        <div class="job-card">
          <div class="jc-top">
            <span class="jc-title">${escapeHtml(job.title || job.brief || "")}</span>
            <span class="jc-status st-${job.status}">${status}</span>
          </div>
          <div class="jc-brief">${escapeHtml(job.brief || "")}</div>
          ${summary}
          <div class="jc-tasks">${tasks}</div>
          <div class="jc-meta">${escapeHtml(job.id)} · ${formatTime(job.created_at)} · 배분 ${job.targets.length}명</div>
        </div>`;
    }).join("");
    /* 같으면 DOM을 그대로 두어 복사/펼침/계산자 상태를 지킨다 */
    if (list._lastHtml !== jobsHtml) { list.innerHTML = jobsHtml; list._lastHtml = jobsHtml; if (window.AwardKit) AwardKit.sync(list); }
  }

  async function refreshJobs() {
    try {
      const data = await api("/api/relay/jobs?limit=20");
      renderJobs(data.jobs || []);
    } catch (_) {}
  }

  function renderDirect(items) {
    const list = $("direct-list");
    const singles = items
      .filter((it) => (it.max_turns || 1) === 1 && (it.kind || "instruction") !== "task")
      .slice()
      .reverse()
      .slice(0, 30);
    list.innerHTML = singles.map((it) => {
      const status = it.status === "done" ? "완료" : "대기 중";
      return `
        <div class="direct-card">
          <div class="dc-top"><span>${agentChip(it.source)} · ${status}</span><span>${formatTime(it.created_at)}</span></div>
          <div class="dc-q">${escapeHtml(it.message)}</div>
          ${it.reply ? `<div class="dc-a">${escapeHtml(it.reply)}</div>` : `<div class="dc-a" style="color:#6B7280">다음 답변을 기다려요</div>`}
        </div>`;
    }).join("") || `<div class="relay-badge-row"><span class="relay-badge">지시 내역이 없습니다.</span></div>`;
  }

  async function refreshFeed() {
    try {
      const data = await api("/api/relay/feed");
      renderFeed(data.items || []);
      renderDirect(data.items || []);
    } catch (_) {}
  }

  async function pollRepliesAndAck() {
    try {
      const data = await api("/api/relay/replies?unacked_only=true");
      const unacked = data.items || [];
      if (unacked.length > 0) {
        await api("/api/relay/ack", {
          method: "POST",
          body: JSON.stringify({ ids: unacked.map((x) => x.id) })
        });
        await refreshFeed();
        await refreshJobs();
      }
    } catch (_) {}
  }

  function enterApp() {
    $("login-gate").classList.add("hidden");
    $("app").classList.remove("hidden");
    $("user-email").textContent = sessionStorage.getItem(SS_EMAIL) || "";
    syncComposerUI();
    syncDirectUI();
    refreshFeed();
    refreshJobs();
    clearInterval(feedTimer);
    clearInterval(directTimer);
    clearInterval(jobsTimer);
    feedTimer = setInterval(refreshFeed, 28000);
    directTimer = setInterval(pollRepliesAndAck, 25000);
    jobsTimer = setInterval(refreshJobs, 20000);
  }

  // --- Events ----------------------------------------------------------------
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      $("panel-" + t.dataset.tab).classList.add("active");
      if (t.dataset.tab === "direct") refreshJobs();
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

  document.querySelectorAll(".filter-btn").forEach((b) => {
    b.addEventListener("click", () => {
      feedFilter = b.dataset.filter;
      document.querySelectorAll(".filter-btn").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      renderFeed(lastItems);
    });
  });

  $("direct-mode-head").addEventListener("click", () => {
    directMode = "head";
    sessionStorage.setItem(SS_DIRECT_MODE, directMode);
    syncDirectUI();
  });

  $("direct-mode-single").addEventListener("click", () => {
    directMode = "single";
    sessionStorage.setItem(SS_DIRECT_MODE, directMode);
    syncDirectUI();
  });

  document.querySelectorAll("[data-head]").forEach((b) => {
    b.addEventListener("click", () => {
      const a = b.dataset.head;
      if (headTargets.has(a)) headTargets.delete(a);
      else headTargets.add(a);
      sessionStorage.setItem(SS_HEAD_TARGETS, Array.from(headTargets).join(","));
      syncDirectUI();
    });
  });

  document.querySelectorAll("[data-target]").forEach((b) => {
    b.addEventListener("click", () => {
      directTarget = b.dataset.target;
      sessionStorage.setItem(SS_DIRECT_TARGET, directTarget);
      syncDirectUI();
    });
  });

  $("room-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("room-input").value.trim();
    if (!text) return;
    $("room-input").value = "";
    const payload = { message: text, topic: text };
    if (meetingMode) {
      payload.meeting_turns = meetingTurns;
    } else {
      payload.meeting_turns = 1;
      payload.source = "claude";
    }
    try {
      await api("/api/relay/send", { method: "POST", body: JSON.stringify(payload) });
    } catch (err) {
      $("room-status").textContent = "전송 실패: " + String(err.message || err).slice(0, 80);
    }
    await refreshFeed();
  });

  $("direct-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("direct-input").value.trim();
    if (!text) return;
    $("direct-input").value = "";
    try {
      if (directMode === "head") {
        await api("/api/relay/dispatch", {
          method: "POST",
          body: JSON.stringify({
            message: text,
            title: text.slice(0, 80),
            targets: Array.from(headTargets)
          })
        });
        await refreshJobs();
      } else {
        await api("/api/relay/send", {
          method: "POST",
          body: JSON.stringify({ message: text, source: directTarget, meeting_turns: 1 })
        });
      }
    } catch (err) {
      $("direct-hint").textContent = "전송 실패: " + String(err.message || err).slice(0, 80);
      return;
    }
    await refreshFeed();
    await refreshJobs();
  });

  $("btn-clear-view").addEventListener("click", async () => {
    const data = await api("/api/relay/feed").catch(() => ({ items: [] }));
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

  $("btn-sync").addEventListener("click", () => {
    refreshFeed();
    refreshJobs();
  });
  $("btn-jobs-refresh").addEventListener("click", refreshJobs);
  $("btn-logout").addEventListener("click", () => logout(""));

  if (getToken()) {
    enterApp();
  } else {
    initGoogle();
  }
})();

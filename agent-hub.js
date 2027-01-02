(function () {
  "use strict";

  const STATUS_JSON_URL = "./data/agent_status.json";
  const POLL_INTERVAL_SEC = 60;
  const FETCH_TIMEOUT_MS = 10000;

  const ROBOT_PROFILES = {
    blue: {
      color: "blue",
      nickname: "藍寶",
      specialty: "情報",
      fullLabel: "藍寶（情報）",
      shortTitle: "藍寶",
      defaultRole: "美股收盤摘要、盤前掃描與風險情報"
    },
    purple: {
      color: "purple",
      nickname: "紫寶",
      specialty: "回測",
      fullLabel: "紫寶（回測）",
      shortTitle: "紫寶",
      defaultRole: "盤中訊號對齊、策略回測與參數壓測"
    },
    green: {
      color: "green",
      nickname: "綠寶",
      specialty: "巡邏",
      fullLabel: "綠寶（巡邏）",
      shortTitle: "綠寶",
      defaultRole: "收盤逐筆對帳、淨值巡邏與異常通報"
    },
    amber: {
      color: "amber",
      nickname: "稽核隊長",
      specialty: "稽核",
      fullLabel: "稽核隊長（Agent 4）",
      shortTitle: "稽核隊長",
      defaultRole: "全天候監督產出，核對正確性與隱私紅線"
    }
  };

  const state = {
    data: null,
    mode: "init",
    lastSyncAt: null,
    lastError: "",
    isFetching: false,
    countdown: POLL_INTERVAL_SEC,
    selectedRobotColor: "all",
    activeTab: "actions",
    resolvedExpanded: false,
    trackFilter: "all",
    queueViewFilter: "priority"
  };

  const el = {
    sourcePill: document.getElementById("sourcePill"),
    sourceLabel: document.getElementById("sourceLabel"),
    updatedChip: document.getElementById("updatedChip"),
    countdownChip: document.getElementById("countdownChip"),
    refreshBtn: document.getElementById("refreshBtn"),
    amberCard: document.getElementById("robotCard-amber"),
    amberOverdueBadge: document.getElementById("amberOverdueBadge"),
    robotsGrid: document.getElementById("robotsGrid"),
    robotHintText: document.getElementById("robotHintText"),
    clearRobotFilterTop: document.getElementById("clearRobotFilterTop"),
    tabPendingBadge: document.getElementById("tabPendingBadge"),
    tabAuditBadge: document.getElementById("tabAuditBadge"),
    tabQueueBadge: document.getElementById("tabQueueBadge"),
    pendingCountBadge: document.getElementById("pendingCountBadge"),
    inboxRobotFilterChip: document.getElementById("inboxRobotFilterChip"),
    inboxList: document.getElementById("inboxList"),
    resolvedActionsDetails: document.getElementById("resolvedActionsDetails"),
    resolvedActionsSummary: document.getElementById("resolvedActionsSummary"),
    resolvedInboxList: document.getElementById("resolvedInboxList"),
    auditLogCountBadge: document.getElementById("auditLogCountBadge"),
    deliverablesCountBadge: document.getElementById("deliverablesCountBadge"),
    deliverablesList: document.getElementById("deliverablesList"),
    auditLogList: document.getElementById("auditLogList"),
    queueCountBadge: document.getElementById("queueCountBadge"),
    queueRobotFilterChip: document.getElementById("queueRobotFilterChip"),
    qViewPriority: document.getElementById("qViewPriority"),
    qViewAll: document.getElementById("qViewAll"),
    qViewReject: document.getElementById("qViewReject"),
    trackFilterGroup: document.getElementById("trackFilterGroup"),
    queueTableBody: document.getElementById("queueTableBody"),
    endpointSummary: document.getElementById("endpointSummary"),
    hubToast: document.getElementById("hubToast")
  };

  function escapeHtml(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizePublicText(val) {
    if (val == null) return "";
    return String(val)
      .replace(/\d+\s*張\s*台積電(?:\s*\(2330\))?/g, "核心持股")
      .replace(/(?:我的|個人|本人)(?:持股|庫存|部位)\s*\d+(?:,\d{3})*(?:\.\d+)?\s*(?:張|股|萬|元)?/g, "核心持股")
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[已隱藏Email]")
      .replace(/(?<!\d)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/g, "[已隱藏電話]")
      .replace(/(?:AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|sk-[0-9A-Za-z]{20,})/g, "[已隱藏金鑰]");
  }

  function matchRobotColor(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (!s) return "";
    if (
      s.includes("amber") || s.includes("gold") || s.includes("qa") ||
      s.includes("稽核") || s.includes("agent4") || s.includes("agent 4") || s.includes("隊長")
    ) return "amber";
    if (
      s.includes("blue") || s.includes("sky") ||
      s.includes("藍") || s.includes("情報") || s.includes("情資") ||
      /\b(agent\s*1|agent1|a1)\b/.test(s)
    ) return "blue";
    if (
      s.includes("purple") || s.includes("violet") ||
      s.includes("紫") || s.includes("回測") || s.includes("研發") ||
      /\b(agent\s*2|agent2|a2)\b/.test(s)
    ) return "purple";
    if (
      s.includes("green") || s.includes("emerald") ||
      s.includes("綠") || s.includes("巡邏") || s.includes("維運") ||
      /\b(agent\s*3|agent3|a3)\b/.test(s)
    ) return "green";
    return "";
  }

  function normalizeColor(raw, idx) {
    const matched = matchRobotColor(raw);
    if (matched) return matched;
    const fallbackOrder = ["blue", "purple", "green", "amber"];
    return fallbackOrder[idx % 4];
  }

  function getRobotProfile(color) {
    return ROBOT_PROFILES[color] || ROBOT_PROFILES.blue;
  }

  function normalizeAgentStatus(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (["running", "active", "working", "busy", "online", "運作中", "執行中", "正在忙", "自動巡邏中", "自動情報運行中", "全天候監督把關中"].includes(s)) return "running";
    if (["standby", "ready", "waiting", "pending_setup", "pending", "待命", "準備接班", "待設定", "待啟動"].includes(s)) return "standby";
    if (["error", "failed", "blocked", "offline", "異常", "中斷", "遇到狀況"].includes(s)) return "error";
    return "idle";
  }

  function agentStatusLabel(status) {
    switch (status) {
      case "running": return "正在忙";
      case "standby": return "準備接班";
      case "error": return "遇到狀況";
      default: return "休息充電中";
    }
  }

  function normalizeQueueStatus(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (["done", "completed", "finished", "pass", "passed", "adopted", "已完成", "完成", "通過"].includes(s)) return "done";
    if (["reject", "rejected", "failed", "drop", "dropped", "淘汰", "已淘汰"].includes(s)) return "reject";
    if (["running", "in_progress", "active", "進行中", "執行中"].includes(s)) return "running";
    if (["review", "pending_review", "verify", "待審閱", "審閱中", "等你驗收"].includes(s)) return "review";
    if (["blocked", "error", "受阻", "異常", "卡住"].includes(s)) return "error";
    return "queued";
  }

  function queueStatusLabel(status) {
    switch (status) {
      case "done": return "已完成";
      case "reject": return "已淘汰";
      case "running": return "進行中";
      case "review": return "等你驗收";
      case "error": return "暫時卡住";
      default: return "排隊中";
    }
  }

  function queueStatusClass(status) {
    switch (status) {
      case "done": return "is-done";
      case "reject": return "is-error";
      case "running": return "is-running";
      case "review": return "is-review";
      case "error": return "is-error";
      default: return "is-idle";
    }
  }

  function normalizeActionStatus(act) {
    if (act && typeof act === "object") {
      if (act.done === true || String(act.done).toLowerCase() === "true") return "approved";
      if (act.done === false || String(act.done).toLowerCase() === "false") {
        if (!act.status && !act.Status) return "pending";
      }
    }
    const raw = (act && typeof act === "object") ? (act.status || act.Status) : act;
    const s = String(raw || "").trim().toLowerCase();
    if (["approved", "done", "accepted", "已核准", "已拍板", "已通過", "完成"].includes(s)) return "approved";
    if (["rejected", "declined", "cancelled", "已駁回", "已取消", "先不採用"].includes(s)) return "rejected";
    return "pending";
  }

  function priorityLabel(priority) {
    const raw = String(priority || "P1").trim();
    const p = raw.toUpperCase();
    if (p === "P0" || p === "URGENT" || p === "HIGH" || raw === "高" || raw === "急件") return { text: "急件", cls: "p0" };
    if (p === "P2" || p === "LOW" || raw === "低" || raw === "一般") return { text: "一般", cls: "p2" };
    return { text: "重要", cls: "p1" };
  }

  function formatTaipeiTime(isoOrStr) {
    if (!isoOrStr) return "--";
    const raw = String(isoOrStr).trim();
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(raw)) return raw;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    try {
      return new Intl.DateTimeFormat("zh-TW", {
        timeZone: "Asia/Taipei",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(d);
    } catch (_) {
      return d.toLocaleString("zh-TW");
    }
  }

  function parseAuditTimestamp(rawTime) {
    if (!rawTime) return -Infinity;
    const s = String(rawTime).trim();
    if (!s) return -Infinity;
    const naiveDt = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (naiveDt) {
      const y = naiveDt[1];
      const mo = naiveDt[2].padStart(2, "0");
      const da = naiveDt[3].padStart(2, "0");
      const hh = (naiveDt[4] || "00").padStart(2, "0");
      const mm = (naiveDt[5] || "00").padStart(2, "0");
      const ss = (naiveDt[6] || "00").padStart(2, "0");
      const ts = Date.parse(y + "-" + mo + "-" + da + "T" + hh + ":" + mm + ":" + ss + "+08:00");
      return Number.isFinite(ts) ? ts : -Infinity;
    }
    const ts = Date.parse(s);
    return Number.isFinite(ts) ? ts : -Infinity;
  }

  function formatAuditTime(rawTime) {
    const s = String(rawTime || "").trim();
    if (!s) return "--";
    const ts = parseAuditTimestamp(s);
    if (!Number.isFinite(ts)) return s;
    const d = new Date(ts);
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Taipei",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(d);
      const map = {};
      parts.forEach((p) => { map[p.type] = p.value; });
      if (map.year && map.month && map.day && map.hour && map.minute) {
        const hh = map.hour === "24" ? "00" : map.hour;
        return map.year + "-" + map.month + "-" + map.day + " " + hh + ":" + map.minute;
      }
    } catch (_) {
      // fallback below
    }
    return formatTaipeiTime(d.toISOString());
  }

  function renderRobotSvg(color, status) {
    const isErr = status === "error";
    if (color === "blue") {
      return (
        '<svg class="robot-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">' +
          '<line x1="32" y1="9" x2="32" y2="17" stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round"/>' +
          '<path d="M24 11 Q32 5 40 11" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" opacity="0.7"/>' +
          '<circle class="bot-antenna-dot" cx="32" cy="9" r="3.4" fill="' + (isErr ? "#fb7185" : "#38bdf8") + '"/>' +
          '<rect x="12" y="18" width="40" height="30" rx="11" fill="#132238" stroke="#38bdf8" stroke-width="2"/>' +
          '<rect x="7" y="27" width="4" height="11" rx="2" fill="#38bdf8" opacity="0.7"/>' +
          '<rect x="53" y="27" width="4" height="11" rx="2" fill="#38bdf8" opacity="0.7"/>' +
          '<rect x="17" y="24" width="30" height="14" rx="7" fill="#07101f" stroke="rgba(56,189,248,0.35)" stroke-width="1.2"/>' +
          '<circle cx="24" cy="31" r="3" fill="#7dd3fc"/><circle cx="40" cy="31" r="3" fill="#7dd3fc"/>' +
          '<path d="M27 42 Q32 45 37 42" stroke="#7dd3fc" stroke-width="2" stroke-linecap="round" fill="none"/>' +
          '<rect x="23" y="50" width="18" height="7" rx="3.5" fill="#162842" stroke="#38bdf8" stroke-width="1.6"/>' +
        "</svg>"
      );
    }
    if (color === "purple") {
      return (
        '<svg class="robot-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">' +
          '<line x1="23" y1="10" x2="26" y2="18" stroke="#c084fc" stroke-width="2.2" stroke-linecap="round"/>' +
          '<line x1="41" y1="10" x2="38" y2="18" stroke="#c084fc" stroke-width="2.2" stroke-linecap="round"/>' +
          '<circle class="bot-antenna-dot" cx="23" cy="10" r="3" fill="' + (isErr ? "#fb7185" : "#c084fc") + '"/>' +
          '<circle class="bot-antenna-dot" cx="41" cy="10" r="3" fill="' + (isErr ? "#fb7185" : "#c084fc") + '"/>' +
          '<rect x="12" y="18" width="40" height="30" rx="12" fill="#1d1430" stroke="#c084fc" stroke-width="2"/>' +
          '<rect x="16" y="24" width="32" height="14" rx="7" fill="#0d0918" stroke="rgba(192,132,252,0.35)" stroke-width="1.2"/>' +
          '<circle cx="24" cy="31" r="4.2" stroke="#d8b4fe" stroke-width="2" fill="#201136"/><circle cx="24" cy="31" r="1.8" fill="#e9d5ff"/>' +
          '<circle cx="40" cy="31" r="4.2" stroke="#d8b4fe" stroke-width="2" fill="#201136"/><circle cx="40" cy="31" r="1.8" fill="#e9d5ff"/>' +
          '<path d="M25 42 L29 42 L31 39.5 L33.5 44 L36 42 L39 42" stroke="#d8b4fe" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
          '<rect x="23" y="50" width="18" height="7" rx="3.5" fill="#23173a" stroke="#c084fc" stroke-width="1.6"/>' +
        "</svg>"
      );
    }
    if (color === "green") {
      return (
        '<svg class="robot-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">' +
          '<path d="M26 18 C26 11, 38 11, 38 18" fill="rgba(52,211,153,0.18)" stroke="#34d399" stroke-width="2"/>' +
          '<circle class="bot-antenna-dot" cx="32" cy="14" r="3" fill="' + (isErr ? "#fb7185" : "#34d399") + '"/>' +
          '<rect x="12" y="18" width="40" height="30" rx="11" fill="#0e2620" stroke="#34d399" stroke-width="2"/>' +
          '<rect x="17" y="24" width="30" height="14" rx="7" fill="#061411" stroke="rgba(52,211,153,0.35)" stroke-width="1.2"/>' +
          '<rect x="21" y="28" width="5.5" height="6.5" rx="2.7" fill="#6ee7b7"/><rect x="37.5" y="28" width="5.5" height="6.5" rx="2.7" fill="#6ee7b7"/>' +
          '<path d="M27 42 Q32 45 37 42" stroke="#6ee7b7" stroke-width="2" stroke-linecap="round" fill="none"/>' +
          '<path d="M26 50 L38 50 L36.5 56 L32 58 L27.5 56 Z" fill="#123229" stroke="#34d399" stroke-width="1.6" stroke-linejoin="round"/>' +
        "</svg>"
      );
    }
    return (
      '<svg class="robot-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">' +
        '<circle cx="32" cy="10" r="3.5" fill="#fbbf24" stroke="#fde68a" stroke-width="1"/>' +
        '<line x1="32" y1="13.5" x2="32" y2="18" stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round"/>' +
        '<rect x="11" y="18" width="42" height="30" rx="11" fill="#261f0c" stroke="#fbbf24" stroke-width="2"/>' +
        '<rect x="16" y="24" width="32" height="14" rx="7" fill="#0e0c05" stroke="rgba(251,191,36,0.38)" stroke-width="1.2"/>' +
        '<circle cx="24" cy="31" r="4" stroke="#fde68a" stroke-width="1.8" fill="#3d300d"/>' +
        '<line x1="27" y1="34" x2="30" y2="37" stroke="#fde68a" stroke-width="1.8" stroke-linecap="round"/>' +
        '<path d="M35 28 L39 34 L37 34 L41 37" stroke="#fbbf24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
        '<path d="M26 42 Q32 46 38 42" stroke="#fde68a" stroke-width="2" stroke-linecap="round" fill="none"/>' +
        '<rect x="22" y="50" width="20" height="7" rx="3.5" fill="#33290b" stroke="#fbbf24" stroke-width="1.6"/>' +
      "</svg>"
    );
  }

  function normalizePayload(raw) {
    if (!raw || typeof raw !== "object") throw new Error("資料格式不正確");
    if (raw.ok === false) throw new Error(raw.error || "雲端端點回傳錯誤");
    const root = raw.data && typeof raw.data === "object" && !Array.isArray(raw.data) ? raw.data : raw;
    const rawAgents = root.agents || root.Agents || [];
    const rawActions = root.actions || root.Actions || [];
    const rawQueue = root.queue || root.Queue || [];

    const agents = (Array.isArray(rawAgents) ? rawAgents : []).map((a, idx) => {
      const color = normalizeColor(
        a.accent || a.color || a.Color || a.id || a.short || a.name || a.Name,
        idx
      );
      const prof = getRobotProfile(color);
      const rawName = String(a.name || a.Name || a.agent || a.Agent || "").trim();
      const hasRobotNick = /藍寶|紫寶|綠寶|稽核隊長/.test(rawName);
      const displayName = hasRobotNick ? rawName : prof.shortTitle;
      const status = normalizeAgentStatus(a.status || a.Status || a.state);

      return {
        id: String(a.id || a.ID || a.agent_id || ("agent-" + color)),
        short: String(a.short || ""),
        raw_name: rawName || prof.shortTitle,
        name: displayName,
        nickname: prof.nickname,
        specialty: prof.specialty,
        full_label: prof.fullLabel,
        role: sanitizePublicText(a.engine || a.role || a.Role || a.desc || a.description || prof.defaultRole),
        schedule_text: sanitizePublicText(a.schedule || (color === "blue" ? "每日 09:30 ＋ 週日 20:00" : color === "purple" ? "每晚 23:30 排程" : color === "green" ? "交易日 16:40/20:00" : "24H 全天候守護")),
        color,
        status,
        status_label: String(a.status_label || "").trim() || agentStatusLabel(status),
        current_task: sanitizePublicText(a.current_task || a.task || a.Task || a.message || "目前待機中，等待下一次排程"),
        last_heartbeat: a.last_heartbeat || a.heartbeat || a.updated_at || a.UpdatedAt || "",
        last_run: sanitizePublicText(String(a.last_run || "").trim()),
        metric: sanitizePublicText(String(a.last_output || a.metric || a.Metric || a.summary || a.Summary || ""))
      };
    });

    const agentColorLookup = new Map();
    agents.forEach((ag) => {
      agentColorLookup.set(ag.id.toLowerCase(), ag.color);
      if (ag.short) agentColorLookup.set(ag.short.toLowerCase(), ag.color);
      agentColorLookup.set(ag.raw_name.toLowerCase(), ag.color);
      agentColorLookup.set(ag.name.toLowerCase(), ag.color);
      agentColorLookup.set(ag.nickname.toLowerCase(), ag.color);
    });

    function inferOwnerColorStrict(owner, explicitColor) {
      if (explicitColor) {
        const m = matchRobotColor(explicitColor);
        if (m) return m;
      }
      const direct = matchRobotColor(owner);
      if (direct) return direct;
      const key = String(owner || "").trim().toLowerCase();
      if (!key) return "";
      if (agentColorLookup.has(key)) return agentColorLookup.get(key);
      for (const [k, c] of agentColorLookup.entries()) {
        if (k && (key.includes(k) || k.includes(key))) return c;
      }
      return "";
    }

    const actions = (Array.isArray(rawActions) ? rawActions : []).map((act, idx) => {
      const rawOwner = String(act.owner || act.Owner || act.agent || act.Agent || "").trim();
      const matchedColor = inferOwnerColorStrict(rawOwner, act.owner_color || act.color);
      const ownerColor = matchedColor || "neutral";
      const ownerLabel = matchedColor ? getRobotProfile(matchedColor).fullLabel : (rawOwner || "系統");
      const rawOpts = act.options || act.Options || act.choices;
      let options = [];
      if (Array.isArray(rawOpts)) {
        options = rawOpts.map((x) => sanitizePublicText(String(x))).filter(Boolean);
      } else if (typeof rawOpts === "string" && rawOpts.trim()) {
        options = rawOpts.split(/[|/,、]/).map((s) => sanitizePublicText(s.trim())).filter(Boolean);
      }
      return {
        id: String(act.id || act.ID || ("ACT-" + String(idx + 1).padStart(3, "0"))),
        priority: String(act.priority || act.Priority || "中"),
        title: sanitizePublicText(act.title || act.Title || act.action || act.Action || "待確認項目"),
        summary: sanitizePublicText(act.detail || act.Detail || act.summary || act.Summary || act.note || ""),
        owner: ownerLabel,
        owner_color: ownerColor,
        status: normalizeActionStatus(act),
        created_at: act.created_at || act.CreatedAt || act.updated_at || act.UpdatedAt || "",
        options
      };
    });

    const queue = (Array.isArray(rawQueue) ? rawQueue : []).map((q, idx) => {
      const status = normalizeQueueStatus(q.status || q.Status);
      const rawProgVal = q.progress ?? q.Progress ?? q.pct;
      const hasProgress = rawProgVal !== undefined && rawProgVal !== null && rawProgVal !== "" && Number.isFinite(Number(rawProgVal));
      const progress = hasProgress
        ? Math.max(0, Math.min(100, Math.round(Number(rawProgVal))))
        : (status === "done" || status === "reject" ? 100 : status === "review" ? 85 : status === "running" ? 50 : 0);

      const rawOwner = String(q.owner || q.Owner || q.agent || q.Agent || "").trim();
      const matchedColor = inferOwnerColorStrict(rawOwner, q.owner_color || q.color);
      const ownerColor = matchedColor || "purple";
      const ownerLabel = matchedColor
        ? getRobotProfile(matchedColor).fullLabel
        : (rawOwner || getRobotProfile("purple").fullLabel);

      const rawTrack = String(q.track || q.Track || "").trim();
      const trackLabel = sanitizePublicText(String(q.track_label || rawTrack || (idx % 2 === 0 ? "軌道 A · 實盤維運" : "軌道 B · 策略研發")).trim());
      const isTrackB = /track[\s_-]*b|軌道\s*b|策略|總配置|左側/i.test(rawTrack + " " + trackLabel);
      const trackGroup = isTrackB ? "軌道 B" : "軌道 A";

      return {
        id: String(q.id || q.ID || ("Q-" + String(idx + 1).padStart(3, "0"))),
        track: trackLabel,
        track_group: trackGroup,
        is_track_b: isTrackB,
        title: sanitizePublicText(q.title || q.Title || q.task || q.Task || "未命名研發任務"),
        detail: sanitizePublicText(q.detail || q.Detail || q.summary || q.Summary || q.note || ""),
        owner: ownerLabel,
        owner_color: ownerColor,
        status,
        status_label: String(q.status_label || "").trim() || queueStatusLabel(status),
        has_progress: hasProgress,
        progress,
        output: sanitizePublicText(q.verdict || q.output || q.Output || q.result || q.Result || "—"),
        updated_at: q.updated_at || q.UpdatedAt || ""
      };
    });

    const rawDeliverables = root.deliverables || root.Deliverables || [];
    const deliverables = (Array.isArray(rawDeliverables) ? rawDeliverables : []).map((d, idx) => {
      const rawIssue = d.issue_number ?? d.issue ?? d.issueNumber;
      const issueNum = Number(String(rawIssue == null ? "" : rawIssue).replace(/^#/, ""));
      const rawAudit = String(d.audit_status || d.auditStatus || d.status || "PASSED").trim().toUpperCase();
      const auditState = ["FAILED", "REJECT", "REJECTED", "ERROR", "未過", "未通過"].includes(rawAudit)
        ? "failed"
        : ["PENDING", "WAITING", "REVIEW", "待稽核", "審核中"].includes(rawAudit)
          ? "pending"
          : "passed";
      const defaultAuditLabel = auditState === "passed"
        ? "稽核隊長已蓋章"
        : auditState === "pending"
          ? "等待稽核蓋章"
          : "稽核未過待重做";
      const rawFiles = d.files_changed || d.files || [];
      const filesChanged = Array.isArray(rawFiles)
        ? rawFiles.map(String).filter(Boolean)
        : (typeof rawFiles === "string" && rawFiles.trim() ? rawFiles.split(/[,，、\s]+/).filter(Boolean) : []);

      return {
        issue_number: Number.isFinite(issueNum) && issueNum > 0 ? Math.floor(issueNum) : 0,
        title: sanitizePublicText(String(d.title || d.Title || d.request || d.order || ("交辦成果 #" + (idx + 1))).trim()),
        summary: sanitizePublicText(String(d.summary || d.Summary || d.approach || d.detail || d.note || "").trim()),
        files_changed: filesChanged,
        audit_state: auditState,
        audit_label: String(d.audit_label || d.auditLabel || "").trim() || defaultAuditLabel,
        updated_at: d.updated_at || d.UpdatedAt || d.completed_at || d.created_at || ""
      };
    });

    deliverables.sort((a, b) => (Date.parse(b.updated_at || "") || 0) - (Date.parse(a.updated_at || "") || 0));

    const rawAuditLog = root.audit_log || root.auditLog || [];
    const auditLog = (Array.isArray(rawAuditLog) ? rawAuditLog : [])
      .map((l, idx) => {
        const rawTime = String(l.time || l.updated_at || "").trim();
        return {
          time: rawTime || "—",
          _ts: parseAuditTimestamp(rawTime),
          _idx: idx,
          target: String(l.target || l.id || ("ord" + (idx + 1))),
          item: sanitizePublicText(String(l.item || l.title || "審核項目")),
          evidence: sanitizePublicText(String(l.evidence || l.summary || "符合硬防呆與隱私紅線規範")),
          verdict: String(l.verdict || "✅ 放行")
        };
      })
      .sort((a, b) => {
        if (b._ts !== a._ts) return b._ts > a._ts ? 1 : -1;
        return a._idx - b._idx;
      })
      .map(({ _ts, _idx, ...rest }) => rest);

    return {
      updated_at: root.updated_at || root.UpdatedAt || raw.updated_at || new Date().toISOString(),
      agents,
      actions,
      queue,
      deliverables,
      audit_log: auditLog
    };
  }

  async function fetchJsonWithTimeout(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const sep = url.includes("?") ? "&" : "?";
      const reqUrl = url.includes("_t=") ? url : (url + sep + "_t=" + Date.now());
      const resp = await fetch(reqUrl, { method: "GET", redirect: "follow", signal: controller.signal });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      return await resp.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function syncData() {
    if (state.isFetching) return;
    state.isFetching = true;
    el.refreshBtn.disabled = true;

    try {
      const raw = await fetchJsonWithTimeout(STATUS_JSON_URL, FETCH_TIMEOUT_MS);
      state.data = normalizePayload(raw);
      state.mode = "live";
      state.lastSyncAt = new Date();
      state.lastError = "";
      renderAll();
    } catch (err) {
      state.mode = "error";
      state.lastError = err && err.message ? err.message : "無法載入資料";
      renderTelemetry();
    } finally {
      state.isFetching = false;
      state.countdown = POLL_INTERVAL_SEC;
      el.refreshBtn.disabled = false;
      renderCountdown();
    }
  }

  function toggleRobotFilter(color) {
    state.selectedRobotColor = state.selectedRobotColor === color ? "all" : color;
    renderRobotCards();
    renderFilterChips();
    renderInbox();
    renderQueueTable();
  }

  function clearRobotFilter() {
    if (state.selectedRobotColor === "all") return;
    state.selectedRobotColor = "all";
    renderRobotCards();
    renderFilterChips();
    renderInbox();
    renderQueueTable();
  }

  function renderTelemetry() {
    el.sourcePill.dataset.mode = state.mode === "init" ? "live" : state.mode;
    if (state.mode === "live") {
      el.sourceLabel.textContent = "資料已同步";
      el.endpointSummary.textContent = "資料來源：./data/agent_status.json";
    } else {
      el.sourceLabel.textContent = "讀取暫時失敗，稍後重試";
      el.endpointSummary.textContent = "讀取 ./data/agent_status.json 失敗（" + (state.lastError || "請稍候") + "），畫面上保留前一次有效內容";
    }
    if (state.data && state.data.updated_at) {
      el.updatedChip.textContent = "最後更新：" + formatTaipeiTime(state.data.updated_at);
    }
  }

  function renderCountdown() {
    el.countdownChip.textContent = state.isFetching ? "正在同步…" : state.countdown + " 秒後更新";
  }

  function renderFilterChips() {
    const chips = [el.clearRobotFilterTop, el.inboxRobotFilterChip, el.queueRobotFilterChip];
    if (state.selectedRobotColor === "all") {
      el.robotHintText.textContent = "點任一張機器人卡片，即可只看他的待拍板與研發進度";
      chips.forEach((c) => { c.classList.add("hidden"); c.innerHTML = ""; });
      return;
    }
    const prof = getRobotProfile(state.selectedRobotColor);
    el.robotHintText.textContent = "目前只顯示「" + prof.fullLabel + "」的待辦與進度";
    const chipHtml = '<span class="color-dot color-' + escapeHtml(prof.color) + '"></span>只看：' + escapeHtml(prof.fullLabel) + "　✕ 看全部";
    chips.forEach((c) => { c.innerHTML = chipHtml; c.classList.remove("hidden"); });
  }

  function resolveAgentKey(ag) {
    if (!ag || typeof ag !== "object") return "";
    const id = String(ag.id || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (id === "agent1" || id === "agent2" || id === "agent3" || id === "agent4") return id;
    if (ag.color === "blue") return "agent1";
    if (ag.color === "purple") return "agent2";
    if (ag.color === "green") return "agent3";
    if (ag.color === "amber") return "agent4";
    return "";
  }

  function getOverdueThresholdHours(agentKey, nowMs) {
    switch (agentKey) {
      case "agent1":
        return 28;
      case "agent2":
        return 8 * 24;
      case "agent3": {
        const tw = new Date(nowMs + 8 * 3600 * 1000);
        const day = tw.getUTCDay();
        const hour = tw.getUTCHours();
        const isWeekendWindow = day === 0 || day === 6 || (day === 1 && hour < 20);
        return isWeekendWindow ? 78 : 30;
      }
      case "agent4":
        return 14 * 24;
      default:
        return null;
    }
  }

  function getAgentOverdueInfo(ag, nowMs, auditLog) {
    const agentKey = resolveAgentKey(ag);
    const thresholdHours = getOverdueThresholdHours(agentKey, nowMs);
    if (!thresholdHours) {
      return { isOverdue: false, elapsedHours: null, thresholdHours: null, tooltip: "" };
    }

    let lastTs = parseAuditTimestamp(ag.last_heartbeat);
    if (agentKey === "agent4" && Array.isArray(auditLog)) {
      auditLog.forEach((entry) => {
        const ts = parseAuditTimestamp(entry && entry.time);
        if (Number.isFinite(ts) && ts > lastTs) lastTs = ts;
      });
    }

    if (!Number.isFinite(lastTs)) {
      return { isOverdue: false, elapsedHours: null, thresholdHours, tooltip: "" };
    }

    const elapsedMs = nowMs - lastTs;
    const elapsedHours = elapsedMs / (3600 * 1000);
    const isOverdue = elapsedMs > thresholdHours * 3600 * 1000;
    const thresholdLabel = thresholdHours >= 24 && thresholdHours % 24 === 0
      ? (thresholdHours / 24) + "d"
      : thresholdHours + "h";
    const elapsedLabel = elapsedHours >= 48
      ? (elapsedHours / 24).toFixed(1) + "d"
      : Math.max(0, elapsedHours).toFixed(1) + "h";
    const tooltip = isOverdue
      ? "已超過排程容許窗口（>" + thresholdLabel + "，最後更新：" + formatAuditTime(new Date(lastTs).toISOString()) + "，距今 " + elapsedLabel + "）"
      : "";

    return { isOverdue, elapsedHours, thresholdHours, tooltip };
  }

  function renderRobotCards() {
    const agents = state.data ? state.data.agents : [];
    const actions = state.data ? state.data.actions : [];
    const queue = state.data ? state.data.queue : [];
    const auditLog = state.data && Array.isArray(state.data.audit_log) ? state.data.audit_log : [];
    const nowMs = Date.now();

    if (el.amberCard) {
      const amberSelected = state.selectedRobotColor === "amber";
      const amberDimmed = state.selectedRobotColor !== "all" && !amberSelected;
      el.amberCard.classList.toggle("is-selected", amberSelected);
      el.amberCard.classList.toggle("is-dimmed", amberDimmed);
      el.amberCard.setAttribute("aria-pressed", amberSelected ? "true" : "false");
      const cue = el.amberCard.querySelector(".robot-filter-cue");
      if (cue) cue.textContent = amberSelected ? "已篩選" : "點擊篩選 →";
      const amberAgent = agents.find((ag) => ag.color === "amber");
      if (amberAgent) {
        const statusEl = el.amberCard.querySelector(".status-pill:not(.is-overdue)");
        const roleEl = el.amberCard.querySelector(".robot-role");
        const shiftEl = el.amberCard.querySelector(".robot-shift");
        if (statusEl) statusEl.textContent = amberAgent.status_label;
        if (roleEl) roleEl.textContent = amberAgent.role;
        if (shiftEl) shiftEl.textContent = amberAgent.schedule_text;
      }
      if (el.amberOverdueBadge) {
        const amberOverdue = amberAgent ? getAgentOverdueInfo(amberAgent, nowMs, auditLog) : { isOverdue: false, tooltip: "" };
        el.amberOverdueBadge.classList.toggle("hidden", !amberOverdue.isOverdue);
        if (amberOverdue.isOverdue && amberOverdue.tooltip) {
          el.amberOverdueBadge.title = amberOverdue.tooltip;
        } else {
          el.amberOverdueBadge.removeAttribute("title");
        }
      }
    }

    const subAgents = agents.filter((ag) => ag.color !== "amber");

    if (!subAgents.length) {
      el.robotsGrid.innerHTML = '<div class="bento-card empty-state" style="grid-column:1/-1;">目前沒有小幫手值班資料</div>';
      return;
    }

    el.robotsGrid.innerHTML = subAgents.map((ag) => {
      const isSelected = state.selectedRobotColor === ag.color;
      const isDimmed = state.selectedRobotColor !== "all" && !isSelected;
      const pillClass = ag.status === "running" ? "is-running" : ag.status === "standby" ? "is-standby" : ag.status === "error" ? "is-error" : "is-idle";
      const pendingCnt = actions.filter((a) => a.owner_color === ag.color && a.status === "pending").length;
      const activeQueueCnt = queue.filter((q) => q.owner_color === ag.color && q.status !== "done" && q.status !== "reject").length;
      const overdueInfo = getAgentOverdueInfo(ag, nowMs, auditLog);
      const overdueBadgeHtml = overdueInfo.isOverdue
        ? '<span class="status-pill is-overdue" role="status" title="' + escapeHtml(overdueInfo.tooltip) + '">⚠ 逾期未更新</span>'
        : "";

      return (
        '<button type="button" id="robotCard-' + escapeHtml(ag.color) + '" class="bento-card robot-card color-' + escapeHtml(ag.color) + " state-" + escapeHtml(ag.status) + (isSelected ? " is-selected" : "") + (isDimmed ? " is-dimmed" : "") + '" data-robot-color="' + escapeHtml(ag.color) + '" aria-pressed="' + (isSelected ? "true" : "false") + '">' +
          '<div class="robot-top">' +
            '<div class="robot-avatar color-' + escapeHtml(ag.color) + '">' + renderRobotSvg(ag.color, ag.status) + "</div>" +
            '<div class="robot-info">' +
              '<div class="robot-name-row"><span class="robot-name">' + escapeHtml(ag.name) + '</span><span class="robot-status-group">' + overdueBadgeHtml + '<span class="status-pill ' + pillClass + '">' + escapeHtml(ag.status_label) + "</span></span></div>" +
              '<div class="robot-role" title="' + escapeHtml(ag.role) + '">' + escapeHtml(ag.role) + "</div>" +
              '<div class="robot-shift" title="' + escapeHtml(ag.schedule_text) + '">' + escapeHtml(ag.schedule_text) + "</div>" +
            "</div>" +
          "</div>" +
          '<div class="robot-task-box"><span class="robot-task-lbl">手邊進度</span><span class="robot-task-txt">' + escapeHtml(ag.current_task) + "</span></div>" +
          '<div class="robot-stats-bar"><span style="flex:1 1 180px; min-width:0;">' + escapeHtml(ag.metric || "穩定值班中") + '</span><span class="robot-counts"><span class="mini-stat' + (pendingCnt > 0 ? " has-pending" : "") + '">待拍板 ' + pendingCnt + '</span><span class="mini-stat">待辦 ' + activeQueueCnt + "</span></span></div>" +
          '<div class="robot-foot"><span>更新：' + escapeHtml(formatTaipeiTime(ag.last_heartbeat)) + '</span><span class="robot-filter-cue">' + (isSelected ? "已篩選" : "點擊篩選 →") + "</span></div>" +
        "</button>"
      );
    }).join("");
  }

  let toastTimer = null;
  function showToast(msg) {
    if (!el.hubToast) return;
    el.hubToast.textContent = msg;
    el.hubToast.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hubToast.classList.remove("show");
    }, 3200);
  }

  function copyTextFallback(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      return true;
    } catch (_) {
      return false;
    }
  }

  function copyAndOpenGemini(actId, actTitle, btnEl) {
    const cleanId = String(actId || "").trim();
    const cleanTitle = String(actTitle || "").trim();
    const copyPayload = cleanTitle ? ("討論待辦 " + cleanId + "：" + cleanTitle) : cleanId;

    const onCopied = () => {
      showToast("已複製「" + cleanId + "」，已開啟 Gemini");
      if (btnEl) {
        const orig = btnEl.dataset.origLabel || "💬 討論";
        btnEl.dataset.origLabel = orig;
        btnEl.textContent = "✅ 已複製 " + cleanId;
        btnEl.classList.add("is-copied");
        setTimeout(() => {
          btnEl.textContent = orig;
          btnEl.classList.remove("is-copied");
        }, 2200);
      }
    };

    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(copyPayload).then(onCopied).catch(() => {
        copyTextFallback(copyPayload);
        onCopied();
      });
    } else {
      copyTextFallback(copyPayload);
      onCopied();
    }

    if (typeof window !== "undefined" && typeof window.open === "function") {
      window.open("https://gemini.google.com/app", "_blank", "noopener,noreferrer");
    }
  }

  function switchHubTab(tabName) {
    const allowed = ["actions", "audit", "queue"];
    state.activeTab = allowed.includes(tabName) ? tabName : "actions";
    document.querySelectorAll("[data-hub-tab]").forEach((btn) => {
      const isAct = btn.dataset.hubTab === state.activeTab;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
    });
    allowed.forEach((key) => {
      const panel = document.getElementById("tabPanel-" + key);
      if (panel) panel.classList.toggle("hidden", key !== state.activeTab);
    });
  }

  function buildInboxItemHtml(act) {
    const pri = priorityLabel(act.priority);
    const stClass = act.status === "pending" ? "is-review" : act.status === "approved" ? "is-done" : "is-error";
    const stText = act.status === "pending" ? "等你拍板" : act.status === "approved" ? "已通過" : "先不採用";
    const optsHtml = act.options.length ? '<div class="inbox-options"><span class="option-prefix">建議方案：</span>' + act.options.map((opt) => '<span class="option-chip">' + escapeHtml(opt) + "</span>").join("") + "</div>" : "";

    return (
      '<div class="inbox-item">' +
        '<span class="urgency-tag ' + pri.cls + '">' + escapeHtml(pri.text) + "</span>" +
        '<div class="inbox-main">' +
          '<div class="inbox-title-row"><span class="inbox-title">' + escapeHtml(act.title) + '</span><span class="inbox-id">' + escapeHtml(act.id) + "</span></div>" +
          '<div class="inbox-summary">' + escapeHtml(act.summary) + "</div>" +
          optsHtml +
        "</div>" +
        '<div class="inbox-aside">' +
          '<span class="status-pill ' + stClass + '">' + stText + "</span>" +
          '<button type="button" class="btn-discuss" data-discuss-id="' + escapeHtml(act.id) + '" data-discuss-title="' + escapeHtml(act.title) + '" title="複製待辦 ID 並開啟 Gemini 討論">💬 討論</button>' +
          '<span class="owner-inline"><span class="color-dot color-' + escapeHtml(act.owner_color) + '"></span>' + escapeHtml(act.owner) + "</span>" +
          '<span class="inbox-time">提報 ' + escapeHtml(formatTaipeiTime(act.created_at)) + "</span>" +
        "</div>" +
      "</div>"
    );
  }

  function renderInbox() {
    const actions = state.data ? state.data.actions : [];
    const byRobot = state.selectedRobotColor === "all" ? actions : actions.filter((a) => a.owner_color === state.selectedRobotColor);
    const pendingItems = byRobot.filter((a) => a.status === "pending");
    const resolvedItems = byRobot.filter((a) => a.status !== "pending");

    if (el.pendingCountBadge) el.pendingCountBadge.textContent = pendingItems.length + " 件等你決定";
    if (el.tabPendingBadge) el.tabPendingBadge.textContent = String(pendingItems.length);

    if (!pendingItems.length) {
      el.inboxList.innerHTML = '<div class="empty-state">目前沒有待你拍板的項目 🎉</div>';
    } else {
      el.inboxList.innerHTML = pendingItems.map(buildInboxItemHtml).join("");
    }

    if (el.resolvedActionsDetails && el.resolvedInboxList && el.resolvedActionsSummary) {
      if (!resolvedItems.length) {
        el.resolvedActionsDetails.classList.add("hidden");
        el.resolvedInboxList.innerHTML = "";
      } else {
        el.resolvedActionsDetails.classList.remove("hidden");
        el.resolvedActionsDetails.open = state.resolvedExpanded;
        el.resolvedActionsSummary.textContent = "已完成紀錄（" + resolvedItems.length + " 件）· 點擊展開／收合";
        el.resolvedInboxList.innerHTML = resolvedItems.map(buildInboxItemHtml).join("");
      }
    }
  }

  function renderTrackFilters() {
    const queue = state.data ? state.data.queue : [];
    const groups = Array.from(new Set(queue.map((q) => q.track_group)));
    if (state.trackFilter !== "all" && !groups.includes(state.trackFilter)) state.trackFilter = "all";

    const buttons = ['<button type="button" class="seg-btn' + (state.trackFilter === "all" ? " active" : "") + '" data-track-filter="all">全部軌道</button>'];
    groups.forEach((gr) => {
      buttons.push('<button type="button" class="seg-btn' + (state.trackFilter === gr ? " active" : "") + '" data-track-filter="' + escapeHtml(gr) + '">' + escapeHtml(gr) + "</button>");
    });
    el.trackFilterGroup.innerHTML = buttons.join("");
  }

  function getQueuePriorityRank(q) {
    const m = String(q.status_label || "").match(/優先\s*#?\s*([1-5])\b/);
    return m ? Number(m[1]) : 99;
  }

  function renderQueueTable() {
    const queue = state.data ? state.data.queue : [];
    const baseFiltered = queue.filter((q) => {
      if (state.selectedRobotColor !== "all" && q.owner_color !== state.selectedRobotColor) return false;
      if (state.trackFilter !== "all" && q.track_group !== state.trackFilter) return false;
      return true;
    });

    const prioItems = baseFiltered
      .filter((q) => getQueuePriorityRank(q) <= 5)
      .sort((a, b) => getQueuePriorityRank(a) - getQueuePriorityRank(b));
    const rejectItems = baseFiltered.filter((q) => q.status === "reject");

    if (el.qViewPriority) el.qViewPriority.textContent = "優先 #1–5 (" + prioItems.length + ")";
    if (el.qViewAll) el.qViewAll.textContent = "全部 (" + baseFiltered.length + ")";
    if (el.qViewReject) el.qViewReject.textContent = "REJECT (" + rejectItems.length + ")";

    const totalPrio = queue.filter((q) => getQueuePriorityRank(q) <= 5).length;
    if (el.tabQueueBadge) el.tabQueueBadge.textContent = totalPrio + "/" + queue.length;

    let filtered = baseFiltered;
    if (state.queueViewFilter === "priority") {
      filtered = prioItems;
    } else if (state.queueViewFilter === "reject") {
      filtered = rejectItems;
    }

    if (el.queueCountBadge) {
      el.queueCountBadge.textContent = filtered.length === queue.length
        ? "共 " + queue.length + " 筆"
        : "顯示 " + filtered.length + " / 共 " + queue.length + " 筆";
    }

    if (!filtered.length) {
      el.queueTableBody.innerHTML = '<tr><td colspan="5" class="empty-state">目前沒有符合篩選條件的回測項目。</td></tr>';
      return;
    }

    el.queueTableBody.innerHTML = filtered.map((q) => {
      const trackCls = q.is_track_b ? "track-b" : "track-a";
      const progText = q.has_progress ? (q.progress + "%") : (q.status === "reject" ? "已結案" : q.status === "done" ? "100%" : "待執行");
      const barFillCls = q.status === "reject" ? "progress-fill is-reject" : "progress-fill";

      return (
        "<tr>" +
          '<td><div class="track-cell"><span class="track-badge ' + trackCls + '">' + escapeHtml(q.track) + '</span><span class="task-id-mono">' + escapeHtml(q.id) + "</span></div></td>" +
          '<td><div class="task-title">' + escapeHtml(q.title) + "</div>" + (q.detail ? '<div class="task-detail">' + escapeHtml(q.detail) + "</div>" : "") + "</td>" +
          '<td><span class="owner-inline"><span class="color-dot color-' + escapeHtml(q.owner_color) + '"></span>' + escapeHtml(q.owner) + "</span></td>" +
          '<td><div class="progress-cell"><div class="progress-top"><span class="status-pill ' + queueStatusClass(q.status) + '">' + escapeHtml(q.status_label) + '</span><span class="progress-pct">' + escapeHtml(progText) + '</span></div><div class="progress-bar"><div class="' + barFillCls + '" style="width:' + escapeHtml(q.progress) + '%;"></div></div></div></td>' +
          '<td><div class="output-main">' + escapeHtml(q.output) + '</div><div class="output-time">' + escapeHtml(formatTaipeiTime(q.updated_at)) + "</div></td>" +
        "</tr>"
      );
    }).join("");
  }

  function updateAuditTabBadge() {
    if (!el.tabAuditBadge) return;
    const dLen = state.data && Array.isArray(state.data.deliverables) ? state.data.deliverables.length : 0;
    const lLen = state.data && Array.isArray(state.data.audit_log) ? state.data.audit_log.length : 0;
    el.tabAuditBadge.textContent = String(lLen + dLen);
  }

  function renderDeliverables() {
    const list = state.data && Array.isArray(state.data.deliverables) ? state.data.deliverables : [];
    if (el.deliverablesCountBadge) el.deliverablesCountBadge.textContent = "共 " + list.length + " 筆成果";
    updateAuditTabBadge();
    if (!el.deliverablesList) return;

    if (!list.length) {
      el.deliverablesList.innerHTML = '<div class="empty-state">目前還沒有完成驗收的交辦成果。</div>';
      return;
    }

    el.deliverablesList.innerHTML = list.map((item) => {
      const stampIcon = item.audit_state === "passed" ? "✅" : item.audit_state === "pending" ? "⏳" : "❌";
      const stampCls = "is-" + item.audit_state;
      const issueBadge = item.issue_number > 0 ? '<a class="deliverable-issue-link" href="https://github.com/chienhui1017-yes/e3a-audit/issues/' + escapeHtml(item.issue_number) + '" target="_blank" rel="noopener noreferrer">Issue #' + escapeHtml(item.issue_number) + "</a>" : '<span class="deliverable-issue-link">交辦紀錄</span>';
      const filesHtml = item.files_changed.length ? '<div class="deliverable-files">' + item.files_changed.map((f) => '<span class="file-chip">' + escapeHtml(f) + "</span>").join("") + "</div>" : "";

      return (
        '<div class="deliverable-item">' +
          '<div class="deliverable-main">' +
            '<div class="deliverable-title-row">' + issueBadge + '<span class="deliverable-title">' + escapeHtml(item.title) + "</span></div>" +
            '<div class="deliverable-summary">' + escapeHtml(item.summary || "已完成交辦調整並寫入紀錄。") + "</div>" +
            filesHtml +
          "</div>" +
          '<div class="deliverable-aside">' +
            '<span class="audit-stamp ' + stampCls + '">' + stampIcon + " " + escapeHtml(item.audit_label) + "</span>" +
            '<span class="deliverable-time">驗收 ' + escapeHtml(formatTaipeiTime(item.updated_at)) + "</span>" +
          "</div>" +
        "</div>"
      );
    }).join("");
  }

  function renderAuditLog() {
    const logList = state.data && Array.isArray(state.data.audit_log) ? state.data.audit_log : [];
    if (el.auditLogCountBadge) el.auditLogCountBadge.textContent = "共 " + logList.length + " 筆";
    updateAuditTabBadge();
    if (!el.auditLogList) return;
    if (!logList.length) {
      el.auditLogList.innerHTML = '<div class="empty-state">目前尚無審核紀錄。</div>';
      return;
    }
    el.auditLogList.innerHTML = logList.map((log) => {
      const isPass = log.verdict.includes("✅") || log.verdict.includes("放行");
      const stampCls = isPass ? "is-passed" : "is-failed";
      const displayTime = formatAuditTime(log.time);
      return (
        '<div class="audit-log-item">' +
          '<div class="audit-log-main">' +
            '<div class="audit-log-title-row"><span class="deliverable-issue-link">' + escapeHtml(log.target) + '</span><span class="audit-log-title">' + escapeHtml(log.item) + "</span></div>" +
            '<div class="audit-log-summary"><strong>白話證據：</strong>' + escapeHtml(log.evidence) + "</div>" +
          "</div>" +
          '<div class="audit-log-aside">' +
            '<span class="audit-stamp ' + stampCls + '">' + escapeHtml(log.verdict) + "</span>" +
            '<span class="audit-log-time" title="原始時間：' + escapeHtml(log.time) + '">審核 ' + escapeHtml(displayTime) + "</span>" +
          "</div>" +
        "</div>"
      );
    }).join("");
  }

  function renderAll() {
    renderTelemetry();
    renderFilterChips();
    renderRobotCards();
    renderInbox();
    renderDeliverables();
    renderAuditLog();
    renderTrackFilters();
    renderQueueTable();
  }

  el.refreshBtn.addEventListener("click", () => { syncData(); });

  document.body.addEventListener("click", (ev) => {
    const discussBtn = ev.target.closest("[data-discuss-id]");
    if (discussBtn) {
      ev.stopPropagation();
      copyAndOpenGemini(discussBtn.dataset.discussId, discussBtn.dataset.discussTitle, discussBtn);
      return;
    }
    const tabBtn = ev.target.closest("[data-hub-tab]");
    if (tabBtn) {
      switchHubTab(tabBtn.dataset.hubTab);
      return;
    }
    const card = ev.target.closest("[data-robot-color]");
    if (card) {
      toggleRobotFilter(card.dataset.robotColor);
    }
  });

  if (el.resolvedActionsDetails) {
    el.resolvedActionsDetails.addEventListener("toggle", () => {
      state.resolvedExpanded = el.resolvedActionsDetails.open;
    });
  }

  [el.clearRobotFilterTop, el.inboxRobotFilterChip, el.queueRobotFilterChip].forEach((btn) => {
    if (btn) btn.addEventListener("click", clearRobotFilter);
  });

  document.querySelectorAll("[data-queue-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-queue-view]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.queueViewFilter = btn.dataset.queueView;
      renderQueueTable();
    });
  });

  el.trackFilterGroup.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-track-filter]");
    if (!btn) return;
    state.trackFilter = btn.dataset.trackFilter;
    renderTrackFilters();
    renderQueueTable();
  });

  switchHubTab(state.activeTab);
  syncData();
  setInterval(() => {
    if (!state.isFetching) {
      state.countdown -= 1;
      if (state.countdown <= 0) {
        syncData();
      } else {
        renderCountdown();
      }
    }
  }, 1000);
})();

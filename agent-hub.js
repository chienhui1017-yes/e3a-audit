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
    briefingTypeFilter: "all",
    briefingTickerFilter: "all",
    actionFilter: "pending",
    trackFilter: "all",
    queueStatusFilter: "all"
  };

  const el = {
    sourcePill: document.getElementById("sourcePill"),
    sourceLabel: document.getElementById("sourceLabel"),
    updatedChip: document.getElementById("updatedChip"),
    countdownChip: document.getElementById("countdownChip"),
    refreshBtn: document.getElementById("refreshBtn"),
    amberCard: document.getElementById("robotCard-amber"),
    robotsGrid: document.getElementById("robotsGrid"),
    robotHintText: document.getElementById("robotHintText"),
    clearRobotFilterTop: document.getElementById("clearRobotFilterTop"),
    briefingsCountBadge: document.getElementById("briefingsCountBadge"),
    briefingClearFilterChip: document.getElementById("briefingClearFilterChip"),
    briefingTickerSelect: document.getElementById("briefingTickerSelect"),
    briefingsList: document.getElementById("briefingsList"),
    pendingCountBadge: document.getElementById("pendingCountBadge"),
    inboxRobotFilterChip: document.getElementById("inboxRobotFilterChip"),
    inboxList: document.getElementById("inboxList"),
    deliverablesCountBadge: document.getElementById("deliverablesCountBadge"),
    deliverablesList: document.getElementById("deliverablesList"),
    auditLogList: document.getElementById("auditLogList"),
    queueCountBadge: document.getElementById("queueCountBadge"),
    queueRobotFilterChip: document.getElementById("queueRobotFilterChip"),
    trackFilterGroup: document.getElementById("trackFilterGroup"),
    queueStatusSelect: document.getElementById("queueStatusSelect"),
    queueTableBody: document.getElementById("queueTableBody"),
    endpointSummary: document.getElementById("endpointSummary")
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

  function pickField(obj, keys, fallback) {
    if (!obj || typeof obj !== "object") return fallback || "";
    const lowerMap = {};
    Object.keys(obj).forEach((k) => {
      lowerMap[k.toLowerCase().trim()] = obj[k];
    });
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== "") {
        return obj[k];
      }
      const lk = k.toLowerCase();
      if (lowerMap[lk] !== undefined && lowerMap[lk] !== null && String(lowerMap[lk]).trim() !== "") {
        return lowerMap[lk];
      }
    }
    return fallback || "";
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

  function normalizeBriefingType(rawType, title, program) {
    const combined = (String(rawType || "") + " " + String(title || "") + " " + String(program || "")).toLowerCase();
    if (
      /\b(weekly|week|wk)\b/.test(combined) ||
      combined.includes("週總結") ||
      combined.includes("周總結") ||
      combined.includes("週報") ||
      combined.includes("周報") ||
      combined.includes("每週") ||
      combined.includes("每周") ||
      combined.includes("週日總結")
    ) {
      return "weekly";
    }
    return "daily";
  }

  function parseTickersList(rawTickers, fallbackText) {
    const seen = new Map();
    function addToken(tok) {
      const cleaned = sanitizePublicText(String(tok || "").replace(/^#/, "").trim());
      if (!cleaned) return;
      const lower = cleaned.toLowerCase();
      if (["無", "none", "n/a", "na", "-", "—", "無特定標的", "大盤"].includes(lower) && cleaned !== "大盤") return;
      if (!seen.has(lower)) seen.set(lower, cleaned);
    }

    if (Array.isArray(rawTickers)) {
      rawTickers.forEach(addToken);
    } else if (typeof rawTickers === "string" && rawTickers.trim()) {
      rawTickers
        .split(/[,，、\/|;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach(addToken);
    }

    if (!seen.size && fallbackText) {
      const txt = sanitizePublicText(fallbackText);
      const namedCodeRe = /([\u4e00-\u9fa5A-Za-z0-9]{1,12}\s*\((?:[0-9]{4,6}[A-Z]?|[A-Z]{2,5})\))/g;
      let m;
      while ((m = namedCodeRe.exec(txt)) !== null) {
        addToken(m[1].replace(/\s+/g, " "));
      }
      if (!seen.size) {
        const bareCodeRe = /\b((?:00\d{2,4}[A-Z]?|[1-9]\d{3})|(?:NVDA|TSM|AAPL|MSFT|AMZN|GOOG|GOOGL|META|AMD|AVGO|QQQ|SPY|SOX|VOO|VT))\b/g;
        while ((m = bareCodeRe.exec(txt)) !== null) {
          addToken(m[1]);
        }
      }
    }

    return Array.from(seen.values());
  }

  function stanceClass(stance) {
    const s = String(stance || "").trim().toLowerCase();
    if (!s) return "";
    if (s.includes("多") || s.includes("樂觀") || s.includes("正向") || s.includes("bull")) return "is-bull";
    if (s.includes("空") || s.includes("悲觀") || s.includes("負向") || s.includes("bear")) return "is-bear";
    if (s.includes("謹慎") || s.includes("觀望") || s.includes("警戒") || s.includes("風險") || s.includes("caution")) return "is-caution";
    return "";
  }

  function parseDateScore(str) {
    if (!str) return 0;
    const normalized = String(str).trim().replace(/\//g, "-");
    const ts = Date.parse(normalized);
    if (!Number.isNaN(ts)) return ts;
    const m = normalized.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (m) {
      return Date.UTC(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4] || 0),
        Number(m[5] || 0)
      );
    }
    return 0;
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
    const rawBriefings = root.briefings || root.Briefings || [];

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

    const briefings = (Array.isArray(rawBriefings) ? rawBriefings : []).map((b, idx) => {
      const rawType = pickField(b, ["session", "type", "category", "period", "kind", "類型", "分類", "週期", "報告類型"], "");
      const showName = sanitizePublicText(pickField(b, ["show_name", "showName", "program", "source", "channel", "show", "節目", "節目名稱", "來源", "頻道"], "")).trim();
      const title = sanitizePublicText(pickField(b, ["video_title", "videoTitle", "title", "headline", "subject", "topic", "標題", "主題"], "")).trim();
      const summary = sanitizePublicText(pickField(b, ["summary", "tldr", "abstract", "key_takeaway", "摘要", "重點摘要", "一句話重點", "核心結論"], "")).trim();
      const content = sanitizePublicText(pickField(b, ["content", "body", "detail", "highlights", "key_points", "notes", "內容", "全文", "詳細內容", "重點", "重點整理", "說明"], "")).trim();
      const dateStr = String(pickField(b, ["date", "publish_date", "published_at", "created_at", "updated_at", "日期", "發布日期", "時間", "更新時間"], "")).trim();
      const stance = sanitizePublicText(pickField(b, ["stance", "sentiment", "tone", "view", "情緒", "多空", "觀點", "市場看法"], "")).trim();
      const rawStatus = String(pickField(b, ["status", "Status", "狀態"], "")).trim();
      const isNoUpdate = /^(no_update|not_updated|none|skip)$/i.test(rawStatus) || /沒更新|無更新|未更新/.test(rawStatus);
      const rawUrl = String(pickField(b, ["url", "link", "video_url", "source_url", "連結", "網址"], "")).trim();
      const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : "";
      const rawTickers = pickField(b, ["tickers", "ticker", "symbols", "symbol", "stocks", "targets", "tags", "標的", "相關標的", "個股", "股票", "焦點標的", "關注標的"], "");
      const bType = normalizeBriefingType(rawType, title, showName);
      const tickers = isNoUpdate && !String(rawTickers || "").trim()
        ? []
        : parseTickersList(rawTickers, title + " " + summary);
      const displayShowName = showName || (bType === "weekly" ? "藍寶週總結" : "藍寶日報");

      return {
        id: String(pickField(b, ["id", "ID", "編號"], "BRF-" + String(idx + 1).padStart(3, "0"))),
        row_order: Number(b._row) || (idx + 1),
        type: bType,
        type_label: bType === "weekly" ? "週總結" : "每日",
        show_name: displayShowName,
        program: displayShowName,
        is_no_update: isNoUpdate,
        title: title && title !== displayShowName ? title : "",
        summary,
        content: content && content !== summary ? content : "",
        tickers,
        stance,
        date: dateStr,
        date_score: parseDateScore(dateStr),
        url: safeUrl
      };
    });

    briefings.sort((a, b) => {
      if (b.date_score !== a.date_score) return b.date_score - a.date_score;
      return b.row_order - a.row_order;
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
    const auditLog = (Array.isArray(rawAuditLog) ? rawAuditLog : []).map((l, idx) => ({
      time: String(l.time || l.updated_at || "2026-12-30 00:00"),
      target: String(l.target || l.id || ("ord" + (idx + 1))),
      item: sanitizePublicText(String(l.item || l.title || "審核項目")),
      evidence: sanitizePublicText(String(l.evidence || l.summary || "符合硬防呆與隱私紅線規範")),
      verdict: String(l.verdict || "✅ 放行")
    }));

    return {
      updated_at: root.updated_at || root.UpdatedAt || raw.updated_at || new Date().toISOString(),
      agents,
      actions,
      queue,
      briefings,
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

  function renderRobotCards() {
    const agents = state.data ? state.data.agents : [];
    const actions = state.data ? state.data.actions : [];
    const queue = state.data ? state.data.queue : [];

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
        const statusEl = el.amberCard.querySelector(".status-pill");
        const roleEl = el.amberCard.querySelector(".robot-role");
        const shiftEl = el.amberCard.querySelector(".robot-shift");
        if (statusEl) statusEl.textContent = amberAgent.status_label;
        if (roleEl) roleEl.textContent = amberAgent.role;
        if (shiftEl) shiftEl.textContent = amberAgent.schedule_text;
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

      return (
        '<button type="button" id="robotCard-' + escapeHtml(ag.color) + '" class="bento-card robot-card color-' + escapeHtml(ag.color) + " state-" + escapeHtml(ag.status) + (isSelected ? " is-selected" : "") + (isDimmed ? " is-dimmed" : "") + '" data-robot-color="' + escapeHtml(ag.color) + '" aria-pressed="' + (isSelected ? "true" : "false") + '">' +
          '<div class="robot-top">' +
            '<div class="robot-avatar color-' + escapeHtml(ag.color) + '">' + renderRobotSvg(ag.color, ag.status) + "</div>" +
            '<div class="robot-info">' +
              '<div class="robot-name-row"><span class="robot-name">' + escapeHtml(ag.name) + '</span><span class="status-pill ' + pillClass + '">' + escapeHtml(ag.status_label) + "</span></div>" +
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

  function renderBriefingTickerOptions() {
    if (!el.briefingTickerSelect) return;
    const briefings = state.data && Array.isArray(state.data.briefings) ? state.data.briefings : [];
    const counts = new Map();
    briefings.forEach((b) => {
      b.tickers.forEach((t) => {
        counts.set(t, (counts.get(t) || 0) + 1);
      });
    });

    const tickers = Array.from(counts.keys()).sort((a, b) => {
      const diff = counts.get(b) - counts.get(a);
      return diff !== 0 ? diff : a.localeCompare(b, "zh-Hant");
    });

    if (state.briefingTickerFilter !== "all" && !counts.has(state.briefingTickerFilter)) {
      state.briefingTickerFilter = "all";
    }

    const opts = ['<option value="all">全部標的（' + tickers.length + "）</option>"];
    tickers.forEach((t) => {
      const selected = state.briefingTickerFilter === t ? " selected" : "";
      opts.push('<option value="' + escapeHtml(t) + '"' + selected + ">" + escapeHtml(t) + "（" + counts.get(t) + "）</option>");
    });
    el.briefingTickerSelect.innerHTML = opts.join("");
    el.briefingTickerSelect.value = state.briefingTickerFilter;
  }

  function renderBriefings() {
    if (!el.briefingsList) return;
    const briefings = state.data && Array.isArray(state.data.briefings) ? state.data.briefings : [];

    if (el.briefingClearFilterChip) {
      if (state.briefingTickerFilter !== "all") {
        el.briefingClearFilterChip.innerHTML = '<span class="color-dot color-blue"></span>標的：' + escapeHtml(state.briefingTickerFilter) + "　✕ 清除";
        el.briefingClearFilterChip.classList.remove("hidden");
      } else {
        el.briefingClearFilterChip.classList.add("hidden");
        el.briefingClearFilterChip.innerHTML = "";
      }
    }

    const filtered = briefings.filter((b) => {
      if (state.briefingTypeFilter !== "all" && b.type !== state.briefingTypeFilter) return false;
      if (state.briefingTickerFilter !== "all" && !b.tickers.includes(state.briefingTickerFilter)) return false;
      return true;
    });

    if (el.briefingsCountBadge) {
      el.briefingsCountBadge.textContent = filtered.length === briefings.length
        ? "共 " + briefings.length + " 篇"
        : "顯示 " + filtered.length + " / 共 " + briefings.length + " 篇";
    }

    if (!briefings.length) {
      el.briefingsList.classList.add("is-empty");
      el.briefingsList.innerHTML = '<div class="empty-state">尚未同步到藍寶情報；待試算表「Briefings」分頁寫入並完成同步後，將自動顯示每日節目重點與週總結。</div>';
      return;
    }

    if (!filtered.length) {
      el.briefingsList.classList.add("is-empty");
      el.briefingsList.innerHTML = '<div class="empty-state">目前篩選條件下沒有符合的藍寶情報，請切換分類或改選「全部標的」。</div>';
      return;
    }

    function splitSummaryToBullets(rawText) {
      const normalized = String(rawText || "").replace(/\r\n?/g, "\n").trim();
      if (!normalized) return [];
      const chunks = [];
      normalized.split(/\n+/).forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        const splitInline = trimmed
          .replace(/(?:(?<=^)|(?<=[\s。！？；;）)】]))(?=(?:[1-9]\d?\s*[.．、]\s+|[(（][1-9]\d?[)）]\s*))/g, "\n")
          .replace(/(?<=[。！？；;])(?=[1-9]\d?\.(?:\s|[\u4e00-\u9fa5]))/g, "\n")
          .split(/\n+/);
        splitInline.forEach((part) => {
          const item = part
            .trim()
            .replace(/^(?:[1-9]\d?\s*[.．、]\s*|[(（][1-9]\d?[)）]\s*|[-•▪▸・]\s*)/, "")
            .trim();
          if (item) chunks.push(item);
        });
      });
      return chunks;
    }

    function renderBulletListHtml(rawText) {
      const items = splitSummaryToBullets(rawText);
      if (!items.length) return '<div class="briefing-summary">（本篇尚未填寫摘要內容）</div>';
      return (
        '<ul class="briefing-summary-list">' +
          items.map((it) => "<li>" + escapeHtml(it) + "</li>").join("") +
        "</ul>"
      );
    }

    el.briefingsList.classList.remove("is-empty");
    el.briefingsList.innerHTML = filtered.map((b) => {
      const isWeekly = b.type === "weekly";
      const typeCls = isWeekly ? "is-weekly" : "is-daily";
      const statusBadgeHtml = b.is_no_update
        ? '<span class="briefing-status-badge">今日沒更新</span>'
        : "";
      const stanceCls = stanceClass(b.stance);
      const stanceHtml = b.stance
        ? '<span class="briefing-stance ' + stanceCls + '">' + escapeHtml(b.stance) + "</span>"
        : "";
      const titleHtml = b.title
        ? '<div class="briefing-title">' + escapeHtml(b.title) + "</div>"
        : "";
      const tickersHtml = b.tickers.length
        ? '<div class="briefing-tickers">' +
            b.tickers.map((t) => {
              const activeCls = state.briefingTickerFilter === t ? " is-active" : "";
              return '<button type="button" class="ticker-chip' + activeCls + '" data-briefing-ticker="' + escapeHtml(t) + '">' + escapeHtml(t) + "</button>";
            }).join("") +
          "</div>"
        : "";

      let bodyHtml = "";
      if (b.summary && b.content) {
        bodyHtml =
          renderBulletListHtml(b.summary) +
          '<details class="briefing-details">' +
            "<summary>展開完整重點</summary>" +
            '<div class="briefing-body">' + renderBulletListHtml(b.content) + "</div>" +
          "</details>";
      } else {
        bodyHtml = renderBulletListHtml(b.summary || b.content);
      }

      const footHtml = b.url
        ? '<div class="briefing-foot"><span>編號 ' + escapeHtml(b.id) + '</span><a class="briefing-link" href="' + escapeHtml(b.url) + '" target="_blank" rel="noopener noreferrer">查看原始來源 ↗</a></div>'
        : "";

      return (
        '<article class="briefing-item' + (isWeekly ? " is-weekly" : "") + (b.is_no_update ? " is-no-update" : "") + '">' +
          '<div class="briefing-show-bar">' +
            '<h3 class="briefing-show-name"><span class="briefing-show-dot" aria-hidden="true"></span>' + escapeHtml(b.show_name) + "</h3>" +
            '<span class="briefing-date">' + escapeHtml(formatTaipeiTime(b.date)) + "</span>" +
          "</div>" +
          '<div class="briefing-meta">' +
            '<div class="briefing-meta-left">' +
              '<span class="briefing-type-badge ' + typeCls + '">' + escapeHtml(b.type_label) + "</span>" +
              statusBadgeHtml +
              stanceHtml +
            "</div>" +
          "</div>" +
          titleHtml +
          tickersHtml +
          bodyHtml +
          footHtml +
        "</article>"
      );
    }).join("");
  }

  function renderInbox() {
    const actions = state.data ? state.data.actions : [];
    const byRobot = state.selectedRobotColor === "all" ? actions : actions.filter((a) => a.owner_color === state.selectedRobotColor);
    el.pendingCountBadge.textContent = byRobot.filter((a) => a.status === "pending").length + " 件等你決定";

    const filtered = byRobot.filter((item) => {
      if (state.actionFilter === "pending") return item.status === "pending";
      if (state.actionFilter === "resolved") return item.status !== "pending";
      return true;
    });

    if (!filtered.length) {
      el.inboxList.innerHTML = '<div class="empty-state">目前沒有符合條件的待拍板事項。</div>';
      return;
    }

    el.inboxList.innerHTML = filtered.map((act) => {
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
            '<span class="owner-inline"><span class="color-dot color-' + escapeHtml(act.owner_color) + '"></span>' + escapeHtml(act.owner) + "</span>" +
            '<span class="inbox-time">提報 ' + escapeHtml(formatTaipeiTime(act.created_at)) + "</span>" +
          "</div>" +
        "</div>"
      );
    }).join("");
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

  function renderQueueTable() {
    const queue = state.data ? state.data.queue : [];
    const filtered = queue.filter((q) => {
      if (state.selectedRobotColor !== "all" && q.owner_color !== state.selectedRobotColor) return false;
      if (state.trackFilter !== "all" && q.track_group !== state.trackFilter) return false;
      if (state.queueStatusFilter !== "all" && q.status !== state.queueStatusFilter) return false;
      return true;
    });

    if (el.queueCountBadge) {
      el.queueCountBadge.textContent = filtered.length === queue.length ? "共 " + queue.length + " 筆" : "顯示 " + filtered.length + " / 共 " + queue.length + " 筆";
    }

    if (!filtered.length) {
      el.queueTableBody.innerHTML = '<tr><td colspan="5" class="empty-state">目前沒有符合篩選條件的研發項目。</td></tr>';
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

  function renderDeliverables() {
    const list = state.data && Array.isArray(state.data.deliverables) ? state.data.deliverables : [];
    if (el.deliverablesCountBadge) el.deliverablesCountBadge.textContent = "共 " + list.length + " 筆成果";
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
    if (!el.auditLogList) return;
    if (!logList.length) {
      el.auditLogList.innerHTML = '<div class="empty-state">目前尚無審核紀錄。</div>';
      return;
    }
    el.auditLogList.innerHTML = logList.map((log) => {
      const isPass = log.verdict.includes("✅") || log.verdict.includes("放行");
      const stampCls = isPass ? "is-passed" : "is-failed";
      return (
        '<div class="audit-log-item">' +
          '<div class="audit-log-main">' +
            '<div class="audit-log-title-row"><span class="deliverable-issue-link">' + escapeHtml(log.target) + '</span><span class="audit-log-title">' + escapeHtml(log.item) + "</span></div>" +
            '<div class="audit-log-summary"><strong>白話證據：</strong>' + escapeHtml(log.evidence) + "</div>" +
          "</div>" +
          '<div class="audit-log-aside">' +
            '<span class="audit-stamp ' + stampCls + '">' + escapeHtml(log.verdict) + "</span>" +
            '<span class="audit-log-time">審核 ' + escapeHtml(log.time) + "</span>" +
          "</div>" +
        "</div>"
      );
    }).join("");
  }

  function renderAll() {
    renderTelemetry();
    renderFilterChips();
    renderRobotCards();
    renderBriefingTickerOptions();
    renderBriefings();
    renderInbox();
    renderDeliverables();
    renderAuditLog();
    renderTrackFilters();
    renderQueueTable();
  }

  el.refreshBtn.addEventListener("click", () => { syncData(); });

  document.body.addEventListener("click", (ev) => {
    const card = ev.target.closest("[data-robot-color]");
    if (card) {
      toggleRobotFilter(card.dataset.robotColor);
      return;
    }
    const tickerChip = ev.target.closest("[data-briefing-ticker]");
    if (tickerChip) {
      const target = tickerChip.dataset.briefingTicker;
      state.briefingTickerFilter = state.briefingTickerFilter === target ? "all" : target;
      if (el.briefingTickerSelect) el.briefingTickerSelect.value = state.briefingTickerFilter;
      renderBriefings();
    }
  });

  [el.clearRobotFilterTop, el.inboxRobotFilterChip, el.queueRobotFilterChip].forEach((btn) => {
    if (btn) btn.addEventListener("click", clearRobotFilter);
  });

  document.querySelectorAll("[data-briefing-type]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-briefing-type]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.briefingTypeFilter = btn.dataset.briefingType;
      renderBriefings();
    });
  });

  if (el.briefingTickerSelect) {
    el.briefingTickerSelect.addEventListener("change", () => {
      state.briefingTickerFilter = el.briefingTickerSelect.value;
      renderBriefings();
    });
  }

  if (el.briefingClearFilterChip) {
    el.briefingClearFilterChip.addEventListener("click", () => {
      state.briefingTickerFilter = "all";
      if (el.briefingTickerSelect) el.briefingTickerSelect.value = "all";
      renderBriefings();
    });
  }

  document.querySelectorAll("[data-action-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-action-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.actionFilter = btn.dataset.actionFilter;
      renderInbox();
    });
  });

  el.trackFilterGroup.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-track-filter]");
    if (!btn) return;
    state.trackFilter = btn.dataset.trackFilter;
    renderTrackFilters();
    renderQueueTable();
  });

  el.queueStatusSelect.addEventListener("change", () => {
    state.queueStatusFilter = el.queueStatusSelect.value;
    renderQueueTable();
  });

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

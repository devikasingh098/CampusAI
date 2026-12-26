/* =====================================================================
   CAMPUSAI — ZERO-DEPENDENCY STUDIO CLIENT
   Fast · XSS-Safe Markdown · Real SSE Streaming · Persistent History
   ===================================================================== */
(() => {
  'use strict';

  const STORAGE_KEY_CHATS = 'campusai.chats.v2';
  const STORAGE_KEY_SETTINGS = 'campusai.settings.v2';
  const STORAGE_KEY_LATENCY = 'campusai.latency.v2';

  function readBootstrap() {
    const node = document.getElementById('campusaiBootstrap');
    if (!node) return {};
    try {
      return JSON.parse(node.textContent || '{}') || {};
    } catch {
      return {};
    }
  }

  const BOOT = readBootstrap();
  const KB = BOOT.collegeKb || {
    college_name: 'College Directory',
    data_status: 'unavailable',
    is_verified: false,
    verification_note: 'No verified college directory records loaded.',
    directory: [],
    courses: [],
    notices: []
  };
  const COURSE_CATALOG = Array.isArray(KB.courses) ? KB.courses : [];
  const NOTICE_CATALOG = Array.isArray(KB.notices) ? KB.notices : [];
  const DIRECTORY_LIST = Array.isArray(KB.directory) ? KB.directory : [];

  const DEFAULT_SETTINGS = {
    style: 'concise',
    streaming: true,
    enterToSend: true,
    reducedMotion: false,
    subject: 'General'
  };

  const ROUTES = {
    '/': 'home',
    '/chat': 'chat',
    '/history': 'history',
    '/courses': 'courses',
    '/notices': 'notices',
    '/settings': 'settings'
  };

  const VIEW_TO_PATH = {
    home: '/',
    chat: '/chat',
    history: '/history',
    courses: '/courses',
    notices: '/notices',
    settings: '/settings'
  };

  const VIEW_TITLES = {
    home: 'Studio',
    chat: 'Ask AI',
    history: 'History',
    courses: 'Courses',
    notices: 'Notices',
    settings: 'Settings'
  };

  function statusTagText(item) {
    if (!item) return 'UNVERIFIED';
    if (item.verified === true && item.status === 'system_feature') return 'ACTIVE';
    if (item.verified === true) return 'VERIFIED';
    if (item.status === 'unavailable') return 'UNAVAILABLE';
    return 'DEMO · UNVERIFIED';
  }

  function buildNotices() {
    return NOTICE_CATALOG;
  }

  function sanitizeHttpUrl(url) {
    if (!url || typeof url !== 'string') return null;
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
        return url;
      }
      return null;
    } catch {
      return null;
    }
  }

  /* -------------------------------------------------------------
     APPLICATION STATE
     ------------------------------------------------------------- */
  let state = {
    view: 'home',
    chats: loadJSON(STORAGE_KEY_CHATS, []),
    activeChatId: null,
    settings: { ...DEFAULT_SETTINGS, ...loadJSON(STORAGE_KEY_SETTINGS, {}) },
    latency: loadJSON(STORAGE_KEY_LATENCY, { samples: [], lastTtft: null, lastTotal: null }),
    health: {
      status: 'ok',
      ai_configured: Boolean(BOOT.aiConfigured),
      ai_connection_status: (BOOT.aiVerification && BOOT.aiVerification.state) || (BOOT.aiConfigured ? 'untested' : 'not_configured'),
      ai_last_verified_at: (BOOT.aiVerification && BOOT.aiVerification.checked_at) || null,
      ai_last_latency_ms: (BOOT.aiVerification && BOOT.aiVerification.latency_ms) || null,
      streaming: true,
      model: BOOT.modelName || 'gemini-3.5-flash-lite',
      college_name: KB.college_name || 'College Directory',
      kb_loaded: DIRECTORY_LIST.length > 0,
      kb_status: KB.data_status || 'unavailable',
      kb_verified: Boolean(KB.is_verified),
      kb_summary: null
    },
    isStreaming: false,
    isSending: false,
    storageWarningShown: false,
    lastFocusedBeforeCmd: null,
    cmdActiveIndex: 0,
    abortController: null,
    historyFilter: 'all',
    courseCategory: 'all',
    noticeCategory: 'all',
    toastTimer: null,
    rafPending: false
  };

  /* -------------------------------------------------------------
     DOM REFERENCES
     ------------------------------------------------------------- */
  const el = {
    views: document.querySelectorAll('.view'),
    routeLinks: document.querySelectorAll('[data-route]'),
    railHistoryCount: document.getElementById('railHistoryCount'),
    railStatusLed: document.getElementById('railStatusLed'),
    railStatusLabel: document.getElementById('railStatusLabel'),
    railStatusSub: document.getElementById('railStatusSub'),
    apiWarningBanner: document.getElementById('apiWarningBanner'),
    homeDateStamp: document.getElementById('homeDateStamp'),
    heroAskForm: document.getElementById('heroAskForm'),
    heroAskInput: document.getElementById('heroAskInput'),
    dashboardRecentList: document.getElementById('dashboardRecentList'),
    dashboardCourseRow: document.getElementById('dashboardCourseRow'),
    dashboardResourceList: document.getElementById('dashboardResourceList'),

    chatTitleDisplay: document.getElementById('chatTitleDisplay'),
    chatTitleText: document.getElementById('chatTitleText'),
    chatModePill: document.getElementById('chatModePill'),
    chatScroll: document.getElementById('chatScroll'),
    chatEmptyState: document.getElementById('chatEmptyState'),
    messagesList: document.getElementById('messagesList'),
    scrollBottomBtn: document.getElementById('scrollBottomBtn'),
    chatForm: document.getElementById('chatForm'),
    userInput: document.getElementById('userInput'),
    sendBtn: document.getElementById('sendBtn'),
    sendIcon: document.getElementById('sendIcon'),
    stopIcon: document.getElementById('stopIcon'),
    composerSubjectPills: document.getElementById('composerSubjectPills'),

    historyTotalNum: document.getElementById('historyTotalNum'),
    historySearchInput: document.getElementById('historySearchInput'),
    historyFilterPills: document.getElementById('historyFilterPills'),
    historyClearAllBtn: document.getElementById('historyClearAllBtn'),
    historyList: document.getElementById('historyList'),

    coursesTotalNum: document.getElementById('coursesTotalNum'),
    courseSearchInput: document.getElementById('courseSearchInput'),
    courseFilterPills: document.getElementById('courseFilterPills'),
    coursesGrid: document.getElementById('coursesGrid'),

    noticeFilterPills: document.getElementById('noticeFilterPills'),
    noticesContainer: document.getElementById('noticesContainer'),

    settingStyleGroup: document.getElementById('settingStyleGroup'),
    toggleStreaming: document.getElementById('toggleStreaming'),
    toggleEnterSend: document.getElementById('toggleEnterSend'),
    toggleReducedMotion: document.getElementById('toggleReducedMotion'),
    diagList: document.getElementById('diagList'),
    refreshHealthBtn: document.getElementById('refreshHealthBtn'),
    pingAiBtn: document.getElementById('pingAiBtn'),
    settingsDirectoryDl: document.getElementById('settingsDirectoryDl'),
    exportAllChatsBtn: document.getElementById('exportAllChatsBtn'),
    settingsClearDataBtn: document.getElementById('settingsClearDataBtn'),

    cmdOverlay: document.getElementById('cmdOverlay'),
    cmdInput: document.getElementById('cmdInput'),
    cmdResults: document.getElementById('cmdResults'),
    cmdCloseBtn: document.getElementById('cmdCloseBtn'),
    toast: document.getElementById('toast')
  };

  /* -------------------------------------------------------------
     SAFE UTILITIES
     ------------------------------------------------------------- */
  function loadJSON(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, val) {
    try {
      window.localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch {
      if (!state.storageWarningShown && el.toast) {
        state.storageWarningShown = true;
        showToast('Browser storage unavailable — keeping data for this session only');
      }
      return false;
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    return 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function formatTime(ts) {
    const d = ts ? new Date(ts) : new Date();
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function formatShortDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return `Today · ${formatTime(ts)}`;
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2400);
  }

  async function copyText(text, successMsg = 'Copied to clipboard') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(successMsg);
    }
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /* -------------------------------------------------------------
     XSS-SAFE MARKDOWN & LIGHTWEIGHT CODE HIGHLIGHTER
     ------------------------------------------------------------- */
  function highlightCode(escapedCode, lang) {
    const l = (lang || '').toLowerCase();
    if (!['python', 'py', 'sql', 'js', 'javascript', 'ts', 'typescript', 'json', 'bash', 'sh', 'c', 'cpp', 'java', 'html', 'css'].includes(l)) {
      return escapedCode;
    }

    // Tokenize single-pass so replacements never corrupt HTML attributes
    const tokenRe = /(#[^\n]*|\/\/[^\n]*|--[^\n]*|&quot;(?:\\.|[^&])*?&quot;|&#39;(?:\\.|[^&])*?&#39;|\b(?:def|class|return|import|from|as|if|elif|else|for|while|break|continue|try|except|finally|with|lambda|yield|True|False|None|and|or|not|in|is|async|await|function|const|let|var|new|null|undefined|true|false|SELECT|FROM|WHERE|JOIN|INNER|LEFT|RIGHT|FULL|OUTER|ON|GROUP|BY|ORDER|HAVING|LIMIT|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|ALTER|DROP|PRIMARY|KEY|FOREIGN|AS|AND|OR|NOT|NULL|DISTINCT|COUNT|SUM|AVG|MIN|MAX)\b|\b\d+(?:\.\d+)?\b)/g;

    return escapedCode.replace(tokenRe, (m) => {
      if (m.startsWith('#') || m.startsWith('//') || m.startsWith('--')) {
        return `<span class="tok-com">${m}</span>`;
      }
      if (m.startsWith('&quot;') || m.startsWith('&#39;')) {
        return `<span class="tok-str">${m}</span>`;
      }
      if (/^\d/.test(m)) {
        return `<span class="tok-num">${m}</span>`;
      }
      return `<span class="tok-kw">${m}</span>`;
    });
  }

  function renderMarkdown(rawText) {
    if (!rawText) return '';

    const codeBlocks = [];
    // Extract fenced code blocks before escaping
    let text = String(rawText).replace(/```([\w+-]*)\r?\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const safeLang = (lang || 'code').replace(/[^a-zA-Z0-9_+#-]/g, '').slice(0, 18) || 'code';
      const escaped = escapeHtml(code.replace(/\n$/, ''));
      const highlighted = highlightCode(escaped, safeLang);
      const rawCodeAttr = escapeHtml(code.replace(/\n$/, ''));
      codeBlocks.push(
        `<div class="code-block" data-raw-code="${rawCodeAttr}">` +
          `<div class="code-header">` +
            `<span class="code-lang">${escapeHtml(safeLang)}</span>` +
            `<button type="button" class="copy-code-btn" data-copy-code="1">Copy</button>` +
          `</div>` +
          `<pre><code>${highlighted}</code></pre>` +
        `</div>`
      );
      return `\n\u0000CODEBLOCK${idx}\u0000\n`;
    });

    // Handle unclosed trailing fenced code block while streaming
    text = text.replace(/```([\w+-]*)\r?\n?([\s\S]*)$/, (_, lang, code) => {
      const idx = codeBlocks.length;
      const safeLang = (lang || 'code').replace(/[^a-zA-Z0-9_+#-]/g, '').slice(0, 18) || 'code';
      const escaped = escapeHtml(code);
      codeBlocks.push(
        `<div class="code-block">` +
          `<div class="code-header"><span class="code-lang">${escapeHtml(safeLang)}</span></div>` +
          `<pre><code>${highlightCode(escaped, safeLang)}</code></pre>` +
        `</div>`
      );
      return `\n\u0000CODEBLOCK${idx}\u0000\n`;
    });

    // Escape remaining HTML completely
    text = escapeHtml(text);

    // Inline formatting helper
    const formatInline = (s) => {
      return s
        .replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>')
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
        .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')
        .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    };

    const lines = text.split(/\r?\n/);
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Codeblock placeholder
      const cbMatch = line.trim().match(/^\u0000CODEBLOCK(\d+)\u0000$/);
      if (cbMatch) {
        out.push(codeBlocks[Number(cbMatch[1])]);
        i++;
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(?:---+|\*\*\*+)$/.test(line.trim())) {
        out.push('<hr>');
        i++;
        continue;
      }

      // Heading
      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        out.push(`<h${level}>${formatInline(hMatch[2])}</h${level}>`);
        i++;
        continue;
      }

      // Markdown table
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
        const splitRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const headers = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(splitRow(lines[i]));
          i++;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${rows.map((r) => `<tr>${headers.map((_, ci) => `<td>${formatInline(r[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`;
        out.push(`<div class="table-scroll"><table>${thead}${tbody}</table></div>`);
        continue;
      }

      // Blockquote
      if (/^&gt;\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^&gt;\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^&gt;\s?/, ''));
          i++;
        }
        out.push(`<blockquote>${quoteLines.map(formatInline).join('<br>')}</blockquote>`);
        continue;
      }

      // Unordered list
      if (/^\s*[-*•]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(`<li>${formatInline(lines[i].replace(/^\s*[-*•]\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(`<li>${formatInline(lines[i].replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^\u0000CODEBLOCK\d+\u0000$/.test(lines[i].trim()) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i]) &&
        !/^&gt;\s?/.test(lines[i]) &&
        !/^(?:---+|\*\*\*+)$/.test(lines[i].trim()) &&
        !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]))
      ) {
        pLines.push(formatInline(lines[i]));
        i++;
      }
      out.push(`<p>${pLines.join('<br>')}</p>`);
    }

    return out.join('');
  }

  /* -------------------------------------------------------------
     ROUTING
     ------------------------------------------------------------- */
  function navigate(view, options = {}) {
    const target = VIEW_TO_PATH[view] ? view : 'home';
    state.view = target;

    el.views.forEach((v) => {
      v.classList.toggle('active', v.dataset.view === target);
    });
    document.body.classList.toggle('chat-active', target === 'chat');

    el.routeLinks.forEach((link) => {
      const isActive = link.dataset.route === target;
      link.classList.toggle('active', isActive);
      if (isActive) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    });

    document.title = `CampusAI — ${VIEW_TITLES[target]}`;

    const path = VIEW_TO_PATH[target];
    if (!options.skipPush && window.location.pathname !== path) {
      window.history.pushState({ view: target }, '', path);
    }

    if (target === 'home') renderDashboard();
    if (target === 'history') renderHistory();
    if (target === 'courses') renderCourses();
    if (target === 'notices') renderNotices();
    if (target === 'settings') renderSettings();
    if (target === 'chat') {
      renderChatView();
      setTimeout(() => el.userInput && el.userInput.focus({ preventScroll: true }), 40);
    }

    if (target !== 'chat') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  /* -------------------------------------------------------------
     CHAT STORE
     ------------------------------------------------------------- */
  function getActiveChat() {
    if (!state.activeChatId) return null;
    return state.chats.find((c) => c.id === state.activeChatId) || null;
  }

  function ensureActiveChat(firstMessageText = '') {
    let chat = getActiveChat();
    if (chat) return chat;

    const cleanTitle = firstMessageText
      ? firstMessageText.replace(/\s+/g, ' ').trim().slice(0, 48) + (firstMessageText.trim().length > 48 ? '…' : '')
      : 'New Conversation';

    chat = {
      id: uid(),
      title: cleanTitle,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pinned: false,
      subject: state.settings.subject || 'General',
      messages: []
    };
    state.chats.unshift(chat);
    state.activeChatId = chat.id;
    persistChats();
    return chat;
  }

  function persistChats() {
    // Cap stored threads sensibly to keep localStorage fast
    if (state.chats.length > 80) {
      state.chats = state.chats.slice(0, 80);
    }
    saveJSON(STORAGE_KEY_CHATS, state.chats);
    updateHistoryBadges();
  }

  function updateHistoryBadges() {
    const count = state.chats.length;
    el.railHistoryCount.textContent = String(count);
    el.railHistoryCount.hidden = count === 0;
    el.historyTotalNum.textContent = String(count).padStart(2, '0');
  }

  function startNewChat(goToChat = true) {
    if (state.isStreaming) stopStreaming();
    state.activeChatId = null;
    el.userInput.value = '';
    autoResizeTextarea();
    if (goToChat) {
      navigate('chat');
    } else {
      renderChatView();
    }
  }

  function openChat(chatId) {
    if (state.isStreaming) stopStreaming();
    const exists = state.chats.some((c) => c.id === chatId);
    if (!exists) return;
    state.activeChatId = chatId;
    navigate('chat');
  }

  function launchPrompt(promptText, subjectOverride) {
    if (!promptText || !promptText.trim()) return;
    if (subjectOverride) {
      state.settings.subject = subjectOverride;
      saveJSON(STORAGE_KEY_SETTINGS, state.settings);
      syncSubjectPills();
    }
    if (state.isStreaming) stopStreaming();
    state.activeChatId = null;
    navigate('chat');
    sendMessage(promptText.trim());
  }

  /* -------------------------------------------------------------
     CHAT RENDERING (NO innerHTML += THRASHING)
     ------------------------------------------------------------- */
  function renderChatView() {
    const chat = getActiveChat();
    el.chatTitleText.textContent = chat ? chat.title : 'New Conversation';
    const modeLabel = `${capitalize(state.settings.style)} · ${state.settings.streaming ? 'Stream' : 'Sync'}`;
    el.chatModePill.textContent = modeLabel;
    syncSubjectPills();

    const msgs = chat ? chat.messages : [];
    el.chatEmptyState.hidden = msgs.length > 0;
    el.messagesList.textContent = '';

    const frag = document.createDocumentFragment();
    msgs.forEach((m, idx) => {
      frag.appendChild(createMessageNode(m, idx, idx === msgs.length - 1));
    });
    el.messagesList.appendChild(frag);
    if (msgs.length > 0) {
      scrollToBottom(true);
    } else {
      el.chatScroll.scrollTop = 0;
      updateScrollBottomBtn();
    }
  }

  function createMessageNode(msg, index, isLast) {
    const row = document.createElement('article');
    row.className = `msg-row ${msg.role}`;
    row.dataset.msgId = msg.id;

    if (msg.role === 'user') {
      const bubble = document.createElement('div');
      bubble.className = 'msg-user-bubble';
      bubble.textContent = msg.text;
      row.appendChild(bubble);

      const footer = document.createElement('div');
      footer.className = 'msg-footer';
      footer.textContent = formatTime(msg.ts);
      row.appendChild(footer);
      return row;
    }

    const wrap = document.createElement('div');
    wrap.className = 'msg-assistant-wrap';

    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = 'C*';

    const card = document.createElement('div');
    card.className = 'msg-assistant-card' + (msg.isError ? ' is-error' : '');

    const content = document.createElement('div');
    content.className = 'msg-content';

    if (msg.isStreaming && !msg.text) {
      content.innerHTML = `<span class="typing-indicator"><span class="typing-dots"><i></i><i></i><i></i></span> CampusAI is thinking…</span>`;
    } else {
      content.innerHTML = renderMarkdown(msg.text) + (msg.isStreaming ? '<span class="stream-cursor" aria-hidden="true"></span>' : '');
    }

    card.appendChild(content);
    wrap.appendChild(avatar);
    wrap.appendChild(card);
    row.appendChild(wrap);

    const footer = document.createElement('div');
    footer.className = 'msg-footer';
    footer.innerHTML = `<span>${escapeHtml(formatTime(msg.ts))}</span>`;

    if (msg.totalMs) {
      const lat = document.createElement('span');
      lat.className = 'latency-pill';
      lat.textContent = msg.ttftMs
        ? `TTFT ${(msg.ttftMs / 1000).toFixed(2)}s · ${(msg.totalMs / 1000).toFixed(2)}s`
        : `${(msg.totalMs / 1000).toFixed(2)}s`;
      footer.appendChild(lat);
    }

    if (!msg.isStreaming && msg.text) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'msg-action-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', () => copyText(msg.text, 'Response copied'));
      footer.appendChild(copyBtn);

      if (isLast && index >= 1) {
        const regenBtn = document.createElement('button');
        regenBtn.type = 'button';
        regenBtn.className = 'msg-action-btn';
        regenBtn.textContent = msg.isError ? 'Retry' : 'Regenerate';
        regenBtn.addEventListener('click', () => regenerateLastResponse());
        footer.appendChild(regenBtn);
      }
    }

    row.appendChild(footer);
    return row;
  }

  function scrollToBottom(force = false) {
    const sc = el.chatScroll;
    if (!sc) return;
    const distanceFromBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
    if (force || distanceFromBottom < 140) {
      sc.scrollTop = sc.scrollHeight;
    }
    updateScrollBottomBtn();
  }

  function updateScrollBottomBtn() {
    const sc = el.chatScroll;
    if (!sc) return;
    const chat = getActiveChat();
    const hasMessages = Boolean(chat && chat.messages && chat.messages.length > 0);
    const away = hasMessages && (sc.scrollHeight - sc.scrollTop - sc.clientHeight > 220);
    el.scrollBottomBtn.hidden = !away;
  }

  /* -------------------------------------------------------------
     SENDING, STREAMING (SSE), STOP & REGENERATE
     ------------------------------------------------------------- */
  function setStreamingUI(active) {
    state.isStreaming = active;
    el.sendBtn.classList.toggle('is-streaming', active);
    el.sendIcon.hidden = active;
    el.stopIcon.hidden = !active;
    el.sendBtn.setAttribute('aria-label', active ? 'Stop generating' : 'Send message');
  }

  function stopStreaming() {
    if (state.abortController) {
      state.abortController.abort();
      state.abortController = null;
    }
    setStreamingUI(false);
  }

  function recordLatency(ttftMs, totalMs) {
    state.latency.lastTtft = ttftMs || null;
    state.latency.lastTotal = totalMs || null;
    if (totalMs) {
      state.latency.samples = [...(state.latency.samples || []), totalMs].slice(-20);
    }
    saveJSON(STORAGE_KEY_LATENCY, state.latency);
  }

  async function sendMessage(overrideText, opts = {}) {
    if (state.isStreaming) {
      stopStreaming();
      return;
    }
    if (state.isSending) return;

    const raw = overrideText !== undefined ? overrideText : el.userInput.value;
    const text = raw.trim();
    if (!text) return;

    state.isSending = true;

    const chat = ensureActiveChat(text);
    const historyForApi = chat.messages
      .filter((m) => !m.isError && m.text)
      .slice(-16)
      .map((m) => ({ role: m.role, text: m.text }));

    if (!opts.isRegenerate) {
      const userMsg = { id: uid(), role: 'user', text, ts: Date.now() };
      chat.messages.push(userMsg);
      chat.updatedAt = Date.now();
      el.chatEmptyState.hidden = true;
      el.messagesList.appendChild(createMessageNode(userMsg, chat.messages.length - 1, false));
      el.chatTitleText.textContent = chat.title;
      el.userInput.value = '';
      autoResizeTextarea();
    }

    const assistantMsg = {
      id: uid(),
      role: 'assistant',
      text: '',
      ts: Date.now(),
      isStreaming: true,
      isError: false,
      ttftMs: null,
      totalMs: null
    };
    chat.messages.push(assistantMsg);
    persistChats();

    const assistantNode = createMessageNode(assistantMsg, chat.messages.length - 1, true);
    el.messagesList.appendChild(assistantNode);
    const contentEl = assistantNode.querySelector('.msg-content');
    const cardEl = assistantNode.querySelector('.msg-assistant-card');
    scrollToBottom(true);

    const controller = new AbortController();
    state.abortController = controller;
    setStreamingUI(true);

    const payload = {
      message: text,
      history: historyForApi,
      style: state.settings.style,
      subject: state.settings.subject
    };

    let rafId = null;
    let streamFinished = false;
    const scheduleRender = () => {
      if (state.rafPending || streamFinished) return;
      state.rafPending = true;
      rafId = requestAnimationFrame(() => {
        state.rafPending = false;
        rafId = null;
        if (streamFinished) return;
        contentEl.innerHTML = renderMarkdown(assistantMsg.text) + '<span class="stream-cursor" aria-hidden="true"></span>';
        scrollToBottom(false);
      });
    };

    const parseSseBlock = (evt) => {
      const line = evt.split('\n').find((l) => l.startsWith('data:'));
      if (!line) return null;
      try {
        return JSON.parse(line.slice(5).trim());
      } catch {
        return null;
      }
    };

    const handleSseEvent = (data) => {
      if (!data) return false;
      if (data.type === 'chunk' && data.text) {
        if (assistantMsg.ttftMs === null) {
          assistantMsg.ttftMs = Math.round(performance.now() - clientStart);
        }
        assistantMsg.text += data.text;
        scheduleRender();
        return false;
      }
      if (data.type === 'done') {
        assistantMsg.ttftMs = data.ttft_ms || assistantMsg.ttftMs;
        assistantMsg.totalMs = data.total_ms || Math.round(performance.now() - clientStart);
        streamFinished = true;
        return true;
      }
      if (data.type === 'error') {
        streamFinished = true;
        throw new Error(data.error || 'Unable to generate response right now.');
      }
      return false;
    };

    const clientStart = performance.now();
    let reader = null;

    try {
      if (state.settings.streaming) {
        const res = await fetch('/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal
        });

        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('text/event-stream')) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || errData.reply || `Server returned status ${res.status}`);
        }

        if (!res.body || typeof res.body.getReader !== 'function') {
          throw new Error('Streaming is not supported by this browser. Disable live streaming in Settings.');
        }

        reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!streamFinished) {
          const { value, done } = await reader.read();
          if (value) {
            buffer += decoder.decode(value, { stream: true });
          }

          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() || '';

          for (const evt of events) {
            if (handleSseEvent(parseSseBlock(evt))) {
              break;
            }
          }

          if (streamFinished) {
            // Do not wait for serverless HTTP connection close after receiving `done`.
            break;
          }

          if (done) {
            // Flush any final trailing SSE event not followed by a blank line.
            buffer += decoder.decode();
            if (buffer.trim()) {
              handleSseEvent(parseSseBlock(buffer));
            }
            if (!streamFinished && assistantMsg.text.trim()) {
              throw new Error('Connection ended before the response finished.');
            }
            break;
          }
        }
      } else {
        const res = await fetch('/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || data.reply || `Server returned status ${res.status}`);
        }
        assistantMsg.text = data.reply || '';
        assistantMsg.totalMs = data.total_ms || Math.round(performance.now() - clientStart);
        streamFinished = true;
      }

      if (!assistantMsg.text.trim()) {
        throw new Error('CampusAI returned an empty reply. Please try again.');
      }

      assistantMsg.isStreaming = false;
      assistantMsg.totalMs = assistantMsg.totalMs || Math.round(performance.now() - clientStart);
      recordLatency(assistantMsg.ttftMs, assistantMsg.totalMs);
      state.health.ai_connection_status = 'verified';
      state.health.ai_last_latency_ms = assistantMsg.totalMs;
      applyHealthUI();
    } catch (err) {
      assistantMsg.isStreaming = false;
      if (err.name === 'AbortError') {
        if (!assistantMsg.text.trim()) {
          assistantMsg.text = '*Generation stopped.*';
        }
      } else if (assistantMsg.text.trim()) {
        // Preserve partial streamed output when an error or disconnect interrupts the stream.
        const reason = err.message || 'Connection interrupted.';
        assistantMsg.text += `\n\n> *Stream interrupted: ${reason}*`;
        assistantMsg.isError = false;
      } else {
        assistantMsg.isError = true;
        assistantMsg.text = err.message || 'Something went wrong while reaching CampusAI.';
        cardEl.classList.add('is-error');
        state.health.ai_connection_status = 'failed';
        applyHealthUI();
      }
    } finally {
      streamFinished = true;
      state.isSending = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      state.rafPending = false;

      // Reset UI state immediately before tearing down the HTTP stream socket
      assistantMsg.isStreaming = false;
      if (state.abortController === controller) {
        state.abortController = null;
      }
      setStreamingUI(false);
      chat.updatedAt = Date.now();
      persistChats();
      const finalNode = createMessageNode(assistantMsg, chat.messages.length - 1, true);
      assistantNode.replaceWith(finalNode);
      scrollToBottom(false);

      if (reader) {
        const activeReader = reader;
        reader = null;
        if (!streamFinished) {
          try {
            controller.abort();
          } catch {
            // Already aborted.
          }
        }
        activeReader.cancel().catch(() => {}).finally(() => {
          try {
            activeReader.releaseLock();
          } catch {
            // Lock may already be released.
          }
        });
      }
    }
  }

  function regenerateLastResponse() {
    const chat = getActiveChat();
    if (!chat || chat.messages.length < 2 || state.isStreaming) return;
    const last = chat.messages[chat.messages.length - 1];
    if (last.role === 'assistant') {
      chat.messages.pop();
    }
    const prevUser = [...chat.messages].reverse().find((m) => m.role === 'user');
    if (!prevUser) return;
    renderChatView();
    sendMessage(prevUser.text, { isRegenerate: true });
  }

  function autoResizeTextarea() {
    const ta = el.userInput;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 170) + 'px';
  }

  function syncSubjectPills() {
    el.composerSubjectPills.querySelectorAll('.subj-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.subject === state.settings.subject);
    });
  }

  /* -------------------------------------------------------------
     DASHBOARD RENDER
     ------------------------------------------------------------- */
  function renderDashboard() {
    const now = new Date();
    el.homeDateStamp.textContent = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();

    // Recent conversations
    const recent = [...state.chats]
      .sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt))
      .slice(0, 4);

    if (!recent.length) {
      el.dashboardRecentList.innerHTML =
        `<div class="recent-empty">` +
          `<p>No conversations yet — ask your first question above and it'll live right here.</p>` +
          `<button type="button" class="studio-btn" id="dashStartChatBtn">Start First Chat</button>` +
        `</div>`;
      const btn = document.getElementById('dashStartChatBtn');
      if (btn) btn.addEventListener('click', () => startNewChat(true));
    } else {
      el.dashboardRecentList.innerHTML = recent.map((c, idx) =>
        `<button type="button" class="recent-item" data-open-chat="${escapeHtml(c.id)}">` +
          `<span class="recent-idx">${String(idx + 1).padStart(2, '0')}</span>` +
          `<div class="recent-info">` +
            `<div class="recent-title">${c.pinned ? '📌 ' : ''}${escapeHtml(c.title)}</div>` +
            `<div class="recent-meta">${c.messages.length} msgs · ${escapeHtml(formatShortDate(c.updatedAt))}</div>` +
          `</div>` +
          `<span aria-hidden="true">→</span>` +
        `</button>`
      ).join('');
    }

    // Featured notice clipping from single KB source of truth
    const featured = NOTICE_CATALOG.find((n) => n.featured) || NOTICE_CATALOG[0];
    const clipPin = document.getElementById('clipPin');
    const clipDate = document.getElementById('clipDate');
    const clipTitle = document.getElementById('clipTitle');
    const clipBody = document.getElementById('clipBody');
    if (featured && clipTitle && clipBody) {
      if (clipPin) clipPin.textContent = statusTagText(featured);
      if (clipDate) clipDate.textContent = (featured.date || 'Date unverified').toUpperCase();
      clipTitle.textContent = featured.title || 'Campus notice';
      clipBody.textContent = featured.body || '';
    }

    // Course shortcut tiles directly from KB
    el.dashboardCourseRow.innerHTML = COURSE_CATALOG.map((c) =>
      `<button type="button" class="degree-tile" data-ask-course="${escapeHtml(c.code)}">` +
        `<span class="dt-code">${escapeHtml(c.code)}</span>` +
        `<span class="dt-sub">${escapeHtml(c.tag)} →</span>` +
      `</button>`
    ).join('');

    // Student resources directly from structured KB directory (honest status tags)
    const preferredIds = ['college_identity', 'library_hours', 'admissions', 'fees', 'contact', 'location'];
    const byId = new Map(DIRECTORY_LIST.map((d) => [d.id, d]));
    const resources = preferredIds.map((id) => byId.get(id)).filter(Boolean);

    el.dashboardResourceList.innerHTML = resources.length
      ? resources.map((r) => {
          const badge = r.verified === true ? 'VERIFIED' : (r.status === 'unavailable' ? 'UNAVAILABLE' : 'DEMO');
          return (
            `<div class="resource-row">` +
              `<div class="resource-label">${escapeHtml(r.label)} <span class="kb-status-chip">${escapeHtml(badge)}</span></div>` +
              `<div class="resource-value">${escapeHtml(r.value)}</div>` +
            `</div>`
          );
        }).join('')
      : `<div class="resource-row"><div class="resource-value">No directory records loaded.</div></div>`;
  }

  /* -------------------------------------------------------------
     HISTORY RENDER
     ------------------------------------------------------------- */
  function renderHistory() {
    updateHistoryBadges();
    const q = (el.historySearchInput.value || '').trim().toLowerCase();
    let list = [...state.chats].sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
    if (state.historyFilter === 'pinned') list = list.filter((c) => c.pinned);
    if (q) {
      list = list.filter((c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => (m.text || '').toLowerCase().includes(q))
      );
    }

    if (!list.length) {
      el.historyList.innerHTML =
        `<div class="empty-panel">` +
          `<h3>${q ? 'No matching threads' : 'Archive is wide open'}</h3>` +
          `<p>${q ? 'Try a different keyword or clear the search.' : 'Your conversations are saved locally here for instant recall.'}</p>` +
          `<button type="button" class="studio-btn" id="histNewChatBtn">Start a Chat</button>` +
        `</div>`;
      const btn = document.getElementById('histNewChatBtn');
      if (btn) btn.addEventListener('click', () => startNewChat(true));
      return;
    }

    el.historyList.innerHTML = list.map((c, idx) => {
      const lastMsg = [...c.messages].reverse().find((m) => m.role === 'assistant' || m.role === 'user');
      const preview = lastMsg ? lastMsg.text.replace(/[#*`>]/g, '').replace(/__/g, '').slice(0, 120) : 'Empty conversation';
      return (
        `<article class="history-card${c.pinned ? ' is-pinned' : ''}">` +
          `<span class="hist-num">${String(idx + 1).padStart(2, '0')}</span>` +
          `<button type="button" class="hist-main" data-open-chat="${escapeHtml(c.id)}">` +
            `<div class="hist-title">${escapeHtml(c.title)}</div>` +
            `<div class="hist-preview">${escapeHtml(preview)}</div>` +
            `<div class="hist-meta">` +
              `<span>${c.messages.length} messages</span>` +
              `<span>· ${escapeHtml(c.subject || 'General')}</span>` +
              `<span>· ${escapeHtml(formatShortDate(c.updatedAt))}</span>` +
            `</div>` +
          `</button>` +
          `<div class="hist-actions">` +
            `<button type="button" class="hist-icon-btn${c.pinned ? ' pinned' : ''}" data-pin-chat="${escapeHtml(c.id)}" title="${c.pinned ? 'Unpin' : 'Pin'}" aria-label="Toggle pin">` +
              `★` +
            `</button>` +
            `<button type="button" class="hist-icon-btn" data-delete-chat="${escapeHtml(c.id)}" title="Delete" aria-label="Delete conversation">` +
              `✕` +
            `</button>` +
          `</div>` +
        `</article>`
      );
    }).join('');
  }

  /* -------------------------------------------------------------
     COURSES RENDER
     ------------------------------------------------------------- */
  function renderCourses() {
    el.coursesTotalNum.textContent = String(COURSE_CATALOG.length).padStart(2, '0');
    const q = (el.courseSearchInput.value || '').trim().toLowerCase();
    const list = COURSE_CATALOG.filter((c) => {
      const catOk = state.courseCategory === 'all' || c.category === state.courseCategory;
      const qOk = !q ||
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.topics.some((t) => t.toLowerCase().includes(q));
      return catOk && qOk;
    });

    if (!list.length) {
      el.coursesGrid.innerHTML =
        `<div class="empty-panel empty-panel-full">` +
          `<h3>No courses match "${escapeHtml(q)}"</h3>` +
          `<p>Try clearing your filter or ask CampusAI about any subject.</p>` +
        `</div>`;
      return;
    }

    el.coursesGrid.innerHTML = list.map((c, idx) =>
      `<article class="course-poster">` +
        `<div>` +
          `<div class="cp-top">` +
            `<span class="cp-tag">${escapeHtml(c.tag)} · ${escapeHtml(c.verified === true ? 'VERIFIED' : 'DEMO')}</span>` +
            `<span class="cp-index">${String(idx + 1).padStart(2, '0')}</span>` +
          `</div>` +
          `<h2 class="cp-code">${escapeHtml(c.code)}</h2>` +
          `<div class="cp-name">${escapeHtml(c.name)}</div>` +
          `<p class="cp-desc">${escapeHtml(c.description)}</p>` +
          `<div class="cp-topics">${c.topics.map((t) => `<span class="cp-topic">${escapeHtml(t)}</span>`).join('')}</div>` +
        `</div>` +
        `<div class="cp-footer">` +
          `<span class="cp-duration">${escapeHtml(c.duration)}</span>` +
          `<button type="button" class="cp-ask-btn" data-prompt="${escapeHtml(c.prompt)}">Ask AI →</button>` +
        `</div>` +
      `</article>`
    ).join('');
  }

  /* -------------------------------------------------------------
     NOTICES RENDER
     ------------------------------------------------------------- */
  function renderNotices() {
    const all = buildNotices();
    const filtered = state.noticeCategory === 'all'
      ? all
      : all.filter((n) => n.category === state.noticeCategory);

    if (!filtered.length) {
      el.noticesContainer.innerHTML = `<div class="empty-panel empty-panel-full"><h2>No notices in this category</h2></div>`;
      return;
    }

    el.noticesContainer.innerHTML = filtered.map((n) => {
      const badge = statusTagText(n);
      const officeNote = n.official_office ? `<span class="notice-source-muted">Source: ${escapeHtml(n.official_office)}</span>` : '';
      const safeSrc = sanitizeHttpUrl(n.source_url);
      const srcLink = safeSrc ? ` · <a href="${escapeHtml(safeSrc)}" target="_blank" rel="noopener noreferrer">Official link</a>` : '';
      if (n.featured && state.noticeCategory === 'all') {
        return (
          `<article class="notice-feature">` +
            `<div>` +
              `<span class="notice-priority">${escapeHtml(badge)}</span>` +
              `<h2>${escapeHtml(n.title)}</h2>` +
              `<p>${escapeHtml(n.body)}</p>` +
              `<p class="notice-feature-meta">${officeNote}${srcLink}</p>` +
            `</div>` +
            `<div class="notice-feature-side">` +
              `<div>` +
                `<div class="notice-cat-pill notice-cat-inline">${escapeHtml(n.category)}</div>` +
                `<p class="notice-feature-date">${escapeHtml(n.date || 'Date unverified')}</p>` +
              `</div>` +
              `<button type="button" class="notice-ask-link" data-prompt="${escapeHtml(n.prompt)}">Ask CampusAI →</button>` +
            `</div>` +
          `</article>`
        );
      }
      return (
        `<article class="notice-card">` +
          `<div>` +
            `<div class="notice-meta-row">` +
              `<span class="notice-cat-pill">${escapeHtml(n.category)} · ${escapeHtml(badge)}</span>` +
              `<span>${escapeHtml(n.date || 'Unverified')}</span>` +
            `</div>` +
            `<h2>${escapeHtml(n.title)}</h2>` +
            `<p>${escapeHtml(n.body)}</p>` +
            (officeNote ? `<p class="notice-office-meta">${officeNote}${srcLink}</p>` : '') +
          `</div>` +
          `<button type="button" class="notice-ask-link" data-prompt="${escapeHtml(n.prompt)}">Ask CampusAI →</button>` +
        `</article>`
      );
    }).join('');
  }

  /* -------------------------------------------------------------
     SETTINGS & LIVE DIAGNOSTICS
     ------------------------------------------------------------- */
  function renderSettings() {
    el.settingStyleGroup.querySelectorAll('.style-option').forEach((btn) => {
      const isActive = btn.dataset.style === state.settings.style;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    });
    el.toggleStreaming.checked = Boolean(state.settings.streaming);
    el.toggleEnterSend.checked = Boolean(state.settings.enterToSend);
    el.toggleReducedMotion.checked = Boolean(state.settings.reducedMotion);

    el.settingsDirectoryDl.innerHTML = DIRECTORY_LIST.length
      ? DIRECTORY_LIST.map((entry) => {
          const badge = statusTagText(entry);
          const office = entry.official_office ? ` (Confirm: ${entry.official_office})` : '';
          return `<dt>${escapeHtml(entry.label)} <span class="kb-status-chip">${escapeHtml(badge)}</span></dt><dd>${escapeHtml(entry.value)}${escapeHtml(office)}</dd>`;
        }).join('')
      : '<dd>No college directory records loaded.</dd>';

    renderDiagnostics();
  }

  function renderDiagnostics() {
    const samples = state.latency.samples || [];
    const avg = samples.length
      ? `${(samples.reduce((a, b) => a + b, 0) / samples.length / 1000).toFixed(2)}s`
      : '—';

    const connLabels = {
      not_configured: ['Not configured (missing key)', true],
      untested: ['Untested (this instance)', true],
      verified: ['Verified (this instance)', false],
      failed: ['Failed (this instance)', true]
    };
    const [connText, connWarn] = connLabels[state.health.ai_connection_status] || ['Unknown', true];
    const kbStatusText = KB.is_verified ? 'Verified' : (KB.data_status === 'demo_placeholder' ? 'Demo / Unverified' : 'Unavailable');

    const m = state.health.metrics || null;
    const fmtMs = (v) => (typeof v === 'number' ? `${(v / 1000).toFixed(2)}s` : '—');
    const metricRows = m ? [
      { label: 'Instance AI Requests', val: `${m.requests_total} (${m.requests_success} ok · ${m.requests_error} err)`, warn: m.requests_error > 0 },
      { label: 'Error / Timeout Rate', val: `${(m.error_rate * 100).toFixed(1)}% / ${(m.timeout_rate * 100).toFixed(1)}%`, warn: m.error_rate > 0 || m.timeout_rate > 0 },
      { label: 'Instance TTFT p50 / p95', val: `${fmtMs(m.ttft_ms && m.ttft_ms.p50)} / ${fmtMs(m.ttft_ms && m.ttft_ms.p95)}`, warn: false },
      { label: 'Instance Total p50 / p95', val: `${fmtMs(m.latency_ms && m.latency_ms.p50)} / ${fmtMs(m.latency_ms && m.latency_ms.p95)}`, warn: false }
    ] : [];

    const rows = [
      { label: 'Flask Server', val: state.health.status === 'ok' ? 'Running' : 'Unreachable', warn: state.health.status !== 'ok' },
      { label: 'GEMINI_API_KEY', val: state.health.ai_configured ? 'Present (hidden)' : 'Missing', warn: !state.health.ai_configured },
      { label: 'Gemini Connection', val: connText, warn: connWarn },
      { label: 'Active Model', val: state.health.model || '—', warn: false },
      { label: 'Streaming (SSE)', val: state.health.streaming ? 'Available' : 'Unavailable', warn: !state.health.streaming },
      { label: 'Knowledge Base', val: kbStatusText, warn: !KB.is_verified },
      ...metricRows,
      { label: 'Session Last TTFT', val: state.latency.lastTtft ? `${(state.latency.lastTtft / 1000).toFixed(2)}s` : '—', warn: false },
      { label: 'Session Avg Total', val: avg, warn: false },
      { label: 'Saved Local Threads', val: String(state.chats.length), warn: false }
    ];

    el.diagList.innerHTML = rows.map((r) =>
      `<div class="diag-item">` +
        `<span>${escapeHtml(r.label)}</span>` +
        `<span class="diag-val${r.warn ? ' warn' : ''}">${escapeHtml(r.val)}</span>` +
      `</div>`
    ).join('');
  }

  function applyHealthUI() {
    const ok = Boolean(state.health.ai_configured);
    const conn = state.health.ai_connection_status || (ok ? 'untested' : 'not_configured');

    el.railStatusLed.classList.remove('online', 'warn', 'err');
    if (!ok) {
      el.railStatusLed.classList.add('err');
      el.railStatusLabel.textContent = 'Setup Needed';
      el.railStatusSub.textContent = 'Add GEMINI_API_KEY';
    } else if (conn === 'verified') {
      el.railStatusLed.classList.add('online');
      el.railStatusLabel.textContent = 'AI Verified · Local';
      el.railStatusSub.textContent = state.settings.streaming ? 'This instance checked' : 'Sync mode';
    } else if (conn === 'failed') {
      el.railStatusLed.classList.add('err');
      el.railStatusLabel.textContent = 'AI Error · Local';
      el.railStatusSub.textContent = 'Check Diagnostics';
    } else {
      el.railStatusLed.classList.add('warn');
      el.railStatusLabel.textContent = 'Key Set · Untested';
      el.railStatusSub.textContent = 'Instance-local state';
    }
    el.apiWarningBanner.hidden = ok;
  }

  async function runAiPing() {
    if (!el.pingAiBtn) return;
    el.pingAiBtn.disabled = true;
    const orig = el.pingAiBtn.textContent;
    el.pingAiBtn.textContent = 'Testing…';
    try {
      const res = await fetch('/api/diagnostics/ping', { method: 'POST', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        state.health.ai_connection_status = 'verified';
        state.health.ai_last_latency_ms = data.latency_ms || null;
        if (data.model) state.health.model = data.model;
        showToast(`Gemini verified (${data.latency_ms} ms)`);
      } else {
        state.health.ai_connection_status = data.ai_connection_status || 'failed';
        showToast(data.error || 'Gemini connection test failed');
      }
    } catch {
      state.health.ai_connection_status = 'failed';
      showToast('Could not reach /api/diagnostics/ping');
    } finally {
      el.pingAiBtn.disabled = false;
      el.pingAiBtn.textContent = orig;
      applyHealthUI();
      if (state.view === 'settings') renderDiagnostics();
    }
  }

  async function refreshHealth(showFeedback = false) {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) return;
      state.health = await res.json();
      applyHealthUI();
      if (state.view === 'settings') renderDiagnostics();
      if (showFeedback) showToast('Diagnostics updated');
    } catch {
      if (showFeedback) showToast('Could not reach /api/health');
    }
  }

  function applyMotionPreference() {
    if (state.settings.reducedMotion) {
      document.documentElement.setAttribute('data-motion', 'reduced');
    } else {
      document.documentElement.removeAttribute('data-motion');
    }
  }

  /* -------------------------------------------------------------
     COMMAND PALETTE (CTRL/CMD + K)
     ------------------------------------------------------------- */
  function openCmdPalette() {
    state.lastFocusedBeforeCmd = document.activeElement;
    state.cmdActiveIndex = 0;
    el.cmdOverlay.hidden = false;
    el.cmdInput.value = '';
    renderCmdResults('');
    setTimeout(() => el.cmdInput.focus(), 20);
  }

  function closeCmdPalette() {
    el.cmdOverlay.hidden = true;
    if (state.lastFocusedBeforeCmd && typeof state.lastFocusedBeforeCmd.focus === 'function') {
      state.lastFocusedBeforeCmd.focus({ preventScroll: true });
      state.lastFocusedBeforeCmd = null;
    }
  }

  function updateCmdSelection() {
    const nodes = el.cmdResults.querySelectorAll('.cmd-item');
    nodes.forEach((n, i) => n.classList.toggle('selected', i === state.cmdActiveIndex));
    if (nodes[state.cmdActiveIndex]) {
      nodes[state.cmdActiveIndex].scrollIntoView({ block: 'nearest' });
    }
  }

  function renderCmdResults(query) {
    const q = query.trim().toLowerCase();
    const items = [
      { label: 'New Chat', kind: 'Action', run: () => startNewChat(true) },
      { label: 'Studio Dashboard', kind: 'Page', run: () => navigate('home') },
      { label: 'Ask AI Chat', kind: 'Page', run: () => navigate('chat') },
      { label: 'Chat History', kind: 'Page', run: () => navigate('history') },
      { label: 'Courses Catalog', kind: 'Page', run: () => navigate('courses') },
      { label: 'Campus Notices', kind: 'Page', run: () => navigate('notices') },
      { label: 'Settings & Diagnostics', kind: 'Page', run: () => navigate('settings') },
      ...COURSE_CATALOG.map((c) => ({
        label: `Ask about ${c.code} (${c.name})`,
        kind: 'Course',
        run: () => launchPrompt(c.prompt)
      })),
      ...state.chats.slice(0, 6).map((c) => ({
        label: c.title,
        kind: 'Chat',
        run: () => openChat(c.id)
      }))
    ];

    const filtered = q ? items.filter((it) => it.label.toLowerCase().includes(q) || it.kind.toLowerCase().includes(q)) : items;
    if (q) {
      filtered.unshift({
        label: `Ask CampusAI: "${query.trim()}"`,
        kind: 'Ask',
        run: () => launchPrompt(query.trim())
      });
    }

    el.cmdResults.innerHTML = '';
    filtered.slice(0, 12).forEach((it) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cmd-item';
      btn.innerHTML = `<span>${escapeHtml(it.label)}</span><span class="cmd-item-kind">${escapeHtml(it.kind)}</span>`;
      btn.addEventListener('click', () => {
        closeCmdPalette();
        it.run();
      });
      el.cmdResults.appendChild(btn);
    });
  }

  /* -------------------------------------------------------------
     EVENT WIRING
     ------------------------------------------------------------- */
  function capitalize(s) {
    return s ? s[0].toUpperCase() + s.slice(1) : '';
  }

  function wireInlineArmableDelete(btn, onConfirm) {
    let armed = false;
    let timer = null;
    const orig = btn.textContent;
    btn.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        btn.classList.add('armed');
        btn.textContent = 'Click again to confirm';
        clearTimeout(timer);
        timer = setTimeout(() => {
          armed = false;
          btn.classList.remove('armed');
          btn.textContent = orig;
        }, 3500);
        return;
      }
      armed = false;
      clearTimeout(timer);
      btn.classList.remove('armed');
      btn.textContent = orig;
      onConfirm();
    });
  }

  function bindEvents() {
    // Delegated clicks for routes, prompts, chats, and code copy
    document.addEventListener('click', (e) => {
      const routeEl = e.target.closest('[data-route]');
      if (routeEl) {
        e.preventDefault();
        navigate(routeEl.dataset.route);
        return;
      }

      const promptEl = e.target.closest('[data-prompt], [data-chat-prompt]');
      if (promptEl) {
        const promptText = promptEl.dataset.prompt || promptEl.dataset.chatPrompt;
        if (promptEl.dataset.chatPrompt) {
          sendMessage(promptText);
        } else {
          launchPrompt(promptText);
        }
        return;
      }

      const openChatEl = e.target.closest('[data-open-chat]');
      if (openChatEl) {
        openChat(openChatEl.dataset.openChat);
        return;
      }

      const courseAskEl = e.target.closest('[data-ask-course]');
      if (courseAskEl) {
        const found = COURSE_CATALOG.find((c) => c.code === courseAskEl.dataset.askCourse);
        if (found) launchPrompt(found.prompt);
        return;
      }

      const pinEl = e.target.closest('[data-pin-chat]');
      if (pinEl) {
        const c = state.chats.find((x) => x.id === pinEl.dataset.pinChat);
        if (c) {
          c.pinned = !c.pinned;
          persistChats();
          renderHistory();
          showToast(c.pinned ? 'Thread pinned' : 'Thread unpinned');
        }
        return;
      }

      const delEl = e.target.closest('[data-delete-chat]');
      if (delEl) {
        const id = delEl.dataset.deleteChat;
        state.chats = state.chats.filter((x) => x.id !== id);
        if (state.activeChatId === id) state.activeChatId = null;
        persistChats();
        renderHistory();
        showToast('Conversation deleted');
        return;
      }

      const copyCodeBtn = e.target.closest('[data-copy-code]');
      if (copyCodeBtn) {
        const block = copyCodeBtn.closest('.code-block');
        if (block && block.dataset.rawCode !== undefined) {
          copyText(block.dataset.rawCode, 'Code copied');
          copyCodeBtn.textContent = 'Copied!';
          setTimeout(() => { copyCodeBtn.textContent = 'Copy'; }, 1400);
        }
      }
    });

    // Top-level new chat buttons
    ['railNewChatBtn', 'mobileNewChatBtn', 'chatNewBtn'].forEach((id) => {
      const node = document.getElementById(id);
      if (node) node.addEventListener('click', () => startNewChat(true));
    });

    // Hero inline Ask form
    el.heroAskForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = el.heroAskInput.value.trim();
      if (!val) {
        el.heroAskInput.focus();
        return;
      }
      el.heroAskInput.value = '';
      launchPrompt(val);
    });

    // Chat form submit
    el.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.isStreaming) {
        stopStreaming();
        return;
      }
      sendMessage();
    });

    // Textarea auto-grow & Enter-to-send
    el.userInput.addEventListener('input', autoResizeTextarea);
    el.userInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && state.settings.enterToSend) {
        e.preventDefault();
        if (!state.isStreaming) sendMessage();
      }
    });

    // Subject focus pills
    el.composerSubjectPills.addEventListener('click', (e) => {
      const btn = e.target.closest('.subj-pill');
      if (!btn) return;
      state.settings.subject = btn.dataset.subject;
      saveJSON(STORAGE_KEY_SETTINGS, state.settings);
      syncSubjectPills();
      showToast(`Focus: ${state.settings.subject}`);
    });

    // Rename conversation inline
    el.chatTitleDisplay.addEventListener('click', () => {
      const chat = getActiveChat();
      if (!chat) return;
      const input = document.createElement('input');
      input.type = 'text';
      input.value = chat.title;
      input.maxLength = 80;
      input.className = 'chat-title-input';
      el.chatTitleDisplay.replaceWith(input);
      input.focus();
      input.select();

      const commit = () => {
        const next = input.value.trim();
        if (next) {
          chat.title = next;
          persistChats();
        }
        el.chatTitleText.textContent = chat.title;
        input.replaceWith(el.chatTitleDisplay);
      };
      input.addEventListener('blur', commit, { once: true });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') input.blur();
        if (ev.key === 'Escape') {
          input.value = chat.title;
          input.blur();
        }
      });
    });

    // Export current conversation as Markdown
    document.getElementById('chatExportBtn').addEventListener('click', () => {
      const chat = getActiveChat();
      if (!chat || !chat.messages.length) {
        showToast('Nothing to export yet');
        return;
      }
      const md = `# ${chat.title}\n\n` + chat.messages.map((m) =>
        `### ${m.role === 'user' ? 'Student' : 'CampusAI'} (${formatTime(m.ts)})\n\n${m.text}\n`
      ).join('\n---\n\n');
      downloadFile(`campusai-${chat.id}.md`, md, 'text/markdown;charset=utf-8');
      showToast('Exported as Markdown');
    });

    // Scroll indicator
    el.chatScroll.addEventListener('scroll', updateScrollBottomBtn, { passive: true });
    el.scrollBottomBtn.addEventListener('click', () => scrollToBottom(true));

    // History search & filters
    el.historySearchInput.addEventListener('input', renderHistory);
    el.historyFilterPills.addEventListener('click', (e) => {
      const pill = e.target.closest('.filter-pill');
      if (!pill) return;
      state.historyFilter = pill.dataset.filter;
      el.historyFilterPills.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
      renderHistory();
    });

    wireInlineArmableDelete(el.historyClearAllBtn, () => {
      state.chats = [];
      state.activeChatId = null;
      persistChats();
      renderHistory();
      showToast('All chats cleared');
    });

    // Course search & filters
    el.courseSearchInput.addEventListener('input', renderCourses);
    el.courseFilterPills.addEventListener('click', (e) => {
      const pill = e.target.closest('.filter-pill');
      if (!pill) return;
      state.courseCategory = pill.dataset.category;
      el.courseFilterPills.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
      renderCourses();
    });

    // Notices filters
    el.noticeFilterPills.addEventListener('click', (e) => {
      const pill = e.target.closest('.filter-pill');
      if (!pill) return;
      state.noticeCategory = pill.dataset.category;
      el.noticeFilterPills.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
      renderNotices();
    });

    // Settings controls
    el.settingStyleGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('.style-option');
      if (!btn) return;
      state.settings.style = btn.dataset.style;
      saveJSON(STORAGE_KEY_SETTINGS, state.settings);
      renderSettings();
      showToast(`Style set to ${capitalize(state.settings.style)}`);
    });

    el.toggleStreaming.addEventListener('change', () => {
      state.settings.streaming = el.toggleStreaming.checked;
      saveJSON(STORAGE_KEY_SETTINGS, state.settings);
      applyHealthUI();
      showToast(state.settings.streaming ? 'Live streaming enabled' : 'Sync mode enabled');
    });

    el.toggleEnterSend.addEventListener('change', () => {
      state.settings.enterToSend = el.toggleEnterSend.checked;
      saveJSON(STORAGE_KEY_SETTINGS, state.settings);
    });

    el.toggleReducedMotion.addEventListener('change', () => {
      state.settings.reducedMotion = el.toggleReducedMotion.checked;
      saveJSON(STORAGE_KEY_SETTINGS, state.settings);
      applyMotionPreference();
    });

    el.refreshHealthBtn.addEventListener('click', () => refreshHealth(true));
    if (el.pingAiBtn) el.pingAiBtn.addEventListener('click', runAiPing);

    el.exportAllChatsBtn.addEventListener('click', () => {
      if (!state.chats.length) {
        showToast('No saved chats to export');
        return;
      }
      downloadFile('campusai-history.json', JSON.stringify(state.chats, null, 2), 'application/json');
      showToast('Exported all chats');
    });

    wireInlineArmableDelete(el.settingsClearDataBtn, () => {
      state.chats = [];
      state.activeChatId = null;
      persistChats();
      renderDiagnostics();
      showToast('All local chats deleted');
    });

    // Command palette
    document.getElementById('openCmdPaletteBtn').addEventListener('click', openCmdPalette);
    document.getElementById('mobileSearchBtn').addEventListener('click', openCmdPalette);
    el.cmdCloseBtn.addEventListener('click', closeCmdPalette);
    el.cmdOverlay.addEventListener('click', (e) => {
      if (e.target === el.cmdOverlay) closeCmdPalette();
    });
    el.cmdInput.addEventListener('input', () => {
      state.cmdActiveIndex = 0;
      renderCmdResults(el.cmdInput.value);
      updateCmdSelection();
    });
    el.cmdInput.addEventListener('keydown', (ev) => {
      const nodes = el.cmdResults.querySelectorAll('.cmd-item');
      if (!nodes.length) return;
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        state.cmdActiveIndex = (state.cmdActiveIndex + 1) % nodes.length;
        updateCmdSelection();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        state.cmdActiveIndex = (state.cmdActiveIndex - 1 + nodes.length) % nodes.length;
        updateCmdSelection();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        nodes[state.cmdActiveIndex]?.click();
      }
    });

    // Global keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (el.cmdOverlay.hidden) openCmdPalette();
        else closeCmdPalette();
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        startNewChat(true);
        return;
      }
      if (e.key === 'Escape') {
        if (!el.cmdOverlay.hidden) {
          closeCmdPalette();
        } else if (state.isStreaming) {
          stopStreaming();
        }
        return;
      }
      const tag = document.activeElement ? document.activeElement.tagName : '';
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(tag) && el.cmdOverlay.hidden) {
        e.preventDefault();
        if (state.view === 'chat') el.userInput.focus();
        else if (state.view === 'home') el.heroAskInput.focus();
        else openCmdPalette();
      }
    });

    window.addEventListener('popstate', () => {
      const next = ROUTES[window.location.pathname] || 'home';
      navigate(next, { skipPush: true });
    });
  }

  /* -------------------------------------------------------------
     INIT
     ------------------------------------------------------------- */
  function init() {
    applyMotionPreference();
    applyHealthUI();
    updateHistoryBadges();
    bindEvents();

    const initialView = ROUTES[window.location.pathname] || 'home';
    navigate(initialView, { skipPush: true });

    // Non-blocking background health verification
    setTimeout(() => refreshHealth(false), 300);
  }

  init();
})();

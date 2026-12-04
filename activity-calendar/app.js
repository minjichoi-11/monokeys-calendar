const MEMBER_COLORS = [
  '#4f46e5', // indigo
  '#059669', // emerald
  '#d97706', // amber
  '#e11d48', // rose
  '#0284c7', // sky
  '#7c3aed', // violet
  '#0d9488', // teal
  '#ea580c', // orange
  '#db2777', // pink
  '#65a30d', // lime
];

const CATEGORIES = [
  { id: 'feat', label: '기능', short: '기능', color: '#2563eb', darkColor: '#93c5fd', bg: '#eff6ff' },
  { id: 'fix', label: '버그수정', short: '수정', color: '#dc2626', darkColor: '#fca5a5', bg: '#fef2f2' },
  { id: 'refactor', label: '리팩토링', short: '리팩', color: '#7c3aed', darkColor: '#c4b5fd', bg: '#f5f3ff' },
  { id: 'style', label: '스타일/UI', short: 'UI', color: '#db2777', darkColor: '#f9a8d4', bg: '#fdf2f8' },
  { id: 'docs', label: '문서', short: '문서', color: '#0284c7', darkColor: '#7dd3fc', bg: '#f0f9ff' },
  { id: 'chore', label: '설정/성능/테스트', short: '설정', color: '#b45309', darkColor: '#fcd34d', bg: '#fffbeb' },
  { id: 'etc', label: '기타', short: '기타', color: '#4b5563', darkColor: '#9ca3af', bg: '#f3f4f6' },
];

const CATEGORY_MAP = new Map(CATEGORIES.map((c) => [c.id, c]));

const AUTHOR_ALIASES = {
  'oooiae99-bit': '이재규',
  'holemandkw-ship-it': '이재규',
  이재규: '이재규',
  'nana-779': '다인',
  다인: '다인',
};

function normalizeAuthor(login) {
  const key = (login || 'unknown').normalize('NFC').trim();
  const lowerKey = key.toLowerCase();
  for (const [alias, canonical] of Object.entries(AUTHOR_ALIASES)) {
    if (alias.normalize('NFC').toLowerCase() === lowerKey) return canonical;
  }
  return key;
}

const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

const state = {
  data: null,
  memberColors: new Map(),
  year: new Date().getFullYear(),
  month: new Date().getMonth(), // 0-indexed
  selectedDate: null,
  viewMode: 'title', // 'title' | 'member'
  repoFilter: 'all',
  detailRepoFilter: 'all', // 'all' | 'frontend' | 'backend'
  detailTypeFilter: 'all', // 'all' | 'pr' | 'commit'
  typeFilter: 'all',
  categoryFilter: 'all',
  memberFilter: 'all',
  hideMergeCommits: true,
  reviewBannerOpen: true,
  activeTab: 'calendar', // 'calendar' | 'fun'
  growthChartMode: 'cumulative', // 'cumulative' | 'daily'
  growthSeries: [],
  liveRefreshing: false,
  liveStatusMsg: '',
  expandedPrIds: new Set(),
  prCommitsCache: new Map(),
  prCommitsLoading: new Set(),
  prCommitsError: new Map(),
};

function classifyTitle(rawTitle) {
  const title = (rawTitle || '').trim();
  const patterns = [
    { id: 'feat', re: /^(?:feat|feature)(?:\([^)]*\))?(?:\/[^\s:]+)?\s*[:/-]\s*/i },
    { id: 'fix', re: /^(?:fix|hotfix|bugfix)(?:\([^)]*\))?(?:\/[^\s:]+)?\s*[:/-]\s*/i },
    { id: 'refactor', re: /^refactor(?:\([^)]*\))?(?:\/[^\s:]+)?\s*[:/-]\s*/i },
    { id: 'style', re: /^(?:style|design|ui)(?:\([^)]*\))?(?:\/[^\s:]+)?\s*[:/-]\s*/i },
    { id: 'docs', re: /^docs?(?:\([^)]*\))?(?:\/[^\s:]+)?\s*[:/-]\s*/i },
    {
      id: 'chore',
      re: /^(?:chore|perf|test|ci|build|config|setting|init)(?:\([^)]*\))?(?:\/[^\s:]+)?\s*[:/-]\s*/i,
    },
  ];

  for (const { id, re } of patterns) {
    const match = title.match(re);
    if (match) {
      const stripped = title.slice(match[0].length).trim();
      return { category: id, shortTitle: stripped || title };
    }
  }

  // Fallback keyword match for Korean/branch-style titles without colon
  const lower = title.toLowerCase();
  if (/^(feat|feature)\b/.test(lower) || /(구현|기능|추가)/.test(title)) {
    return { category: 'feat', shortTitle: title };
  }
  if (/^(fix|bug)\b/.test(lower) || /(수정|버그|오류|에러|예외|해결)/.test(title)) {
    return { category: 'fix', shortTitle: title };
  }
  if (/^refactor\b/.test(lower) || /(리팩토링|정리|개선|최적화)/.test(title)) {
    return { category: 'refactor', shortTitle: title };
  }
  if (/^style\b/.test(lower) || /(디자인|스타일|레이아웃|폴리싱|css|ui)/i.test(title)) {
    return { category: 'style', shortTitle: title };
  }
  if (/^docs\b/.test(lower) || /(문서|readme|주석)/i.test(title)) {
    return { category: 'docs', shortTitle: title };
  }
  if (/(테스트|설정|배포|빌드|flyway|workflow|ci)/i.test(title)) {
    return { category: 'chore', shortTitle: title };
  }

  return { category: 'etc', shortTitle: title };
}

function getCategoryMeta(id) {
  return CATEGORY_MAP.get(id) || CATEGORY_MAP.get('etc');
}

function getTodayKst() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatDateKey(year, monthIndex, day) {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function formatKoreanDate(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekday = WEEKDAY_NAMES[dt.getDay()];
  return `${y}년 ${m}월 ${d}일 (${weekday})`;
}

function formatUpdatedAt(isoString) {
  const dt = new Date(isoString);
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getMemberColor(login) {
  return state.memberColors.get(login) || '#6b7280';
}

function matchesBaseFilters(ev, { ignoreCategory = false, ignoreMember = false } = {}) {
  if (state.repoFilter !== 'all' && ev.repo !== state.repoFilter) return false;
  if (state.typeFilter !== 'all' && ev.type !== state.typeFilter) return false;
  if (state.hideMergeCommits && ev.type === 'commit' && ev.isMerge) return false;
  if (!ignoreCategory && state.categoryFilter !== 'all' && ev.category !== state.categoryFilter) {
    return false;
  }
  if (!ignoreMember && state.memberFilter !== 'all' && ev.author !== state.memberFilter) {
    return false;
  }
  return true;
}

function getFilteredEvents() {
  if (!state.data) return [];
  return state.data.events.filter((ev) => matchesBaseFilters(ev));
}

function groupEventsByDate(events) {
  const map = new Map();
  for (const ev of events) {
    if (!map.has(ev.date)) map.set(ev.date, []);
    map.get(ev.date).push(ev);
  }
  return map;
}

function renderRepoLinks() {
  const container = document.getElementById('repoLinks');
  container.innerHTML = state.data.repos
    .map(
      (r) =>
        `<a class="repo-link" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">
          <span class="badge ${r.id === 'frontend' ? 'badge-fe' : 'badge-be'}">${escapeHtml(r.shortLabel)}</span>
          <span>${escapeHtml(r.fullName)}</span>
        </a>`
    )
    .join('');
}

function renderCategoryFilter() {
  const container = document.getElementById('categoryFilter');
  const eventsForCount = state.data.events.filter((ev) =>
    matchesBaseFilters(ev, { ignoreCategory: true })
  );

  const countByCat = new Map();
  for (const ev of eventsForCount) {
    countByCat.set(ev.category, (countByCat.get(ev.category) || 0) + 1);
  }

  const chips = [
    `<span class="bar-label">카테고리</span>`,
    `<button type="button" class="cat-chip ${state.categoryFilter === 'all' ? 'active' : ''}" data-category="all">
      <span>전체</span>
      <span class="chip-count">${eventsForCount.length}</span>
    </button>`,
  ];

  for (const cat of CATEGORIES) {
    const count = countByCat.get(cat.id) || 0;
    const active = state.categoryFilter === cat.id ? 'active' : '';
    chips.push(
      `<button type="button" class="cat-chip ${active}" data-category="${cat.id}">
        <span class="dot" style="background:${cat.color}"></span>
        <span>${escapeHtml(cat.label)}</span>
        <span class="chip-count">${count}</span>
      </button>`
    );
  }

  container.innerHTML = chips.join('');
}

function renderMemberFilter() {
  const container = document.getElementById('memberFilter');
  const eventsForCount = state.data.events.filter((ev) =>
    matchesBaseFilters(ev, { ignoreMember: true })
  );

  const countByAuthor = new Map();
  for (const ev of eventsForCount) {
    countByAuthor.set(ev.author, (countByAuthor.get(ev.author) || 0) + 1);
  }

  const chips = [
    `<span class="bar-label">팀원</span>`,
    `<button type="button" class="member-chip ${state.memberFilter === 'all' ? 'active' : ''}" data-member="all">
      <span>전체 팀원</span>
      <span class="chip-count">${eventsForCount.length}</span>
    </button>`,
  ];

  for (const m of state.data.members) {
    const count = countByAuthor.get(m.login) || 0;
    const color = getMemberColor(m.login);
    const active = state.memberFilter === m.login ? 'active' : '';
    const avatarHtml = m.avatar
      ? `<img src="${escapeHtml(m.avatar)}" alt="" loading="lazy" />`
      : '';
    chips.push(
      `<button type="button" class="member-chip ${active}" data-member="${escapeHtml(m.login)}">
        <span class="dot" style="background:${color}"></span>
        ${avatarHtml}
        <span>${escapeHtml(m.login)}</span>
        <span class="chip-count">${count}</span>
      </button>`
    );
  }

  container.innerHTML = chips.join('');
}

function renderStats(filteredEvents) {
  const monthPrefix = `${state.year}-${String(state.month + 1).padStart(2, '0')}-`;
  const monthEvents = filteredEvents.filter((ev) => ev.date.startsWith(monthPrefix));

  let commits = 0;
  let prs = 0;
  const activeDays = new Set();
  const activeMembers = new Set();

  for (const ev of monthEvents) {
    if (ev.type === 'commit') commits += 1;
    if (ev.type === 'pr') prs += 1;
    activeDays.add(ev.date);
    activeMembers.add(ev.author);
  }

  document.getElementById('statCommits').textContent = `${commits.toLocaleString()}건`;
  document.getElementById('statPrs').textContent = `${prs.toLocaleString()}건`;
  document.getElementById('statActiveDays').textContent = `${activeDays.size}일`;
  document.getElementById('statMembers').textContent = `${activeMembers.size}명`;
}

function renderDayBodyByTitle(dayEvents) {
  // Show PRs first so major work stands out, then commits
  const ordered = [
    ...dayEvents.filter((ev) => ev.type === 'pr'),
    ...dayEvents.filter((ev) => ev.type === 'commit'),
  ];

  const visible = ordered.slice(0, 3);
  const remaining = ordered.length - visible.length;

  const rows = visible
    .map((ev) => {
      const cat = getCategoryMeta(ev.category);
      const isPr = ev.type === 'pr';
      const tooltip = `[${ev.repoShort} · ${cat.label} · ${ev.author}] ${ev.title}`;
      return `<div class="day-title-row ${isPr ? 'is-pr' : ''}" style="--cat-color:${cat.color};--cat-bg:${cat.bg}" title="${escapeHtml(tooltip)}">
        <span class="day-title-cat">${escapeHtml(cat.short)}</span>
        ${isPr ? '<span class="day-title-pr-tag">PR</span>' : ''}
        <span class="day-title-text">${escapeHtml(ev.shortTitle)}</span>
      </div>`;
    })
    .join('');

  return (
    `<div class="day-titles">` +
    rows +
    (remaining > 0 ? `<div class="day-more">+${remaining}건 더보기</div>` : '') +
    `</div>`
  );
}

function renderDayBodyByMember(dayEvents) {
  const byAuthor = new Map();
  for (const ev of dayEvents) {
    byAuthor.set(ev.author, (byAuthor.get(ev.author) || 0) + 1);
  }

  const sortedAuthors = [...byAuthor.entries()].sort((a, b) => b[1] - a[1]);
  const visible = sortedAuthors.slice(0, 3);
  const remaining = sortedAuthors.length - visible.length;

  return (
    `<div class="day-members">` +
    visible
      .map(([author, cnt]) => {
        const color = getMemberColor(author);
        return `<div class="day-member-row">
          <span class="dot" style="background:${color}"></span>
          <span class="day-member-name">${escapeHtml(author)}</span>
          <span class="day-member-count">${cnt}</span>
        </div>`;
      })
      .join('') +
    (remaining > 0 ? `<div class="day-more">+${remaining}명</div>` : '') +
    `</div>`
  );
}

function renderCalendar(eventsByDate) {
  document.getElementById('monthTitle').textContent = `${state.year}년 ${state.month + 1}월`;

  const grid = document.getElementById('calendarGrid');
  const firstDay = new Date(state.year, state.month, 1);
  const startWeekday = firstDay.getDay();
  const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
  const prevMonthLastDate = new Date(state.year, state.month, 0).getDate();

  const totalCells = Math.ceil((startWeekday + daysInMonth) / 7) * 7;
  const todayKey = getTodayKst();

  const cells = [];
  for (let i = 0; i < totalCells; i++) {
    let cellYear = state.year;
    let cellMonth = state.month;
    let dayNum;
    let isOtherMonth = false;

    if (i < startWeekday) {
      dayNum = prevMonthLastDate - startWeekday + 1 + i;
      cellMonth -= 1;
      if (cellMonth < 0) {
        cellMonth = 11;
        cellYear -= 1;
      }
      isOtherMonth = true;
    } else if (i >= startWeekday + daysInMonth) {
      dayNum = i - (startWeekday + daysInMonth) + 1;
      cellMonth += 1;
      if (cellMonth > 11) {
        cellMonth = 0;
        cellYear += 1;
      }
      isOtherMonth = true;
    } else {
      dayNum = i - startWeekday + 1;
    }

    const dateKey = formatDateKey(cellYear, cellMonth, dayNum);
    const weekday = i % 7;
    const dayEvents = eventsByDate.get(dateKey) || [];

    const classes = ['day-cell'];
    if (isOtherMonth) classes.push('other-month');
    if (weekday === 0) classes.push('sun');
    if (weekday === 6) classes.push('sat');
    if (dateKey === todayKey) classes.push('today');
    if (dateKey === state.selectedDate) classes.push('selected');

    let bodyHtml = '';
    let footerHtml = '';
    if (dayEvents.length > 0) {
      bodyHtml =
        state.viewMode === 'title'
          ? renderDayBodyByTitle(dayEvents)
          : renderDayBodyByMember(dayEvents);

      let cCount = 0;
      let pCount = 0;
      for (const ev of dayEvents) {
        if (ev.type === 'commit') cCount += 1;
        if (ev.type === 'pr') pCount += 1;
      }
      const parts = [];
      if (cCount > 0) parts.push(`커밋 ${cCount}`);
      if (pCount > 0) parts.push(`PR ${pCount}`);
      footerHtml = `<div class="day-footer">${parts.join(' · ')}</div>`;
    }

    cells.push(`
      <button type="button" class="${classes.join(' ')}" data-date="${dateKey}">
        <div class="day-top">
          <span class="day-num">${dayNum}</span>
          ${dayEvents.length > 0 ? `<span class="day-total-pill">${dayEvents.length}</span>` : ''}
        </div>
        ${bodyHtml}
        ${footerHtml}
      </button>
    `);
  }

  grid.innerHTML = cells.join('');
}

function getPrCommits(pr) {
  if (Array.isArray(pr.commits)) {
    return pr.commits.map((c) => ({
      ...c,
      author: normalizeAuthor(c.author),
    }));
  }
  if (state.prCommitsCache.has(pr.id)) {
    return state.prCommitsCache.get(pr.id);
  }
  return null;
}

async function fetchPrCommitsIfNeeded(pr) {
  if (getPrCommits(pr) !== null || state.prCommitsLoading.has(pr.id)) return;

  const repoMeta = state.data?.repos?.find((r) => r.id === pr.repo);
  if (!repoMeta?.fullName) return;

  state.prCommitsLoading.add(pr.id);
  state.prCommitsError.delete(pr.id);
  renderAll();

  try {
    const res = await fetch(
      `https://api.github.com/repos/${repoMeta.fullName}/pulls/${pr.number}/commits?per_page=100`,
      { headers: { Accept: 'application/vnd.github+json' } }
    );
    if (!res.ok) {
      throw new Error(res.status === 403 ? 'GitHub API 호출 한도 초과 (잠시 후 다시 시도)' : `HTTP ${res.status}`);
    }
    const rawCommits = await res.json();
    const kstDateFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const kstTimeFmt = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const formatted = rawCommits.map((c) => {
      const ts = c.commit?.author?.date || c.commit?.committer?.date || pr.timestamp;
      const rawLogin = c.author?.login || c.commit?.author?.name || 'unknown';
      return {
        sha: c.sha.slice(0, 7),
        title: (c.commit?.message || '').split('\n')[0].trim() || '(메시지 없음)',
        author: normalizeAuthor(rawLogin),
        date: kstDateFmt.format(new Date(ts)),
        timeKst: kstTimeFmt.format(new Date(ts)),
        url: c.html_url,
      };
    });
    state.prCommitsCache.set(pr.id, formatted);
  } catch (err) {
    state.prCommitsError.set(pr.id, err.message);
  } finally {
    state.prCommitsLoading.delete(pr.id);
    renderAll();
  }
}

function renderPrDrawerContent(pr) {
  const commits = getPrCommits(pr);
  const isLoading = state.prCommitsLoading.has(pr.id);
  const errMsg = state.prCommitsError.get(pr.id);

  let bodyHtml = '';
  if (isLoading) {
    bodyHtml = '<div class="pr-drawer-status">포함된 커밋을 불러오는 중...</div>';
  } else if (errMsg) {
    bodyHtml = `<div class="pr-drawer-status">커밋을 불러오지 못했습니다: ${escapeHtml(errMsg)}</div>`;
  } else if (!commits || commits.length === 0) {
    bodyHtml = '<div class="pr-drawer-status">포함된 커밋이 없습니다.</div>';
  } else {
    bodyHtml =
      '<div class="pr-commit-list">' +
      commits
        .map((c) => {
          const { category } = classifyTitle(c.title);
          const cat = getCategoryMeta(category);
          return `
            <a class="pr-commit-item" href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">
              <div class="pr-commit-top">
                <span class="badge-cat" style="--cat-light:${cat.color};--cat-dark:${cat.darkColor}"><span class="badge-cat-dot"></span>${escapeHtml(cat.short)}</span>
                <span class="badge-sha">${escapeHtml(c.sha)}</span>
              </div>
              <div class="pr-commit-title">${escapeHtml(c.title)}</div>
              <div class="pr-commit-meta">
                <span class="event-author">
                  <span class="dot" style="background:${getMemberColor(c.author)}"></span>
                  ${escapeHtml(c.author)}
                </span>
                <span>${escapeHtml(c.date)} ${escapeHtml(c.timeKst)}</span>
              </div>
            </a>
          `;
        })
        .join('') +
      '</div>';
  }

  const countText = commits ? `포함된 커밋 (${commits.length}건)` : '포함된 커밋';

  return `
    <div class="pr-drawer">
      <div class="pr-drawer-header">
        <span>${countText}</span>
        <a class="pr-github-link" href="${escapeHtml(pr.url)}" target="_blank" rel="noopener noreferrer">
          GitHub에서 PR 보기 ↗
        </a>
      </div>
      ${bodyHtml}
    </div>
  `;
}

function renderDetail(eventsByDate) {
  const titleEl = document.getElementById('detailDateTitle');
  const countEl = document.getElementById('detailCountBadge');
  const summaryEl = document.getElementById('detailMemberSummary');
  const listEl = document.getElementById('detailList');
  const feCountEl = document.getElementById('detailFeCount');
  const beCountEl = document.getElementById('detailBeCount');
  const prCountEl = document.getElementById('detailPrCount');
  const commitCountEl = document.getElementById('detailCommitCount');

  document.querySelectorAll('#detailRepoTabs .detail-repo-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.repo === state.detailRepoFilter);
  });
  document.querySelectorAll('#detailTypeTabs .detail-repo-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.type === state.detailTypeFilter);
  });

  if (!state.selectedDate) {
    titleEl.textContent = '날짜를 선택하세요';
    countEl.textContent = '0건';
    feCountEl.textContent = '0';
    beCountEl.textContent = '0';
    prCountEl.textContent = '0';
    commitCountEl.textContent = '0';
    summaryEl.innerHTML = '';
    listEl.innerHTML =
      '<div class="empty-state">달력에서 날짜를 클릭하면 그날의 커밋과 PR을 확인할 수 있습니다.</div>';
    return;
  }

  const allDayEvents = eventsByDate.get(state.selectedDate) || [];

  // Counts for FE/BE respect the current detailTypeFilter
  const eventsForRepoCount =
    state.detailTypeFilter === 'all'
      ? allDayEvents
      : allDayEvents.filter((ev) => ev.type === state.detailTypeFilter);
  feCountEl.textContent = String(
    eventsForRepoCount.filter((ev) => ev.repo === 'frontend').length
  );
  beCountEl.textContent = String(
    eventsForRepoCount.filter((ev) => ev.repo === 'backend').length
  );

  // Counts for PR/Commit respect the current detailRepoFilter
  const eventsForTypeCount =
    state.detailRepoFilter === 'all'
      ? allDayEvents
      : allDayEvents.filter((ev) => ev.repo === state.detailRepoFilter);
  prCountEl.textContent = String(eventsForTypeCount.filter((ev) => ev.type === 'pr').length);
  commitCountEl.textContent = String(
    eventsForTypeCount.filter((ev) => ev.type === 'commit').length
  );

  const dayEvents = eventsForTypeCount.filter(
    (ev) => state.detailTypeFilter === 'all' || ev.type === state.detailTypeFilter
  );

  titleEl.textContent = formatKoreanDate(state.selectedDate);
  countEl.textContent = `${dayEvents.length}건`;

  if (dayEvents.length === 0) {
    summaryEl.innerHTML = '';
    const emptyMsg =
      allDayEvents.length > 0
        ? '선택한 조건에 해당하는 활동 기록이 없습니다.'
        : '이 날짜에는 기록된 활동이 없습니다.';
    listEl.innerHTML = `<div class="empty-state">${emptyMsg}</div>`;
    return;
  }

  const byAuthor = new Map();
  for (const ev of dayEvents) {
    byAuthor.set(ev.author, (byAuthor.get(ev.author) || 0) + 1);
  }

  summaryEl.innerHTML = [...byAuthor.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(
      ([author, cnt]) =>
        `<span class="summary-pill">
          <span class="dot" style="background:${getMemberColor(author)}"></span>
          <span>${escapeHtml(author)}</span>
          <strong>${cnt}</strong>
        </span>`
    )
    .join('');

  const prs = dayEvents.filter((ev) => ev.type === 'pr');
  const commits = dayEvents.filter((ev) => ev.type === 'commit');

  const sections = [];

  if (prs.length > 0) {
    const items = prs
      .map((pr) => {
        const repoBadge = pr.repo === 'frontend' ? 'badge-fe' : 'badge-be';
        const cat = getCategoryMeta(pr.category);
        const isExpanded = state.expandedPrIds.has(pr.id);
        const stateBadge =
          pr.prState === 'merged'
            ? '<span class="badge badge-merged">Merged</span>'
            : pr.prState === 'open'
              ? '<span class="badge badge-open">Open</span>'
              : '<span class="badge badge-closed">Closed</span>';
        return `
          <div class="pr-card ${isExpanded ? 'expanded' : ''}">
            <button type="button" class="pr-toggle-btn" data-pr-id="${escapeHtml(pr.id)}" aria-expanded="${isExpanded}">
              <div class="event-meta">
                <span class="badge ${repoBadge}">${escapeHtml(pr.repoShort)}</span>
                <span class="badge-cat" style="--cat-light:${cat.color};--cat-dark:${cat.darkColor}"><span class="badge-cat-dot"></span>${escapeHtml(cat.label)}</span>
                ${stateBadge}
                <span class="badge-sha">#${pr.number}</span>
                <span class="pr-chevron">▸</span>
              </div>
              <div class="event-title">${escapeHtml(pr.title)}</div>
              <div class="event-footer">
                <span class="event-author">
                  <span class="dot" style="background:${getMemberColor(pr.author)}"></span>
                  ${escapeHtml(pr.author)}
                </span>
                <span>${escapeHtml(pr.timeKst)}</span>
              </div>
            </button>
            ${isExpanded ? renderPrDrawerContent(pr) : ''}
          </div>
        `;
      })
      .join('');

    sections.push(`
      <div>
        <h4 class="detail-section-title">
          <span>Pull Requests</span>
          <span>${prs.length}건</span>
        </h4>
        <div class="event-items">${items}</div>
      </div>
    `);
  }

  if (commits.length > 0) {
    const items = commits
      .map((c) => {
        const repoBadge = c.repo === 'frontend' ? 'badge-fe' : 'badge-be';
        const cat = getCategoryMeta(c.category);
        return `
          <a class="event-card" href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">
            <div class="event-meta">
              <span class="badge ${repoBadge}">${escapeHtml(c.repoShort)}</span>
              <span class="badge-cat" style="--cat-light:${cat.color};--cat-dark:${cat.darkColor}"><span class="badge-cat-dot"></span>${escapeHtml(cat.label)}</span>
              <span class="badge-sha">${escapeHtml(c.sha)}</span>
              ${c.isMerge ? '<span class="badge badge-closed">Merge</span>' : ''}
            </div>
            <div class="event-title">${escapeHtml(c.title)}</div>
            <div class="event-footer">
              <span class="event-author">
                <span class="dot" style="background:${getMemberColor(c.author)}"></span>
                ${escapeHtml(c.author)}
              </span>
              <span>${escapeHtml(c.timeKst)}</span>
            </div>
          </a>
        `;
      })
      .join('');

    sections.push(`
      <div>
        <h4 class="detail-section-title">
          <span>Commits</span>
          <span>${commits.length}건</span>
        </h4>
        <div class="event-items">${items}</div>
      </div>
    `);
  }

  listEl.innerHTML = sections.join('');
}

function renderReviewBanner() {
  const container = document.getElementById('reviewBanner');
  if (!container || !state.data) return;

  const allPending = Array.isArray(state.data.pendingReviewPrs)
    ? state.data.pendingReviewPrs
    : [];

  const pending = allPending.filter((pr) => {
    if (state.repoFilter !== 'all' && pr.repo !== state.repoFilter) return false;
    return true;
  });

  if (pending.length === 0) {
    container.classList.add('hidden');
    container.innerHTML = '';
    return;
  }

  container.classList.remove('hidden');

  const cardsHtml = pending
    .map((pr) => {
      const repoBadge = pr.repo === 'frontend' ? 'badge-fe' : 'badge-be';
      const approvedCount = pr.approvedCount ?? 0;
      const approvalBadgeClass =
        approvedCount === 0 ? 'badge-review-zero' : 'badge-review-one';
      const approvers = Array.isArray(pr.approvers)
        ? pr.approvers.map((name) => normalizeAuthor(name))
        : [];
      const commenters = Array.isArray(pr.commenters)
        ? pr.commenters.map((name) => normalizeAuthor(name))
        : [];
      const author = normalizeAuthor(pr.author);
      const remaining = Math.max(0, 2 - approvedCount);

      const chipParts = [];
      for (const name of approvers) {
        chipParts.push(`<span class="approver-chip">✓ ${escapeHtml(name)} 승인</span>`);
      }
      for (const name of commenters) {
        chipParts.push(`<span class="commenter-chip">💬 ${escapeHtml(name)} 코멘트</span>`);
      }
      if (approvers.length === 0 && commenters.length === 0) {
        chipParts.push(`<span class="waiting-chip">아직 승인 없음 · ${remaining}명 필요</span>`);
      } else if (remaining > 0) {
        chipParts.push(`<span class="waiting-chip">${remaining}명 더 필요</span>`);
      }

      return `
        <a class="review-pr-card" href="${escapeHtml(pr.url)}" target="_blank" rel="noopener noreferrer">
          <div class="review-pr-main">
            <div class="review-pr-meta">
              <span class="badge ${repoBadge}">${escapeHtml(pr.repoShort)}</span>
              <span class="badge ${approvalBadgeClass}">승인 ${approvedCount}/2</span>
              <span class="badge-sha">#${pr.number}</span>
              <span class="review-author-meta">· 작성자 ${escapeHtml(author)}</span>
            </div>
            <div class="review-pr-title" title="${escapeHtml(pr.title)}">${escapeHtml(pr.title)}</div>
            <div class="review-chips-row">${chipParts.join('')}</div>
          </div>
          <span class="review-pr-link">리뷰 ↗</span>
        </a>
      `;
    })
    .join('');

  container.innerHTML = `
    <button
      type="button"
      class="review-banner-toggle"
      id="reviewBannerToggleBtn"
      aria-expanded="${state.reviewBannerOpen}"
    >
      <div class="review-banner-left">
        <span class="review-pill">리뷰 대기 ${pending.length}건</span>
        <span class="review-banner-title">승인 2명 미만인 Open PR</span>
      </div>
      <span class="review-banner-arrow">${state.reviewBannerOpen ? '접기 ▴' : '펼치기 ▾'}</span>
    </button>
    ${state.reviewBannerOpen ? `<div class="review-banner-list">${cardsHtml}</div>` : ''}
  `;
}

function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getWeekStartKst(todayKey) {
  const [y, m, d] = todayKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMon = day === 0 ? -6 : 1 - day;
  return shiftDateKey(todayKey, diffToMon);
}

function computeMemberStreaks(events) {
  const todayKey = getTodayKst();
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const datesByMember = new Map();

  for (const ev of events) {
    if (ev.type === 'commit' && ev.isMerge) continue;
    if (!datesByMember.has(ev.author)) datesByMember.set(ev.author, new Set());
    datesByMember.get(ev.author).add(ev.date);
  }

  const streaks = new Map();
  for (const [author, dateSet] of datesByMember.entries()) {
    let cursor = dateSet.has(todayKey) ? todayKey : dateSet.has(yesterdayKey) ? yesterdayKey : null;
    let count = 0;
    while (cursor && dateSet.has(cursor)) {
      count += 1;
      cursor = shiftDateKey(cursor, -1);
    }
    streaks.set(author, count);
  }
  return streaks;
}

function getWorkEventsForFun() {
  if (!state.data) return [];
  return state.data.events.filter((ev) => !(ev.type === 'commit' && ev.isMerge));
}

function buildGrowthSeries(workEvents) {
  const byDate = new Map();
  for (const ev of workEvents) {
    if (!byDate.has(ev.date)) {
      byDate.set(ev.date, { date: ev.date, commits: 0, prs: 0 });
    }
    const bucket = byDate.get(ev.date);
    if (ev.type === 'commit') bucket.commits += 1;
    if (ev.type === 'pr') bucket.prs += 1;
  }

  const sortedDates = [...byDate.keys()].sort();
  if (sortedDates.length === 0) return [];

  let cumulative = 0;
  return sortedDates.map((date) => {
    const b = byDate.get(date);
    const daily = b.commits + b.prs;
    cumulative += daily;
    return {
      date,
      shortDate: date.slice(5).replace('-', '/'),
      commits: b.commits,
      prs: b.prs,
      daily,
      total: cumulative,
    };
  });
}

function renderGrowthSvg(series, mode) {
  if (series.length === 0) {
    return '<div class="empty-state">아직 표시할 팀 활동 데이터가 없습니다.</div>';
  }

  const w = 720;
  const h = 210;
  const padL = 42;
  const padR = 18;
  const padT = 26;
  const padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const maxVal =
    mode === 'cumulative'
      ? Math.max(1, ...series.map((d) => d.total))
      : Math.max(1, ...series.map((d) => d.daily));
  const yMax = Math.max(5, Math.ceil(maxVal / 5) * 5);

  const grids = [0, 0.5, 1]
    .map((ratio) => {
      const y = padT + innerH * (1 - ratio);
      const val = Math.round(yMax * ratio);
      return `
        <line class="growth-grid-line" x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" />
        <text class="growth-axis-label" x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${val}</text>
      `;
    })
    .join('');

  let content = '';
  const n = series.length;
  const slotW = innerW / Math.max(1, n);

  if (mode === 'cumulative') {
    const pts = series.map((d, i) => {
      const x = n === 1 ? padL + innerW / 2 : padL + (i / (n - 1)) * innerW;
      const y = padT + innerH * (1 - d.total / yMax);
      return { x, y, i, d };
    });
    const linePath = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' ');
    const areaPath =
      linePath +
      ` L${pts[pts.length - 1].x.toFixed(1)},${padT + innerH} L${pts[0].x.toFixed(1)},${padT + innerH} Z`;
    const dotsAndHits = pts
      .map(
        (p) => `
          <circle class="growth-dot" data-dot-idx="${p.i}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" />
          <rect
            class="growth-hit"
            data-hit-idx="${p.i}"
            data-xpct="${((p.x / w) * 100).toFixed(2)}"
            data-ypct="${((p.y / h) * 100).toFixed(2)}"
            x="${(p.x - slotW / 2).toFixed(1)}"
            y="${padT}"
            width="${slotW.toFixed(1)}"
            height="${innerH}"
          />
        `
      )
      .join('');
    content = `
      <path class="growth-area" d="${areaPath}" />
      <path class="growth-line" d="${linePath}" />
      ${dotsAndHits}
    `;
  } else {
    const barW = Math.max(8, Math.min(34, slotW * 0.62));
    content = series
      .map((d, i) => {
        const cx = padL + (i + 0.5) * slotW;
        const x = cx - barW / 2;
        const bh = Math.max(2, (d.daily / yMax) * innerH);
        const y = padT + innerH - bh;
        return `
          <rect class="growth-bar" data-bar-idx="${i}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" />
          <rect
            class="growth-hit"
            data-hit-idx="${i}"
            data-xpct="${((cx / w) * 100).toFixed(2)}"
            data-ypct="${((y / h) * 100).toFixed(2)}"
            x="${(padL + i * slotW).toFixed(1)}"
            y="${padT}"
            width="${slotW.toFixed(1)}"
            height="${innerH}"
          />
        `;
      })
      .join('');
  }

  const step = Math.max(1, Math.ceil(n / 7));
  const xLabels = series
    .map((d, i) => {
      if (i !== 0 && i !== n - 1 && i % step !== 0) return '';
      const x =
        mode === 'cumulative'
          ? n === 1
            ? padL + innerW / 2
            : padL + (i / (n - 1)) * innerW
          : padL + (i + 0.5) * slotW;
      return `<text class="growth-axis-label" x="${x.toFixed(1)}" y="${h - 8}" text-anchor="middle">${escapeHtml(d.shortDate)}</text>`;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" class="growth-svg" id="growthSvg" role="img" aria-label="우리 팀 성장 그래프">
      ${grids}
      ${content}
      ${xLabels}
    </svg>
  `;
}

const PRESENTATION_DATE = '2026-12-23';

function computeDdayLabel(todayKey, targetKey) {
  const [ty, tm, td] = todayKey.split('-').map(Number);
  const [gy, gm, gd] = targetKey.split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(gy, gm - 1, gd);
  const diffDays = Math.round((targetUtc - todayUtc) / (24 * 60 * 60 * 1000));
  if (diffDays > 0) return `D-${diffDays}`;
  if (diffDays === 0) return 'D-Day';
  return `D+${Math.abs(diffDays)}`;
}

function renderFunBoard() {
  const container = document.getElementById('funTabView');
  if (!container || !state.data) return;

  const todayKey = getTodayKst();
  const sevenDaysAgoKey = shiftDateKey(todayKey, -6);
  const workEvents = getWorkEventsForFun();
  const todayEvents = workEvents.filter((ev) => ev.date === todayKey);
  const todayCommits = todayEvents.filter((ev) => ev.type === 'commit');

  // 1. Mini Awards (4 in 1 clean horizontal row — strictly today KST)
  const earliestToday = [...todayCommits].sort((a, b) => a.timeKst.localeCompare(b.timeKst))[0];
  const earlyBird = earliestToday
    ? { winner: earliestToday.author, desc: `오늘 ${earliestToday.timeKst}` }
    : { winner: '대기 중', desc: '오늘 첫 커밋' };

  const isNightTime = (t) => {
    const h = Number((t || '12:00').split(':')[0]);
    return h >= 0 && h < 6;
  };
  const nightToday = todayCommits.filter((ev) => isNightTime(ev.timeKst));
  const latestNight = [...nightToday].sort((a, b) => b.timeKst.localeCompare(a.timeKst))[0];
  const nightOwl = latestNight
    ? { winner: latestNight.author, desc: `오늘 ${latestNight.timeKst}` }
    : { winner: '대기 중', desc: '새벽 00~06시' };

  const fixToday = todayEvents.filter((ev) => ev.category === 'fix');
  const fixCounts = new Map();
  for (const ev of fixToday) {
    fixCounts.set(ev.author, (fixCounts.get(ev.author) || 0) + 1);
  }
  const topFixer = [...fixCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const bugHunter = topFixer
    ? { winner: topFixer[0], desc: `오늘 fix ${topFixer[1]}건` }
    : { winner: '대기 중', desc: '오늘 버그 수정' };

  const todayReviews = state.data.reviewApprovalsByDate?.[todayKey] || [];
  const topReviewer = todayReviews[0];
  const reviewFairy = topReviewer
    ? { winner: normalizeAuthor(topReviewer.reviewer), desc: `오늘 승인 ${topReviewer.count}회` }
    : { winner: '대기 중', desc: '오늘 PR 승인' };

  const awardsHtml = `
    <div class="fun-awards-row">
      <div class="award-card-compact">
        <div class="award-compact-left">
          <div class="award-title">☀️ 얼리버드</div>
          <div class="award-winner">${escapeHtml(earlyBird.winner)}</div>
        </div>
        <div class="award-compact-right">${escapeHtml(earlyBird.desc)}</div>
      </div>
      <div class="award-card-compact">
        <div class="award-compact-left">
          <div class="award-title">🦉 올빼미</div>
          <div class="award-winner">${escapeHtml(nightOwl.winner)}</div>
        </div>
        <div class="award-compact-right">${escapeHtml(nightOwl.desc)}</div>
      </div>
      <div class="award-card-compact">
        <div class="award-compact-left">
          <div class="award-title">🐛 버그 헌터</div>
          <div class="award-winner">${escapeHtml(bugHunter.winner)}</div>
        </div>
        <div class="award-compact-right">${escapeHtml(bugHunter.desc)}</div>
      </div>
      <div class="award-card-compact">
        <div class="award-compact-left">
          <div class="award-title">🤝 리뷰 요정</div>
          <div class="award-winner">${escapeHtml(reviewFairy.winner)}</div>
        </div>
        <div class="award-compact-right">${escapeHtml(reviewFairy.desc)}</div>
      </div>
    </div>
  `;

  // 2. Team Growth Series + Highlights
  const series = buildGrowthSeries(workEvents);
  state.growthSeries = series;
  const totalCount = series.length > 0 ? series[series.length - 1].total : 0;
  const latestPoint = series.length > 0 ? series[series.length - 1] : null;
  const peakPoint =
    series.length > 0
      ? [...series].sort((a, b) => b.daily - a.daily)[0]
      : null;

  const mergedPrs = state.data.events
    .filter((ev) => ev.type === 'pr' && ev.prState === 'merged')
    .sort((a, b) => new Date(b.mergedAt || b.timestamp) - new Date(a.mergedAt || a.timestamp));
  const mergedFeCount = mergedPrs.filter((pr) => pr.repo === 'frontend').length;
  const mergedBeCount = mergedPrs.filter((pr) => pr.repo === 'backend').length;
  const recentMerged = mergedPrs.slice(0, 4);

  const ddayLabel = computeDdayLabel(todayKey, PRESENTATION_DATE);

  const defaultHoverRight = latestPoint
    ? `커밋 ${latestPoint.commits}건 · PR ${latestPoint.prs}건 (당일 ${latestPoint.daily}건 / 누적 ${latestPoint.total}건)`
    : '기록 없음';

  const mergedCardsHtml =
    recentMerged.length > 0
      ? recentMerged
          .map((pr) => {
            const repoBadge = pr.repo === 'frontend' ? 'badge-fe' : 'badge-be';
            const mergedDateStr = pr.mergedDate
              ? pr.mergedDate.slice(5).replace('-', '/')
              : pr.date.slice(5).replace('-', '/');
            return `
              <a class="merged-card" href="${escapeHtml(pr.url)}" target="_blank" rel="noopener noreferrer">
                <div class="merged-card-main">
                  <div class="merged-card-meta">
                    <span class="badge ${repoBadge}">${escapeHtml(pr.repoShort)}</span>
                    <span class="badge badge-merged">Merged</span>
                    <span class="badge-sha">#${pr.number}</span>
                  </div>
                  <div class="merged-card-title" title="${escapeHtml(pr.title)}">${escapeHtml(pr.title)}</div>
                  <div class="merged-card-sub">${escapeHtml(pr.author)} · ${escapeHtml(mergedDateStr)} 머지</div>
                </div>
                <span class="merged-card-link">보기 ↗</span>
              </a>
            `;
          })
          .join('')
      : '<div class="empty-state">아직 머지된 PR이 없습니다.</div>';

  container.innerHTML = `
    <div class="fun-hero-card">
      <div class="fun-hero-top">
        <div class="fun-hero-title-row">
          <span class="fun-crown-pill">✨ 오늘의 미니 어워드</span>
          <span class="fun-gap-text">오늘의 작은 기록을 함께 축하해요</span>
        </div>
        <button type="button" class="fun-refresh-btn" id="liveRefreshBtn" ${state.liveRefreshing ? 'disabled' : ''}>
          ${state.liveRefreshing ? '⏳ 불러오는 중...' : '🔄 실시간 갱신'}
        </button>
      </div>
      ${state.liveStatusMsg ? `<div class="fun-live-msg">${escapeHtml(state.liveStatusMsg)}</div>` : ''}
      ${awardsHtml}
    </div>

    <div class="fun-mid-grid">
      <div class="highlight-panel">
        <div class="fun-panel-header">
          <h3 class="fun-panel-title">⭐ 우리 팀 하이라이트</h3>
          <span class="fun-panel-sub">MONO / KEYS</span>
        </div>

        <div class="dday-card">
          <div>
            <div class="dday-label">🎯 프로젝트 발표까지</div>
            <div class="dday-sub">${formatKoreanDate(PRESENTATION_DATE)}</div>
          </div>
          <div class="dday-value">${escapeHtml(ddayLabel)}</div>
        </div>

        <div class="highlight-item">
          <div>
            <div class="highlight-label">🔥 가장 불태웠던 날</div>
            <div class="highlight-main">${peakPoint ? escapeHtml(formatKoreanDate(peakPoint.date)) : '-'}</div>
            <div class="highlight-sub">${peakPoint ? `커밋 ${peakPoint.commits}건 · PR ${peakPoint.prs}건` : '기록 없음'}</div>
          </div>
          <span class="growth-total-pill">${peakPoint ? `${peakPoint.daily}건` : '-'}</span>
        </div>

        <div class="highlight-item">
          <div>
            <div class="highlight-label">🎉 총 머지 완료 PR</div>
            <div class="highlight-sub">Frontend ${mergedFeCount}건 · Backend ${mergedBeCount}건</div>
          </div>
          <div class="highlight-num">${mergedPrs.length}건</div>
        </div>
      </div>

      <div class="growth-panel">
        <div class="growth-header">
          <div class="growth-title-group">
            <h3 class="fun-panel-title">📈 우리 팀 성장 그래프</h3>
            <span class="growth-total-pill">총 ${totalCount.toLocaleString()}건 · ${series.length}일 함께 기록</span>
          </div>
          <div class="growth-mode-toggle" id="growthModeToggle">
            <button
              type="button"
              class="growth-mode-btn ${state.growthChartMode === 'cumulative' ? 'active' : ''}"
              data-mode="cumulative"
            >
              누적 성장
            </button>
            <button
              type="button"
              class="growth-mode-btn ${state.growthChartMode === 'daily' ? 'active' : ''}"
              data-mode="daily"
            >
              일별 추이
            </button>
          </div>
        </div>

        <div class="growth-chart-wrap" id="growthChartWrap">
          <div id="growthFloatTip" class="growth-floating-tooltip hidden"></div>
          ${renderGrowthSvg(series, state.growthChartMode)}
        </div>

        <div class="growth-hover-bar">
          <span id="growthHoverDate" class="growth-hover-date">
            ${latestPoint ? `📅 ${escapeHtml(latestPoint.date)} (그래프에 마우스를 올려보세요)` : '데이터 없음'}
          </span>
          <span id="growthHoverDetail">${escapeHtml(defaultHoverRight)}</span>
        </div>
      </div>
    </div>

    <div class="merged-panel">
      <div class="fun-panel-header">
        <h3 class="fun-panel-title">🎉 최근 머지된 PR</h3>
        <span class="fun-panel-sub">최근 완료한 팀 작업 ${recentMerged.length}건</span>
      </div>
      <div class="merged-grid">${mergedCardsHtml}</div>
    </div>
  `;
}

function updateGrowthHover(hitEl) {
  const idx = Number(hitEl.dataset.hitIdx);
  const point = state.growthSeries[idx];
  if (!point) return;

  const tip = document.getElementById('growthFloatTip');
  if (tip) {
    const xPct = Number(hitEl.dataset.xpct);
    const yPct = Number(hitEl.dataset.ypct);
    tip.textContent =
      state.growthChartMode === 'daily'
        ? `${point.shortDate} · 커밋 ${point.commits}건 · PR ${point.prs}건`
        : `${point.shortDate} · 누적 ${point.total}건 (커밋 ${point.commits} · PR ${point.prs})`;
    tip.style.left = `${Math.min(84, Math.max(16, xPct))}%`;
    tip.style.top = `${Math.max(22, yPct - 4)}%`;
    tip.classList.remove('hidden');
  }

  const dateEl = document.getElementById('growthHoverDate');
  const detailEl = document.getElementById('growthHoverDetail');
  if (dateEl) dateEl.textContent = `📅 ${formatKoreanDate(point.date)}`;
  if (detailEl) {
    detailEl.textContent = `커밋 ${point.commits}건 · PR ${point.prs}건 (당일 ${point.daily}건 / 누적 ${point.total}건)`;
  }

  document.querySelectorAll('#growthSvg .growth-bar').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.barIdx) === idx);
  });
  document.querySelectorAll('#growthSvg .growth-dot').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.dotIdx) === idx);
  });
}

function clearGrowthHover() {
  const tip = document.getElementById('growthFloatTip');
  if (tip) tip.classList.add('hidden');
  document.querySelectorAll('#growthSvg .growth-bar').forEach((el) => el.classList.remove('active'));
  document.querySelectorAll('#growthSvg .growth-dot').forEach((el) => el.classList.remove('active'));
}

async function syncLiveOpenPrs() {
  if (!state.data?.repos) return 0;

  const kstDateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const kstTimeFmt = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const isBot = (name) => {
    const lower = (name || '').toLowerCase();
    return lower.endsWith('[bot]') || lower.includes('copilot') || lower === 'dependabot';
  };

  const prevPendingById = new Map(
    (state.data.pendingReviewPrs || []).map((pr) => [pr.id, pr])
  );
  const existingEventById = new Map(state.data.events.map((ev) => [ev.id, ev]));

  const nextPending = [];
  let addedPrs = 0;

  try {
    const repoResults = await Promise.all(
      state.data.repos.map(async (repoMeta) => {
        const res = await fetch(
          `https://api.github.com/repos/${repoMeta.fullName}/pulls?state=all&sort=updated&direction=desc&per_page=20`,
          { headers: { Accept: 'application/vnd.github+json' } }
        );
        if (!res.ok) return null;
        const prs = await res.json();
        return { repoMeta, prs: Array.isArray(prs) ? prs : [] };
      })
    );

    // If any repo failed (e.g. rate limit), keep existing data safe
    if (repoResults.some((r) => r === null)) return 0;

    for (const { repoMeta, prs } of repoResults) {
      for (const pr of prs) {
        const rawAuthor = pr.user?.login || 'unknown';
        if (isBot(rawAuthor)) continue;
        const author = normalizeAuthor(rawAuthor);
        const id = `pr-${repoMeta.id}-${pr.number}`;
        const ts = pr.created_at || new Date().toISOString();
        const dateKey = kstDateFmt.format(new Date(ts));
        const timeKst = kstTimeFmt.format(new Date(ts));
        const title = pr.title || `(PR #${pr.number})`;
        const prState = pr.merged_at ? 'merged' : pr.state;
        const mergedAt = pr.merged_at || null;
        const mergedDate = mergedAt ? kstDateFmt.format(new Date(mergedAt)) : null;

        let approvers = prevPendingById.get(id)?.approvers || [];
        let commenters = prevPendingById.get(id)?.commenters || [];

        if (pr.state === 'open') {
          // Always check live reviews for open PRs so recent approvals & comments appear immediately
          try {
            const revRes = await fetch(
              `https://api.github.com/repos/${repoMeta.fullName}/pulls/${pr.number}/reviews?per_page=50`,
              { headers: { Accept: 'application/vnd.github+json' } }
            );
            if (revRes.ok) {
              const reviews = await revRes.json();
              const latestState = new Map();
              const commenterSet = new Set();
              for (const r of reviews) {
                const rLogin = r.user?.login || '';
                if (!rLogin || isBot(rLogin)) continue;
                const reviewer = normalizeAuthor(rLogin);
                if (reviewer === author) continue;
                if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED' || r.state === 'DISMISSED') {
                  latestState.set(reviewer, r.state);
                }
                if (r.state === 'COMMENTED' || r.state === 'CHANGES_REQUESTED') {
                  commenterSet.add(reviewer);
                }
              }
              approvers = [...latestState.entries()]
                .filter(([, st]) => st === 'APPROVED')
                .map(([reviewer]) => reviewer);
              const approverSet = new Set(approvers);
              commenters = [...commenterSet].filter((c) => !approverSet.has(c));
            }
          } catch {}

          if (approvers.length < 2) {
            nextPending.push({
              id,
              repo: repoMeta.id,
              repoShort: repoMeta.shortLabel,
              number: pr.number,
              title,
              author,
              date: dateKey,
              timeKst,
              timestamp: ts,
              url: pr.html_url,
              approvers,
              commenters,
              approvedCount: approvers.length,
            });
          }
        }

        const existingEv = existingEventById.get(id);
        if (existingEv) {
          // Update state/mergedAt/title in case an open PR was just merged or closed
          existingEv.title = title;
          existingEv.prState = prState;
          existingEv.mergedAt = mergedAt;
          existingEv.mergedDate = mergedDate;
          Object.assign(existingEv, classifyTitle(title));
          if (pr.state === 'open') {
            existingEv.approvers = approvers;
            existingEv.commenters = commenters;
            existingEv.approvedCount = approvers.length;
          }
        } else {
          const newEv = {
            id,
            type: 'pr',
            repo: repoMeta.id,
            repoLabel: repoMeta.label,
            repoShort: repoMeta.shortLabel,
            author,
            authorName: rawAuthor,
            avatar: pr.user?.avatar_url || null,
            date: dateKey,
            timeKst,
            timestamp: ts,
            title,
            number: pr.number,
            prState,
            approvers: pr.state === 'open' ? approvers : null,
            commenters: pr.state === 'open' ? commenters : null,
            approvedCount: pr.state === 'open' ? approvers.length : null,
            mergedAt,
            mergedDate,
            url: pr.html_url,
            commits: null,
            isMerge: false,
            ...classifyTitle(title),
          };
          state.data.events.unshift(newEv);
          existingEventById.set(id, newEv);
          addedPrs += 1;
        }
      }
    }

    nextPending.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    state.data.pendingReviewPrs = nextPending;
    state.data.events.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    renderAll();
    return addedPrs;
  } catch {
    return 0;
  }
}

async function refreshTodayLive() {
  if (state.liveRefreshing || !state.data) return;
  state.liveRefreshing = true;
  state.liveStatusMsg = 'GitHub 전체 브랜치에서 오늘 최신 활동을 확인하는 중...';
  renderFunBoard();

  try {
    const todayKey = getTodayKst();
    const existingIds = new Set(state.data.events.map((ev) => ev.id));

    const kstDateFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const kstTimeFmt = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const isBot = (name) => {
      const lower = (name || '').toLowerCase();
      return lower.endsWith('[bot]') || lower.includes('copilot') || lower === 'dependabot';
    };

    let addedCommits = 0;
    let addedPrs = 0;
    let addedReviews = 0;

    if (!state.data.reviewApprovalsByDate) {
      state.data.reviewApprovalsByDate = {};
    }

    for (const repoMeta of state.data.repos) {
      const res = await fetch(
        `https://api.github.com/repos/${repoMeta.fullName}/events?per_page=100`,
        { headers: { Accept: 'application/vnd.github+json' } }
      );
      if (!res.ok) {
        if (res.status === 403) {
          throw new Error('GitHub API 호출 한도 초과 (잠시 후 다시 시도해 주세요)');
        }
        continue;
      }

      const repoEvents = await res.json();
      for (const ge of repoEvents) {
        if (!ge?.created_at) continue;
        const evDate = kstDateFmt.format(new Date(ge.created_at));
        if (evDate !== todayKey) continue;

        const actorLogin = ge.actor?.login || 'unknown';
        if (isBot(actorLogin)) continue;

        // 1. PushEvent (covers ALL branches including feature/*, fix/* before PR/merge!)
        if (ge.type === 'PushEvent' && Array.isArray(ge.payload?.commits)) {
          for (const c of ge.payload.commits) {
            if (!c?.sha) continue;
            const id = `commit-${repoMeta.id}-${c.sha.slice(0, 7)}`;
            if (existingIds.has(id)) continue;

            const rawAuthor = c.author?.name || actorLogin;
            if (isBot(rawAuthor)) continue;

            const title = (c.message || '').split('\n')[0].trim() || '(메시지 없음)';
            const isMerge = /^merge\b/i.test(title);
            const ev = {
              id,
              type: 'commit',
              repo: repoMeta.id,
              repoLabel: repoMeta.label,
              repoShort: repoMeta.shortLabel,
              author: normalizeAuthor(actorLogin !== 'unknown' ? actorLogin : rawAuthor),
              authorName: rawAuthor,
              avatar: ge.actor?.avatar_url || null,
              date: evDate,
              timeKst: kstTimeFmt.format(new Date(ge.created_at)),
              timestamp: ge.created_at,
              title,
              sha: c.sha.slice(0, 7),
              url: `https://github.com/${repoMeta.fullName}/commit/${c.sha}`,
              isMerge,
              ...classifyTitle(title),
            };
            existingIds.add(id);
            state.data.events.unshift(ev);
            addedCommits += 1;
          }
        }

        // 2. PullRequestEvent (newly opened PR today)
        if (ge.type === 'PullRequestEvent' && ge.payload?.action === 'opened' && ge.payload?.pull_request) {
          const pr = ge.payload.pull_request;
          const id = `pr-${repoMeta.id}-${pr.number}`;
          if (!existingIds.has(id)) {
            const title = pr.title || `(PR #${pr.number})`;
            const ev = {
              id,
              type: 'pr',
              repo: repoMeta.id,
              repoLabel: repoMeta.label,
              repoShort: repoMeta.shortLabel,
              author: normalizeAuthor(pr.user?.login || actorLogin),
              authorName: pr.user?.login || actorLogin,
              avatar: pr.user?.avatar_url || ge.actor?.avatar_url || null,
              date: evDate,
              timeKst: kstTimeFmt.format(new Date(pr.created_at || ge.created_at)),
              timestamp: pr.created_at || ge.created_at,
              title,
              number: pr.number,
              prState: pr.merged_at ? 'merged' : pr.state || 'open',
              mergedAt: pr.merged_at || null,
              mergedDate: pr.merged_at ? kstDateFmt.format(new Date(pr.merged_at)) : null,
              url: pr.html_url || `https://github.com/${repoMeta.fullName}/pull/${pr.number}`,
              commits: null,
              isMerge: false,
              ...classifyTitle(title),
            };
            existingIds.add(id);
            state.data.events.unshift(ev);
            addedPrs += 1;
          }
        }

        // 3. PullRequestReviewEvent (PR approval today)
        if (
          ge.type === 'PullRequestReviewEvent' &&
          ge.payload?.review?.state?.toLowerCase() === 'approved'
        ) {
          const reviewer = normalizeAuthor(actorLogin);
          const prAuthor = normalizeAuthor(ge.payload?.pull_request?.user?.login || '');
          if (reviewer !== prAuthor) {
            const list = state.data.reviewApprovalsByDate[todayKey] || [];
            const existing = list.find((item) => normalizeAuthor(item.reviewer) === reviewer);
            if (!existing) {
              list.push({ reviewer, count: 1 });
              addedReviews += 1;
            }
            list.sort((a, b) => b.count - a.count);
            state.data.reviewApprovalsByDate[todayKey] = list;
          }
        }
      }
    }

    addedPrs += await syncLiveOpenPrs();

    state.data.events.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    const nowTime = kstTimeFmt.format(new Date());
    const totalAdded = addedCommits + addedPrs + addedReviews;
    if (totalAdded > 0) {
      const parts = [];
      if (addedCommits > 0) parts.push(`커밋 ${addedCommits}건`);
      if (addedPrs > 0) parts.push(`PR ${addedPrs}건`);
      if (addedReviews > 0) parts.push(`리뷰 승인 ${addedReviews}건`);
      state.liveStatusMsg = `✨ 방금 ${parts.join(' · ')}을 반영했습니다! (${nowTime} 기준)`;
    } else {
      state.liveStatusMsg = `최신 상태입니다. 새로 추가된 활동이 없습니다. (${nowTime} 기준)`;
    }
  } catch (err) {
    state.liveStatusMsg = `갱신 실패: ${err.message}`;
  } finally {
    state.liveRefreshing = false;
    renderAll();
  }
}

function syncActiveTab() {
  document.querySelectorAll('#pageTabs .page-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });
  document
    .getElementById('calendarTabView')
    .classList.toggle('hidden', state.activeTab !== 'calendar');
  document
    .getElementById('funTabView')
    .classList.toggle('hidden', state.activeTab !== 'fun');
}

function renderAll() {
  const filteredEvents = getFilteredEvents();
  const eventsByDate = groupEventsByDate(filteredEvents);
  syncActiveTab();
  renderReviewBanner();
  renderFunBoard();
  renderCategoryFilter();
  renderMemberFilter();
  renderStats(filteredEvents);
  renderCalendar(eventsByDate);
  renderDetail(eventsByDate);
}

function jumpToDate(dateKey) {
  const [y, m] = dateKey.split('-').map(Number);
  state.year = y;
  state.month = m - 1;
  state.selectedDate = dateKey;
  renderAll();
}

function bindEvents() {
  document.getElementById('prevMonthBtn').addEventListener('click', () => {
    state.month -= 1;
    if (state.month < 0) {
      state.month = 11;
      state.year -= 1;
    }
    renderAll();
  });

  document.getElementById('nextMonthBtn').addEventListener('click', () => {
    state.month += 1;
    if (state.month > 11) {
      state.month = 0;
      state.year += 1;
    }
    renderAll();
  });

  document.getElementById('todayBtn').addEventListener('click', () => {
    jumpToDate(getTodayKst());
  });

  document.getElementById('latestBtn').addEventListener('click', () => {
    const filtered = getFilteredEvents();
    if (filtered.length > 0) {
      jumpToDate(filtered[0].date);
    } else {
      jumpToDate(getTodayKst());
    }
  });

  document.getElementById('viewModeFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.viewMode = btn.dataset.value;
    document.querySelectorAll('#viewModeFilter .seg-btn').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
    renderAll();
  });

  document.getElementById('repoFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.repoFilter = btn.dataset.value;
    document.querySelectorAll('#repoFilter .seg-btn').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
    renderAll();
  });

  document.getElementById('typeFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.typeFilter = btn.dataset.value;
    document.querySelectorAll('#typeFilter .seg-btn').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
    renderAll();
  });

  document.getElementById('hideMergeToggle').addEventListener('change', (e) => {
    state.hideMergeCommits = e.target.checked;
    renderAll();
  });

  document.getElementById('categoryFilter').addEventListener('click', (e) => {
    const chip = e.target.closest('.cat-chip');
    if (!chip) return;
    state.categoryFilter = chip.dataset.category;
    renderAll();
  });

  document.getElementById('pageTabs').addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.page-tab');
    if (!tabBtn) return;
    state.activeTab = tabBtn.dataset.tab;
    syncActiveTab();
  });

  const funTabEl = document.getElementById('funTabView');
  funTabEl.addEventListener('click', (e) => {
    const refreshBtn = e.target.closest('#liveRefreshBtn');
    if (refreshBtn) {
      refreshTodayLive();
      return;
    }
    const modeBtn = e.target.closest('.growth-mode-btn');
    if (modeBtn) {
      state.growthChartMode = modeBtn.dataset.mode;
      renderFunBoard();
      return;
    }
    const hitEl = e.target.closest('.growth-hit');
    if (hitEl) {
      updateGrowthHover(hitEl);
    }
  });

  funTabEl.addEventListener('mouseover', (e) => {
    const hitEl = e.target.closest('.growth-hit');
    if (hitEl) {
      updateGrowthHover(hitEl);
    }
  });

  funTabEl.addEventListener('mouseout', (e) => {
    if (e.target.closest('.growth-hit') && !e.relatedTarget?.closest?.('.growth-hit')) {
      clearGrowthHover();
    }
  });

  document.getElementById('reviewBanner').addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('#reviewBannerToggleBtn');
    if (!toggleBtn) return;
    state.reviewBannerOpen = !state.reviewBannerOpen;
    renderReviewBanner();
  });

  document.getElementById('memberFilter').addEventListener('click', (e) => {
    const chip = e.target.closest('.member-chip');
    if (!chip) return;
    state.memberFilter = chip.dataset.member;
    renderAll();
  });

  document.getElementById('detailRepoTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.detail-repo-btn');
    if (!btn) return;
    const repo = btn.dataset.repo;
    state.detailRepoFilter = state.detailRepoFilter === repo ? 'all' : repo;
    renderAll();
  });

  document.getElementById('detailTypeTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.detail-repo-btn');
    if (!btn) return;
    const type = btn.dataset.type;
    state.detailTypeFilter = state.detailTypeFilter === type ? 'all' : type;
    renderAll();
  });

  document.getElementById('detailList').addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('.pr-toggle-btn');
    if (!toggleBtn) return;
    const prId = toggleBtn.dataset.prId;
    if (state.expandedPrIds.has(prId)) {
      state.expandedPrIds.delete(prId);
      renderAll();
    } else {
      state.expandedPrIds.add(prId);
      const pr = state.data?.events?.find((ev) => ev.id === prId);
      renderAll();
      if (pr) {
        fetchPrCommitsIfNeeded(pr);
      }
    }
  });

  document.getElementById('calendarGrid').addEventListener('click', (e) => {
    const cell = e.target.closest('.day-cell');
    if (!cell) return;
    const dateKey = cell.dataset.date;
    const [y, m] = dateKey.split('-').map(Number);
    state.selectedDate = dateKey;
    if (y !== state.year || m - 1 !== state.month) {
      state.year = y;
      state.month = m - 1;
    }
    renderAll();
  });
}

function initTheme() {
  const btn = document.getElementById('themeToggleBtn');
  if (!btn) return;

  function syncButton() {
    const isDark = document.documentElement.dataset.theme === 'dark';
    btn.textContent = isDark ? '☀ 라이트' : '☾ 다크';
    btn.setAttribute('aria-pressed', String(isDark));
  }

  syncButton();

  btn.addEventListener('click', () => {
    const nextDark = document.documentElement.dataset.theme !== 'dark';
    if (nextDark) {
      document.documentElement.dataset.theme = 'dark';
    } else {
      delete document.documentElement.dataset.theme;
    }
    try {
      localStorage.setItem('monokeys-theme', nextDark ? 'dark' : 'light');
    } catch {}
    syncButton();
  });
}

async function init() {
  initTheme();
  bindEvents();
  try {
    const res = await fetch('./data.json', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const rawData = await res.json();
    rawData.events = rawData.events.map((ev) => ({
      ...ev,
      author: normalizeAuthor(ev.author),
      ...classifyTitle(ev.title),
    }));

    const memberMap = new Map();
    for (const ev of rawData.events) {
      if (!memberMap.has(ev.author)) {
        memberMap.set(ev.author, {
          login: ev.author,
          avatar: ev.avatar || null,
          commits: 0,
          prs: 0,
          total: 0,
        });
      }
      const m = memberMap.get(ev.author);
      if (!m.avatar && ev.avatar) m.avatar = ev.avatar;
      if (ev.type === 'commit') m.commits += 1;
      if (ev.type === 'pr') m.prs += 1;
      m.total += 1;
    }
    rawData.members = [...memberMap.values()].sort((a, b) => b.total - a.total);

    state.data = rawData;

    state.data.members.forEach((m, idx) => {
      state.memberColors.set(m.login, MEMBER_COLORS[idx % MEMBER_COLORS.length]);
    });

    renderRepoLinks();
    document.getElementById('updatedAt').textContent =
      `마지막 업데이트: ${formatUpdatedAt(state.data.generatedAt)} (KST)`;

    // Open on the most recent activity date so the calendar immediately shows data
    const latest = state.data.events[0]?.date || getTodayKst();
    jumpToDate(latest);

    // Immediately sync live Open PRs in background so newly opened PRs appear right away
    syncLiveOpenPrs();
  } catch (err) {
    document.getElementById('updatedAt').textContent = '데이터를 불러오지 못했습니다.';
    document.getElementById('detailList').innerHTML = `
      <div class="empty-state">
        <code>data.json</code>을 불러오지 못했습니다.<br />
        먼저 <code>node activity-calendar/fetch-data.mjs</code>를 실행해 주세요.<br />
        <small>(${escapeHtml(err.message)})</small>
      </div>
    `;
  }
}

init();

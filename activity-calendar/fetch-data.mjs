import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const REPOS = [
  {
    id: 'frontend',
    label: 'Frontend',
    shortLabel: 'FE',
    owner: 'nana-779',
    repo: 'monokeys-frontend',
    branches: ['main', 'develop'],
  },
  {
    id: 'backend',
    label: 'Backend',
    shortLabel: 'BE',
    owner: 'nana-779',
    repo: 'monokeys-backend',
    branches: ['main', 'develop'],
  },
];

const TOKEN = process.env.GITHUB_TOKEN || '';

const kstDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const kstTimeFormatter = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function toKstDate(isoString) {
  return kstDateFormatter.format(new Date(isoString));
}

function toKstTime(isoString) {
  return kstTimeFormatter.format(new Date(isoString));
}

async function githubFetch(url) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'monokeys-activity-calendar',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }

  const res = await fetch(url, { headers });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status} for ${url}: ${body.slice(0, 300)}`);
  }
  return res.json();
}

async function fetchPaginated(baseUrl, maxPages = 10) {
  const items = [];
  for (let page = 1; page <= maxPages; page++) {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const data = await githubFetch(`${baseUrl}${sep}per_page=100&page=${page}`);
    if (!data || !Array.isArray(data) || data.length === 0) break;
    items.push(...data);
    if (data.length < 100) break;
  }
  return items;
}

const AUTHOR_ALIASES = {
  'oooiae99-bit': '이재규',
  'holemandkw-ship-it': '이재규',
  이재규: '이재규',
  'nana-779': '다인',
  다인: '다인',
};

function normalizeAuthor(login, name) {
  const key = (login || name || 'unknown').normalize('NFC').trim();
  const lowerKey = key.toLowerCase();
  for (const [alias, canonical] of Object.entries(AUTHOR_ALIASES)) {
    if (alias.normalize('NFC').toLowerCase() === lowerKey) return canonical;
  }
  return key;
}

function isBotAuthor(login, name) {
  const value = (login || name || '').toLowerCase();
  return value.endsWith('[bot]') || value.includes('copilot') || value === 'dependabot';
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function collectRepoData(repoConfig) {
  const { id, label, shortLabel, owner, repo, branches } = repoConfig;
  const commitMap = new Map();
  const prCommitsByNumber = new Map();
  const events = [];

  console.log(`[${label}] Fetching commits from core branches: ${branches.join(', ')}...`);
  for (const branch of branches) {
    const commits = await fetchPaginated(
      `https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}`
    );
    for (const c of commits) {
      if (!c?.sha || commitMap.has(c.sha)) continue;
      commitMap.set(c.sha, c);
    }
  }

  // Also collect recent commits from ALL feature/fix branches (even before PR/merge)
  if (TOKEN) {
    const allBranches = await fetchPaginated(
      `https://api.github.com/repos/${owner}/${repo}/branches`,
      3
    );
    const coreSet = new Set(branches);
    const otherBranches = allBranches
      .map((b) => b?.name)
      .filter((name) => name && !coreSet.has(name));

    if (otherBranches.length > 0) {
      console.log(
        `[${label}] Fetching recent commits from ${otherBranches.length} other branch(es)...`
      );
      await mapWithConcurrency(otherBranches, 6, async (branchName) => {
        try {
          const commits = await githubFetch(
            `https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branchName)}&per_page=30`
          );
          if (!Array.isArray(commits)) return;
          for (const c of commits) {
            if (!c?.sha || commitMap.has(c.sha)) continue;
            commitMap.set(c.sha, c);
          }
        } catch (err) {
          console.warn(`[${label}] Skipped branch ${branchName}: ${err.message}`);
        }
      });
    }
  }

  console.log(`[${label}] Fetching pull requests...`);
  const prs = await fetchPaginated(
    `https://api.github.com/repos/${owner}/${repo}/pulls?state=all&sort=created&direction=desc`
  );

  // Fetch reviews for open PRs (approval check) and recently updated PRs (for Review Fairy award)
  const openPrs = prs.filter((pr) => pr.state === 'open');
  const fourteenDaysAgoMs = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const recentPrsForReviews = TOKEN
    ? prs.filter(
        (pr) =>
          pr.state === 'open' || new Date(pr.updated_at || pr.created_at).getTime() >= fourteenDaysAgoMs
      ).slice(0, 25)
    : openPrs;

  const prApproversByNumber = new Map();
  const prCommentersByNumber = new Map();
  const recentApprovalCounts = new Map();
  // Map of KST date -> Map(reviewer -> unique PR approval count on that date)
  const approvalsByDate = new Map();

  if (recentPrsForReviews.length > 0) {
    console.log(`[${label}] Fetching reviews for ${recentPrsForReviews.length} PR(s)...`);
    await mapWithConcurrency(recentPrsForReviews, 6, async (pr) => {
      try {
        const reviews = await fetchPaginated(
          `https://api.github.com/repos/${owner}/${repo}/pulls/${pr.number}/reviews`,
          3
        );
        const prAuthor = normalizeAuthor(pr.user?.login || 'unknown', pr.user?.login);
        const latestStateByReviewer = new Map();
        const commenterSet = new Set();
        const approvedInWindow = new Set();
        const approvedDatesByReviewer = new Map();

        for (const r of reviews) {
          const rLogin = r.user?.login || '';
          if (!rLogin || isBotAuthor(rLogin, rLogin)) continue;
          const reviewer = normalizeAuthor(rLogin, rLogin);
          if (reviewer === prAuthor) continue;
          if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED' || r.state === 'DISMISSED') {
            latestStateByReviewer.set(reviewer, r.state);
          }
          if (r.state === 'COMMENTED' || r.state === 'CHANGES_REQUESTED') {
            commenterSet.add(reviewer);
          }
          if (
            r.state === 'APPROVED' &&
            r.submitted_at &&
            new Date(r.submitted_at).getTime() >= fourteenDaysAgoMs
          ) {
            approvedInWindow.add(reviewer);
            const kstDate = toKstDate(r.submitted_at);
            if (!approvedDatesByReviewer.has(reviewer)) {
              approvedDatesByReviewer.set(reviewer, new Set());
            }
            approvedDatesByReviewer.get(reviewer).add(kstDate);
          }
        }

        if (pr.state === 'open') {
          const approvers = [...latestStateByReviewer.entries()]
            .filter(([, st]) => st === 'APPROVED')
            .map(([reviewer]) => reviewer);
          const approverSet = new Set(approvers);
          const commenters = [...commenterSet].filter((c) => !approverSet.has(c));
          prApproversByNumber.set(pr.number, approvers);
          prCommentersByNumber.set(pr.number, commenters);
        }

        for (const reviewer of approvedInWindow) {
          recentApprovalCounts.set(reviewer, (recentApprovalCounts.get(reviewer) || 0) + 1);
        }

        for (const [reviewer, dateSet] of approvedDatesByReviewer.entries()) {
          for (const kstDate of dateSet) {
            if (!approvalsByDate.has(kstDate)) approvalsByDate.set(kstDate, new Map());
            const dateMap = approvalsByDate.get(kstDate);
            dateMap.set(reviewer, (dateMap.get(reviewer) || 0) + 1);
          }
        }
      } catch (err) {
        console.warn(`[${label}] Skipped reviews for PR #${pr.number}: ${err.message}`);
      }
    });
  }

  // When authenticated (e.g. GitHub Actions), pre-fetch commits for all PRs.
  // When unauthenticated locally, only fetch open PR commits to stay under the 60 req/hr limit.
  const prsToFetchCommits = TOKEN ? prs : openPrs;
  if (prsToFetchCommits.length > 0) {
    console.log(`[${label}] Fetching commits for ${prsToFetchCommits.length} PR(s)...`);
    await mapWithConcurrency(prsToFetchCommits, 6, async (pr) => {
      try {
        const prCommits = await fetchPaginated(
          `https://api.github.com/repos/${owner}/${repo}/pulls/${pr.number}/commits`,
          3
        );
        prCommitsByNumber.set(pr.number, prCommits);
        if (pr.state === 'open') {
          for (const c of prCommits) {
            if (!c?.sha || commitMap.has(c.sha)) continue;
            commitMap.set(c.sha, c);
          }
        }
      } catch (err) {
        console.warn(`[${label}] Skipped commits for PR #${pr.number}: ${err.message}`);
      }
    });
  }

  for (const c of commitMap.values()) {
    const timestamp = c.commit?.author?.date || c.commit?.committer?.date;
    if (!timestamp) continue;

    const rawLogin = c.author?.login || c.commit?.author?.name || 'unknown';
    const authorName = c.commit?.author?.name || rawLogin;
    if (isBotAuthor(rawLogin, authorName)) continue;
    const login = normalizeAuthor(rawLogin, authorName);

    const firstLine = (c.commit?.message || '').split('\n')[0].trim();
    events.push({
      id: `commit-${id}-${c.sha.slice(0, 7)}`,
      type: 'commit',
      repo: id,
      repoLabel: label,
      repoShort: shortLabel,
      author: login,
      authorName,
      avatar: c.author?.avatar_url || null,
      date: toKstDate(timestamp),
      timeKst: toKstTime(timestamp),
      timestamp,
      title: firstLine || '(메시지 없음)',
      sha: c.sha.slice(0, 7),
      url: c.html_url,
      isMerge: Array.isArray(c.parents) && c.parents.length > 1,
    });
  }

  for (const pr of prs) {
    const timestamp = pr.created_at;
    if (!timestamp) continue;

    const rawLogin = pr.user?.login || 'unknown';
    if (isBotAuthor(rawLogin, rawLogin)) continue;
    const login = normalizeAuthor(rawLogin, rawLogin);

    const rawPrCommits = prCommitsByNumber.get(pr.number);
    const prCommits = Array.isArray(rawPrCommits)
      ? rawPrCommits
          .filter((c) => {
            const cLogin = c.author?.login || c.commit?.author?.name || '';
            return !isBotAuthor(cLogin, c.commit?.author?.name || '');
          })
          .map((c) => {
            const cTs = c.commit?.author?.date || c.commit?.committer?.date || timestamp;
            const cRawLogin = c.author?.login || c.commit?.author?.name || 'unknown';
            return {
              sha: c.sha.slice(0, 7),
              title: (c.commit?.message || '').split('\n')[0].trim() || '(메시지 없음)',
              author: normalizeAuthor(cRawLogin, c.commit?.author?.name),
              date: toKstDate(cTs),
              timeKst: toKstTime(cTs),
              url: c.html_url,
            };
          })
      : null;

    const prState = pr.merged_at ? 'merged' : pr.state;
    const approvers = pr.state === 'open' ? prApproversByNumber.get(pr.number) || [] : null;
    const commenters = pr.state === 'open' ? prCommentersByNumber.get(pr.number) || [] : null;
    events.push({
      id: `pr-${id}-${pr.number}`,
      type: 'pr',
      repo: id,
      repoLabel: label,
      repoShort: shortLabel,
      author: login,
      authorName: login,
      avatar: pr.user?.avatar_url || null,
      date: toKstDate(timestamp),
      timeKst: toKstTime(timestamp),
      timestamp,
      title: pr.title || `(PR #${pr.number})`,
      number: pr.number,
      prState,
      approvers,
      commenters,
      approvedCount: approvers ? approvers.length : null,
      mergedAt: pr.merged_at || null,
      mergedDate: pr.merged_at ? toKstDate(pr.merged_at) : null,
      url: pr.html_url,
      commits: prCommits,
      isMerge: false,
    });
  }

  console.log(
    `[${label}] Collected ${commitMap.size} commits, ${prs.length} PRs.`
  );
  return { events, recentApprovalCounts, approvalsByDate };
}

async function main() {
  const allEvents = [];
  const totalApprovalCounts = new Map();
  const totalApprovalsByDate = new Map();
  for (const repoConfig of REPOS) {
    const {
      events: repoEvents,
      recentApprovalCounts,
      approvalsByDate,
    } = await collectRepoData(repoConfig);
    allEvents.push(...repoEvents);
    for (const [reviewer, cnt] of recentApprovalCounts.entries()) {
      totalApprovalCounts.set(reviewer, (totalApprovalCounts.get(reviewer) || 0) + cnt);
    }
    for (const [kstDate, reviewerMap] of approvalsByDate.entries()) {
      if (!totalApprovalsByDate.has(kstDate)) totalApprovalsByDate.set(kstDate, new Map());
      const mergedMap = totalApprovalsByDate.get(kstDate);
      for (const [reviewer, cnt] of reviewerMap.entries()) {
        mergedMap.set(reviewer, (mergedMap.get(reviewer) || 0) + cnt);
      }
    }
  }

  allEvents.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  const memberMap = new Map();
  for (const ev of allEvents) {
    if (!memberMap.has(ev.author)) {
      memberMap.set(ev.author, {
        login: ev.author,
        avatar: ev.avatar,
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

  const members = [...memberMap.values()].sort((a, b) => b.total - a.total);
  const pendingReviewPrs = allEvents
    .filter((ev) => ev.type === 'pr' && ev.prState === 'open' && (ev.approvedCount ?? 0) < 2)
    .map((ev) => ({
      id: ev.id,
      repo: ev.repo,
      repoShort: ev.repoShort,
      number: ev.number,
      title: ev.title,
      author: ev.author,
      date: ev.date,
      timeKst: ev.timeKst,
      timestamp: ev.timestamp,
      url: ev.url,
      approvers: ev.approvers || [],
      commenters: ev.commenters || [],
      approvedCount: ev.approvedCount ?? 0,
    }));

  const recentReviewStats = [...totalApprovalCounts.entries()]
    .map(([reviewer, count]) => ({ reviewer, count }))
    .sort((a, b) => b.count - a.count);

  const reviewApprovalsByDate = {};
  for (const [kstDate, reviewerMap] of totalApprovalsByDate.entries()) {
    reviewApprovalsByDate[kstDate] = [...reviewerMap.entries()]
      .map(([reviewer, count]) => ({ reviewer, count }))
      .sort((a, b) => b.count - a.count);
  }

  const output = {
    generatedAt: new Date().toISOString(),
    repos: REPOS.map(({ id, label, shortLabel, owner, repo }) => ({
      id,
      label,
      shortLabel,
      owner,
      repo,
      fullName: `${owner}/${repo}`,
      url: `https://github.com/${owner}/${repo}`,
    })),
    members,
    pendingReviewPrs,
    recentReviewStats,
    reviewApprovalsByDate,
    events: allEvents,
  };

  const outPath = path.join(__dirname, 'data.json');
  await fs.writeFile(outPath, JSON.stringify(output, null, 2), 'utf8');
  console.log(`Saved ${allEvents.length} events across ${members.length} members to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

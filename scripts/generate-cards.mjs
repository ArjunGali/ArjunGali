// Builds the four profile cards (SVG) and README.md from live GitHub data.
// Usage:  node scripts/generate-cards.mjs           (live data, needs network; GITHUB_TOKEN recommended)
//         node scripts/generate-cards.mjs --sample  (offline, uses scripts/sample-data.json)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, 'scripts/profile.config.json'), 'utf8'));
const SAMPLE = process.argv.includes('--sample');
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const U = cfg.username;

const LANG_COLORS = {
  TypeScript: '#3178c6', JavaScript: '#f1e05a', CSS: '#7a4bd1', HTML: '#e34c26', Python: '#3572a5', 'C++': '#f34b7d',
  C: '#9aa0a6', 'C#': '#5eaa4d', Java: '#b07219', Kotlin: '#a97bff', Dockerfile: '#4a90a4', Batchfile: '#c1f12e',
  Shell: '#89e051', SQL: '#e38c00', Go: '#00add8', Rust: '#dea584', Swift: '#f05138', Dart: '#00b4ab', Vue: '#41b883',
  SCSS: '#c6538c', Jupyter: '#da5b0b', 'Jupyter Notebook': '#da5b0b', Lua: '#5a5fd1', PHP: '#8892bf', Ruby: '#cc342d'
};
const lc = n => LANG_COLORS[n] || '#8b949e';
const SANS = "'Segoe UI','Trebuchet MS',Verdana,sans-serif";
const MONO = "'JetBrains Mono','SF Mono',Menlo,Consolas,'DejaVu Sans Mono',monospace";

/* ---------------- data ---------------- */
async function gh(url, body) {
  const headers = { 'User-Agent': 'profile-cards', Accept: 'application/vnd.github+json' };
  if (TOKEN) headers.Authorization = 'Bearer ' + TOKEN;
  const res = await fetch('https://api.github.com' + url, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  if (!res.ok) throw new Error(url + ' -> ' + res.status);
  return res.json();
}

async function liveData() {
  const user = await gh('/users/' + U);
  const all = [];
  for (let page = 1; page <= 3; page++) {
    const chunk = await gh(`/users/${U}/repos?per_page=100&type=owner&sort=pushed&page=${page}`);
    all.push(...chunk);
    if (chunk.length < 100) break;
  }
  const own = all.filter(r => !r.fork && !r.archived);
  const bytes = {};
  const repos = [];
  for (const r of own) {
    let langs = {};
    try { langs = await gh(`/repos/${U}/${r.name}/languages`); } catch { /* ignore */ }
    const total = Object.values(langs).reduce((a, b) => a + b, 0) || 1;
    const pct = {};
    for (const [k, v] of Object.entries(langs)) { pct[k] = Math.round((v / total) * 100); bytes[k] = (bytes[k] || 0) + v; }
    repos.push({ name: r.name, description: r.description || '', stars: r.stargazers_count, forks: r.forks_count, pushedAt: r.pushed_at, languages: pct });
  }
  const sum = Object.values(bytes).reduce((a, b) => a + b, 0) || 1;
  const languageShare = Object.entries(bytes).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round((v / sum) * 100)]);

  let contributions;
  try {
    const q = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}}}}`;
    const r = await gh('/graphql', { query: q, variables: { login: U } });
    const cal = r.data.user.contributionsCollection.contributionCalendar;
    const days = cal.weeks.flatMap(w => w.contributionDays.map(d => ({ date: d.date, count: d.contributionCount })));
    contributions = { total: cal.totalContributions, activeDays: days.filter(d => d.count > 0).length, days };
  } catch (e) {
    console.warn('GraphQL calendar unavailable, falling back to public events:', e.message);
    const counts = {};
    for (let page = 1; page <= 3; page++) {
      let ev = []; try { ev = await gh(`/users/${U}/events/public?per_page=100&page=${page}`); } catch { break; }
      for (const e of ev) { const d = e.created_at.slice(0, 10); counts[d] = (counts[d] || 0) + (e.type === 'PushEvent' ? (e.payload.size || 1) : 1); }
      if (ev.length < 100) break;
    }
    const days = Object.entries(counts).map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));
    contributions = { total: days.reduce((a, d) => a + d.count, 0), activeDays: days.length, days };
  }
  return {
    user: { name: user.name || cfg.name, followers: user.followers, publicRepos: user.public_repos, avatar: user.avatar_url },
    repos, languageShare, contributions,
    stars: repos.reduce((a, r) => a + r.stars, 0)
  };
}

async function sampleData() {
  const d = JSON.parse(await fs.readFile(path.join(ROOT, 'scripts/sample-data.json'), 'utf8'));
  const marks = d.repos.map(r => r.pushedAt.slice(0, 10));
  d.contributions.days = [...new Set(marks)].map(date => ({ date, count: 1 }));
  d.stars = d.repos.reduce((a, r) => a + r.stars, 0);
  return d;
}

/* ---------------- svg helpers ---------------- */
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = n => Math.round(n * 10) / 10;

function ago(iso, now = Date.now()) {
  const m = Math.max(1, Math.round((now - new Date(iso).getTime()) / 60000));
  if (m < 60) return m + 'm ago';
  const h = Math.round(m / 60); if (h < 24) return h + 'h ago';
  const d = Math.round(h / 24); if (d < 30) return d + 'd ago';
  const mo = Math.round(d / 30); if (mo < 12) return mo + 'mo ago';
  return Math.round(mo / 12) + 'y ago';
}

function frame(W, H, label, body, panel = true) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">
<defs>
<radialGradient id="gb"><stop offset="0" stop-color="#3b82c4" stop-opacity=".6"/><stop offset="1" stop-color="#3b82c4" stop-opacity="0"/></radialGradient>
<radialGradient id="gg"><stop offset="0" stop-color="#22a559" stop-opacity=".42"/><stop offset="1" stop-color="#22a559" stop-opacity="0"/></radialGradient>
<radialGradient id="gp"><stop offset="0" stop-color="#8b5cf6" stop-opacity=".55"/><stop offset="1" stop-color="#8b5cf6" stop-opacity="0"/></radialGradient>
<radialGradient id="gt"><stop offset="0" stop-color="#14b8a6" stop-opacity=".5"/><stop offset="1" stop-color="#14b8a6" stop-opacity="0"/></radialGradient>
<clipPath id="oc"><rect width="${W}" height="${H}" rx="26"/></clipPath>
</defs>
<g clip-path="url(#oc)">
<rect width="${W}" height="${H}" fill="#0a0c10"/>
<ellipse cx="${f(W * .16)}" cy="${f(H * .02)}" rx="${f(W * .3)}" ry="${f(H * .55)}" fill="url(#gb)"/>
<ellipse cx="${f(W * .78)}" cy="${f(H * .02)}" rx="${f(W * .26)}" ry="${f(H * .5)}" fill="url(#gg)"/>
<ellipse cx="${f(W * .55)}" cy="${f(H * .98)}" rx="${f(W * .3)}" ry="${f(H * .42)}" fill="url(#gp)"/>
<ellipse cx="${f(W * .99)}" cy="${f(H * .7)}" rx="${f(W * .16)}" ry="${f(H * .4)}" fill="url(#gt)"/>
</g>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="26" fill="none" stroke="#2d5b8e" stroke-opacity=".85"/>
${panel ? `<rect x="28" y="26" width="${W - 56}" height="${H - 52}" rx="22" fill="#090b0f" fill-opacity=".6" stroke="#2f6dab" stroke-opacity=".7"/>` : ''}
${body}
</svg>
`;
}
const title = (t, sub, extra = '') =>
  `<text x="47" y="55" font-family="${SANS}" font-size="27" font-weight="800" fill="#eef3fb" letter-spacing="-.3">${esc(t)}</text>` +
  `<text x="48" y="81" font-family="${SANS}" font-size="14" font-weight="700" fill="#8a96a6">${esc(sub)}</text>` + extra;

/* ---------------- cards ---------------- */
function statsSVG(d) {
  const items = [
    ['STARS', d.stars, '#4f9dff', 50], ['CONTRIBUTIONS', d.contributions.total, '#22d3ee', 25],
    ['REPOS', d.user.publicRepos, '#a56bff', 24], ['FOLLOWERS', d.user.followers, '#4ade80', 50]
  ];
  let body = title('Profile Signal', 'Live GitHub stats, refreshed daily');
  items.forEach(([label, v, col, cap], i) => {
    const x = 33 + i * 204.3, w = 181, y = 92, barW = 135, fill = Math.max(.07, Math.min(1, v / cap));
    body += `<rect x="${f(x)}" y="${y}" width="${w}" height="122" rx="24" fill="#090b0f" stroke="#2f6dab" stroke-opacity=".75"/>` +
      `<text x="${f(x + 21)}" y="123" font-family="${SANS}" font-size="12.5" font-weight="800" letter-spacing="1.6" fill="#a1a9b6">${label}</text>` +
      `<text x="${f(x + 21)}" y="166" font-family="${SANS}" font-size="35" font-weight="800" fill="${col}">${v}</text>` +
      `<rect x="${f(x + 21)}" y="186" width="${barW}" height="8" rx="4" fill="#202328"/>` +
      `<rect x="${f(x + 21)}" y="186" width="0" height="8" rx="4" fill="${col}"><animate attributeName="width" from="0" to="${f(barW * fill)}" dur="1.1s" begin="${f(i * .12)}s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".2 .8 .2 1"/></rect>`;
  });
  return frame(860, 260, 'Profile signal: stars, contributions, repositories, followers', body);
}

function wrapMono(text, max, lines) {
  const words = String(text).split(/\s+/).filter(Boolean), out = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > max) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/.{0,1}$/, '').replace(/[\s,.;:]+$/, '') + '…'; }
  return out;
}

function projectsSVG(d, picks) {
  const now = Date.now();
  let body = `<text x="30" y="37" font-family="${MONO}" font-size="12.5" font-weight="800" letter-spacing="2.6" fill="#5aa2ff">PROJECTS.LIST</text>` +
    `<text x="178" y="37" font-family="${MONO}" font-size="11.5" fill="#7d8794">./projects.sh --all</text>` +
    `<text x="830" y="37" text-anchor="end" font-family="${MONO}" font-size="11.5" fill="#7d8794">${picks.length} projects</text>` +
    `<path d="M28 52H832" stroke="#2f6dab" stroke-opacity=".7"/>`;
  picks.slice(0, 4).forEach((r, i) => {
    const x = i % 2 ? 439 : 29, y = i < 2 ? 88 : 267, w = 391, h = 161;
    const entries = Object.entries(r.languages).sort((a, b) => b[1] - a[1]);
    const top = entries[0], hasDonut = !!top;
    const recent = now - new Date(r.pushedAt).getTime() < 7 * 864e5;
    const desc = wrapMono(r.shownDescription || 'No description provided.', hasDonut ? 34 : 48, 2);
    body += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="#090b0f" fill-opacity=".72" stroke="#2f6dab" stroke-opacity=".75"/>` +
      `<circle cx="${x + 17}" cy="${y + 19}" r="2.6" fill="#4f9dff"/>` +
      `<text x="${x + 28}" y="${y + 23}" font-family="${MONO}" font-size="11" fill="#8a95a3">${esc(U + '/' + r.name)}</text>` +
      `<circle cx="${x + w - 17}" cy="${y + 19}" r="4.2" fill="${recent ? '#3fb950' : '#5f6670'}"/>` +
      `<path d="M${x} ${y + 34}H${x + w}" stroke="#2f6dab" stroke-opacity=".35"/>` +
      `<text x="${x + 16}" y="${y + 58}" font-family="${MONO}" font-size="17" font-weight="800" fill="#f1f5fb">${esc(r.name)}</text>` +
      `<text x="${f(x + 16 + r.name.length * 10.2 + 8)}" y="${y + 58}" font-family="${MONO}" font-size="17" font-weight="800" fill="#4f9dff">_<animate attributeName="opacity" values="1;0;1" dur="1.2s" repeatCount="indefinite" calcMode="discrete"/></text>` +
      desc.map((l, k) => `<text x="${x + 16}" y="${y + 80 + k * 17}" font-family="${MONO}" font-size="12" fill="#8b95a3">${esc(l)}</text>`).join('');
    if (top) {
      const lw = Math.round(24 + top[0].length * 7.2);
      body += `<rect x="${x + 16}" y="${y + 111}" width="${lw}" height="21" rx="10.5" fill="#10243d" stroke="#2f6dab"/>` +
        `<text x="${f(x + 16 + lw / 2)}" y="${y + 125}" text-anchor="middle" font-family="${MONO}" font-size="10.5" font-weight="700" fill="#5aa2ff">${esc(top[0])}</text>`;
      // donut
      const cx = x + w - 46, cy = y + 84, R = 24, C = 2 * Math.PI * R;
      body += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#1d2026" stroke-width="7"/>`;
      let off = 0;
      entries.slice(0, 3).forEach(([n, p]) => { const len = C * p / 100; body += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${lc(n)}" stroke-width="7" stroke-dasharray="${f(len)} ${f(C - len)}" stroke-dashoffset="${f(-off)}" transform="rotate(-90 ${cx} ${cy})"/>`; off += len; });
      body += `<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="${MONO}" font-size="11" font-weight="800" fill="#f1f5fb">${top[1]}%</text>`;
    }
    const starCol = top ? lc(top[0]) : '#4f9dff';
    body += `<path d="M${x + 22} ${y + 136}l2.3 4.7 5.2.8-3.8 3.6.9 5.1-4.6-2.4-4.6 2.4.9-5.1-3.8-3.6 5.2-.8z" fill="${starCol}"/>` +
      `<text x="${x + 34}" y="${y + 148}" font-family="${MONO}" font-size="11.5" fill="#8a95a3">${r.stars}</text>` +
      `<text x="${x + 62}" y="${y + 148}" font-family="${MONO}" font-size="11.5" fill="#6f7a88">updated ${ago(r.pushedAt, now)}</text>`;
  });
  return frame(860, 452, 'Selected projects', body, false);
}

function stackSVG(d) {
  const rows = d.languageShare.slice(0, 5);
  let body = title('Language Stack', 'Repository-weighted technologies') +
    `<text x="796" y="58" text-anchor="end" font-family="${MONO}" font-size="13" font-weight="800" fill="#4f9dff">&gt; stack.scan <tspan fill="#4f9dff">_<animate attributeName="opacity" values="1;0;1" dur="1.2s" repeatCount="indefinite" calcMode="discrete"/></tspan></text>`;
  rows.forEach(([name, pct], i) => {
    const y = 114 + i * 30.5, op = f(Math.max(.5, Math.min(1, .55 + pct / 60)));
    body += `<g opacity="${op}"><circle cx="50" cy="${y - 5}" r="4.6" fill="${lc(name)}"/>` +
      `<text x="72" y="${y}" font-family="${SANS}" font-size="14.5" font-weight="800" fill="#e3e8ef">${esc(name)}</text>` +
      `<text x="306" y="${y}" text-anchor="end" font-family="${SANS}" font-size="13" font-weight="800" fill="${lc(name)}">${pct}%</text>` +
      `<rect x="330" y="${y - 10}" width="466" height="9" rx="4.5" fill="#222428"/>` +
      `<rect x="330" y="${y - 10}" width="0" height="9" rx="4.5" fill="${lc(name)}"><animate attributeName="width" from="0" to="${f(Math.max(10, 466 * pct / 100))}" dur="1.1s" begin="${f(i * .1)}s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".2 .8 .2 1"/></rect></g>`;
  });
  return frame(860, 280, 'Language stack', body);
}

function heatmapSVG(d) {
  const days = d.contributions.days, byDate = new Map(days.map(x => [x.date, x.count]));
  const end = days.length ? new Date(days[days.length - 1].date + 'T00:00:00Z') : new Date();
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 52 * 7 - end.getUTCDay());
  const max = Math.max(1, ...days.map(x => x.count));
  const lvl = c => (c <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((c / max) * 4))));
  const COL = ['#1b1f26', '#1f4e79', '#2a6fb3', '#3b94f0', '#6cc0ff'];
  const pitch = 14.4, gx = 48, gy = 108;
  let cells = '';
  for (let w = 0; w < 53; w++) for (let r = 0; r < 7; r++) {
    const dt = new Date(start); dt.setUTCDate(start.getUTCDate() + w * 7 + r);
    if (dt > end) continue;
    const c = byDate.get(dt.toISOString().slice(0, 10)) || 0;
    cells += `<rect x="${f(gx + w * pitch)}" y="${f(gy + r * pitch)}" width="11.2" height="11.2" rx="2.6" fill="${COL[lvl(c)]}"/>`;
  }
  const gw = 53 * pitch;
  let body = title('Contribution Activity', `${d.contributions.total} contributions in the last year`) +
    `<text x="660" y="70" font-family="${SANS}" font-size="12" fill="#8a96a6">Less</text>` +
    COL.map((c, i) => `<rect x="${692 + i * 16}" y="60" width="11" height="11" rx="2.6" fill="${c}"/>`).join('') +
    `<text x="778" y="70" font-family="${SANS}" font-size="12" fill="#8a96a6">More</text>` +
    `<clipPath id="reveal"><rect x="${gx - 2}" y="${gy - 4}" width="0" height="${f(7 * pitch + 6)}"><animate attributeName="width" from="0" to="${f(gw + 6)}" dur="2.4s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".4 0 .2 1"/></rect></clipPath>` +
    `<g clip-path="url(#reveal)">${cells}</g>` +
    `<rect x="${gx - 2}" y="${gy - 6}" width="2" height="${f(7 * pitch + 10)}" rx="1" fill="#4f9dff"><animate attributeName="x" from="${gx - 2}" to="${f(gx + gw)}" dur="2.4s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".4 0 .2 1"/><animate attributeName="opacity" values="1;1;0" keyTimes="0;.9;1" dur="2.6s" fill="freeze"/></rect>`;
  return frame(860, 250, 'Contribution activity', body);
}

/* ---------------- README ---------------- */
function fill(tpl, vars) { return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in vars ? vars[k] : '')); }

async function main() {
  const d = SAMPLE ? await sampleData() : await liveData();
  const byName = Object.fromEntries(d.repos.map(r => [r.name.toLowerCase(), r]));
  const picks = cfg.featured.map(n => byName[n.toLowerCase()]).filter(Boolean).map(r => ({ ...r, shownDescription: cfg.descriptions[r.name] || r.description }));
  if (!picks.length) d.repos.slice(0, 4).forEach(r => picks.push({ ...r, shownDescription: r.description }));
  const feat = picks[0];
  const topLangs = d.languageShare.filter(l => l[1] > 0).slice(0, 3).map(l => l[0]);

  const outDir = path.join(ROOT, 'assets/cards');
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, 'stats.svg'), statsSVG(d));
  await fs.writeFile(path.join(outDir, 'projects.svg'), projectsSVG(d, picks));
  await fs.writeFile(path.join(outDir, 'stack.svg'), stackSVG(d));
  await fs.writeFile(path.join(outDir, 'heatmap.svg'), heatmapSVG(d));

  const link = n => `https://github.com/${U}/${n}`;
  const small = r => `<td width="33%"><h3><a href="${link(r.name)}">${esc(r.name)}</a></h3><p>${esc(r.shownDescription || 'A selected public project.')}</p><p><sub>${Object.keys(r.languages)[0] ? esc(Object.keys(r.languages)[0]) + ' · ' : ''}⭐ ${r.stars}</sub></p></td>`;
  const langRow = d.languageShare.slice(0, 5).map(([n, p]) => `<td width="20%" align="center"><strong>${esc(n)}</strong><br><sub>${p}% of public code</sub></td>`).join('');
  const tpl = await fs.readFile(path.join(ROOT, 'scripts/README.template.md'), 'utf8');
  const raw = 'https://raw.githubusercontent.com/' + U + '/' + U + '/main/assets/cards/';
  const md = fill(tpl, {
    user: U, name: esc(cfg.name), role: esc(cfg.role), tagline: esc(cfg.tagline), status: esc(cfg.status), closing: esc(cfg.closing),
    avatar: d.user.avatar, roleFit: esc([cfg.roleFit, ...topLangs].filter(Boolean).join(' · ')),
    repos: d.user.publicRepos, stars: d.stars, contributions: d.contributions.total, activeDays: d.contributions.activeDays, followers: d.user.followers,
    statsImg: raw + 'stats.svg', projectsImg: raw + 'projects.svg', stackImg: raw + 'stack.svg', heatmapImg: raw + 'heatmap.svg',
    featName: esc(feat.name), featUrl: link(feat.name), featDesc: esc(feat.shownDescription || 'A selected public project.'),
    featMeta: `${Object.keys(feat.languages)[0] ? esc(Object.keys(feat.languages)[0]) + ' · ' : ''}⭐ ${feat.stars} · 🍴 ${feat.forks}`,
    others: picks.slice(1, 4).map(small).join(''), langRow
  });
  await fs.writeFile(path.join(ROOT, 'README.md'), md);
  console.log(SAMPLE ? 'Built from sample data.' : 'Built from live data.', d.repos.length, 'repos,', d.contributions.total, 'contributions');
}
main().catch(e => { console.error(e); process.exit(1); });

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

const drift = (dx, dy, dur, begin = 0) =>
  `<animateTransform attributeName="transform" type="translate" values="0 0;${dx} ${dy};0 0" keyTimes="0;.5;1" keySplines=".45 0 .55 1;.45 0 .55 1" calcMode="spline" dur="${dur}s" begin="-${begin}s" repeatCount="indefinite"/>`;
const STARS = [[.93, .16, 2.6], [.05, .82, 3.4], [.52, .07, 2.9], [.975, .64, 3.9], [.3, .93, 3.1], [.7, .95, 2.4]];

function frame(W, H, label, body, panel = true) {
  const stars = STARS.map(([x, y, d], i) => `<circle cx="${f(W * x)}" cy="${f(H * y)}" r="1.6" fill="#7cc4ff"><animate attributeName="opacity" values=".15;.9;.15" dur="${d}s" begin="-${i * .7}s" repeatCount="indefinite"/><animateTransform attributeName="transform" type="translate" values="0 0;${i % 2 ? -6 : 6} ${i % 3 ? 5 : -5};0 0" dur="${d * 3}s" repeatCount="indefinite"/></circle>`).join('');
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
<ellipse cx="${f(W * .16)}" cy="${f(H * .02)}" rx="${f(W * .3)}" ry="${f(H * .55)}" fill="url(#gb)">${drift(70, 14, 11)}</ellipse>
<ellipse cx="${f(W * .78)}" cy="${f(H * .02)}" rx="${f(W * .26)}" ry="${f(H * .5)}" fill="url(#gg)">${drift(-60, 18, 13, 4)}</ellipse>
<ellipse cx="${f(W * .55)}" cy="${f(H * .98)}" rx="${f(W * .3)}" ry="${f(H * .42)}" fill="url(#gp)">${drift(-80, -10, 12, 2)}</ellipse>
<ellipse cx="${f(W * .99)}" cy="${f(H * .7)}" rx="${f(W * .16)}" ry="${f(H * .4)}" fill="url(#gt)">${drift(-26, -34, 9, 6)}</ellipse>
${stars}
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
      `<rect x="${f(x + 21)}" y="186" width="0" height="8" rx="4" fill="${col}"><animate attributeName="width" from="0" to="${f(barW * fill)}" dur="1.1s" begin="${f(i * .12)}s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".2 .8 .2 1"/><animate attributeName="opacity" values="1;.55;1" dur="2.6s" begin="${f(1.4 + i * .2)}s" repeatCount="indefinite"/></rect>`;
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
      `<circle cx="${x + w - 17}" cy="${y + 19}" r="4.2" fill="${recent ? '#3fb950' : '#5f6670'}">${recent ? '<animate attributeName="opacity" values="1;.35;1" dur="1.8s" repeatCount="indefinite"/>' : ''}</circle>` +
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
      entries.slice(0, 3).forEach(([n, p]) => { const len = C * p / 100; body += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${lc(n)}" stroke-width="7" stroke-dasharray="0 ${f(C)}" stroke-dashoffset="${f(-off)}" transform="rotate(-90 ${cx} ${cy})"><animate attributeName="stroke-dasharray" from="0 ${f(C)}" to="${f(len)} ${f(C - len)}" dur="1.3s" begin="${f(i * .15)}s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".2 .8 .2 1"/></circle>`; off += len; });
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

/* ---------------- header / game / footer ---------------- */
const kt = (t, T) => f4(Math.min(1, Math.max(0, t / T)));
const f4 = n => Math.round(n * 1e4) / 1e4;
// pts: [[seconds, value], ...] -> <animate> looping over T seconds
function track(attr, pts, T, extra = '') {
  const p = [...pts];
  if (p[0][0] > 0) p.unshift([0, p[0][1]]);
  if (p[p.length - 1][0] < T) p.push([T, p[p.length - 1][1]]);
  let prev = 0;
  const times = p.map(([t]) => { prev = Math.max(prev, t); return kt(prev, T); });
  return `<animate attributeName="${attr}" dur="${f4(T)}s" repeatCount="indefinite" keyTimes="${times.join(';')}" values="${p.map(x => x[1]).join(';')}"${extra}/>`;
}

function headerSVG(d, avatarB64) {
  const langs = d.languageShare.slice(0, 4).map(l => l[0]);
  const handle = '@' + U.toLowerCase();
  const tag = langs[0] ? `Building with ${langs[0]} on GitHub.` : cfg.tagline;
  let x = 192;
  const pills = langs.map(n => { const w = Math.round(34 + n.length * 7.6); const out = `<rect x="${x}" y="176" width="${w}" height="28" rx="14" fill="#0e1520" stroke="#2f6dab" stroke-opacity=".8"/><text x="${f(x + w / 2)}" y="194.5" text-anchor="middle" font-family="${SANS}" font-size="12.5" font-weight="800" fill="#eef3fb">${esc(n)}</text>`; x += w + 12; return out; }).join('');
  const av = avatarB64
    ? `<clipPath id="av"><circle cx="106" cy="113" r="52"/></clipPath><image href="${avatarB64}" x="54" y="61" width="104" height="104" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="106" cy="113" r="52" fill="#10243d"/><text x="106" y="132" text-anchor="middle" font-family="${SANS}" font-size="56" font-weight="800" fill="#4f9dff">${esc((cfg.name || U)[0].toUpperCase())}</text>`;
  const body = av +
    `<circle cx="106" cy="113" r="57" fill="none" stroke="#4f9dff" stroke-opacity=".9" stroke-width="2"/>` +
    `<circle cx="106" cy="113" r="64" fill="none" stroke="#4f9dff" stroke-opacity=".55" stroke-width="1.4" stroke-dasharray="4 10" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 106 113" to="360 106 113" dur="24s" repeatCount="indefinite"/></circle>` +
    `<text x="192" y="86" font-family="${MONO}" font-size="13" font-weight="800" letter-spacing="2.4" fill="#5aa2ff">${esc(handle)}</text>` +
    `<path d="M338 84Q500 50 690 80" fill="none" stroke="#3b82c4" stroke-opacity=".35" stroke-width="1.2"/>` +
    `<path d="M338 84Q500 50 690 80" pathLength="1" fill="none" stroke="#9fd0ff" stroke-width="1.8" stroke-linecap="round" stroke-dasharray=".07 .93"><animate attributeName="stroke-dashoffset" from="0" to="-1" dur="3.6s" repeatCount="indefinite"/></path>` +
    `<text x="191" y="138" font-family="${SANS}" font-size="50" font-weight="800" fill="#f4f7fb" letter-spacing="-.8">${esc(d.user.name || cfg.name)}</text>` +
    `<rect x="${f(196 + (d.user.name || cfg.name).length * 27.5)}" y="107" width="5" height="34" rx="2" fill="#4f9dff"><animate attributeName="opacity" values="1;0;1" dur="1.2s" repeatCount="indefinite" calcMode="discrete"/></rect>` +
    `<text x="192" y="163" font-family="${SANS}" font-size="16" fill="#a9b3c1">${esc(tag)}</text>` + pills;
  return frame(860, 232, `${cfg.name} on GitHub`, body);
}

function gameSVG(d) {
  const COLS = 34, ROWS = 7, pitch = 20.4, cell = 17, W = 860, gx = Math.round((W - COLS * pitch + (pitch - cell)) / 2), gy = 30;
  const all = d.contributions.days;
  const last = all.length ? new Date(all[all.length - 1].date + 'T00:00:00Z') : new Date();
  const start = new Date(last); start.setUTCDate(start.getUTCDate() - last.getUTCDay() - (COLS - 1) * 7);
  const lastIdx = (COLS - 1) * 7 + last.getUTCDay();
  const maxc = Math.max(1, ...all.map(x => x.count));
  const bright = c => c >= Math.max(2, Math.ceil(maxc * .5));
  const tg = [];
  for (const dy of all) {
    if (dy.count <= 0) continue;
    const idx = Math.round((Date.parse(dy.date + 'T00:00:00Z') - start.getTime()) / 864e5);
    if (idx < 0 || idx > lastIdx) continue;
    tg.push({ col: Math.floor(idx / 7), row: idx % 7, count: dy.count });
  }
  const cx = c => gx + c * pitch + cell / 2, cy = r => gy + r * pitch + cell / 2;
  let grid = '';
  const lit = new Set(tg.map(t => t.col * 7 + t.row));
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
    if (c * 7 + r > lastIdx || lit.has(c * 7 + r)) continue;
    grid += `<rect x="${f(gx + c * pitch)}" y="${f(gy + r * pitch)}" width="${cell}" height="${cell}" rx="4" fill="#15181f"/>`;
  }
  // columns the ship will shoot (at most 14, evenly spread)
  const byCol = new Map();
  tg.forEach(t => { if (!byCol.has(t.col)) byCol.set(t.col, []); byCol.get(t.col).push(t); });
  let colsAll = [...byCol.keys()].sort((a, b) => a - b);
  if (colsAll.length > 14) colsAll = Array.from({ length: 14 }, (_, i) => colsAll[Math.round(i * (colsAll.length - 1) / 13)]);
  const shot = new Set(colsAll);
  const n = colsAll.length, step = .95;
  const T = Math.max(4, n * step + 1.7), tRespawn = n * step + .7;
  const shipY = gy + ROWS * pitch + 52, noseY = shipY - 26;
  const ring = (x, y, op = .55) => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(cell * .8)}" fill="none" stroke="#3fb950" stroke-opacity="${op}" stroke-width="1.6"/>`;
  const cellShape = (t, extra = '') => {
    const b = bright(t.count), x = cx(t.col), y = cy(t.row);
    return `<g>${ring(x, y, b ? .9 : .5)}<rect x="${f(x - cell / 2)}" y="${f(y - cell / 2)}" width="${cell}" height="${cell}" rx="4" fill="${b ? '#4ade80' : '#1b6b38'}"/>${b ? '' : `<circle cx="${f(x)}" cy="${f(y)}" r="2" fill="#4ade80"/>`}${extra}</g>`;
  };
  let layer = '', fx = '', bullets = '';
  for (const t of tg) if (!shot.has(t.col)) layer += cellShape(t);
  const xs = colsAll.map(cx);
  colsAll.forEach((col, i) => {
    const grp = byCol.get(col).sort((a, b) => b.row - a.row); // bottom first
    const tFire = i * step + .45, dist = shipY - 26 - cy(grp[0].row), tHit = tFire + dist / 640;
    const e = .01;
    bullets += `<circle cx="${f(xs[i])}" r="3.2" fill="#a7f3c0" opacity="0"><animate attributeName="opacity" dur="${f4(T)}s" repeatCount="indefinite" keyTimes="${[0, tFire, tFire + e, tHit, tHit + e, T].map(v => kt(v, T)).join(';')}" values="0;0;1;1;0;0"/>${track('cy', [[0, noseY], [tFire, noseY], [tHit, cy(grp[0].row)]], T)}</circle>`;
    grp.forEach((t, k) => {
      const tp = tHit + k * .07;
      layer += cellShape(t, track('opacity', [[0, 1], [tp, 1], [tp + e, 0], [tRespawn, 0], [tRespawn + .35, 1]], T));
      const X = cx(t.col), Y = cy(t.row);
      fx += `<circle cx="${f(X)}" cy="${f(Y)}" fill="none" stroke="#86efac" stroke-width="2" opacity="0">${track('r', [[0, 4], [tp, 4], [tp + .45, 20]], T)}${track('opacity', [[0, 0], [tp, 0], [tp + e, .95], [tp + .45, 0]], T)}</circle>`;
    });
  });
  // ship
  const pts = [];
  if (n) {
    colsAll.forEach((_, i) => { pts.push([i * step + .35, xs[i]], [(i + 1) * step - .02, xs[i]]); });
    pts.push([n * step + .2, xs[n - 1]], [n * step + 1, xs[0]]);
  }
  const shipX = n ? xs[0] : W / 2;
  const shipTrack = n
    ? (() => { const q = [[0, xs[0]], ...pts, [T, xs[0]]]; let prev = 0; const times = q.map(([t]) => { prev = Math.max(prev, t); return kt(prev, T); }); return `<animateTransform attributeName="transform" type="translate" dur="${f4(T)}s" repeatCount="indefinite" keyTimes="${times.join(';')}" values="${q.map(([, x]) => `${f(x)} 0`).join(';')}"/>`; })()
    : '';
  const ship = `<g${n ? '' : ` transform="translate(${f(shipX)} 0)"`}>${shipTrack}<g transform="translate(0 ${shipY})">` +
    `<path d="M0 -26L8 -6L20 12L10 11L5 18H-5L-10 11L-20 12L-8 -6Z" fill="#4f9dff" stroke="#9fd0ff" stroke-width="1.4" stroke-linejoin="round"/>` +
    `<circle cx="0" cy="-5" r="4" fill="#dff1ff"/>` +
    `<path d="M-4 18H4L0 31Z" fill="#fb923c"><animate attributeName="opacity" values=".55;1;.55" dur=".22s" repeatCount="indefinite"/></path>` +
    `</g></g>`;
  const hud = `<text x="${gx}" y="${f(shipY + 30)}" font-family="${MONO}" font-size="12" font-weight="800" letter-spacing="2" fill="#4ade80">SCORE ${String(d.contributions.total).padStart(3, '0')}</text>` +
    `<text x="${f(gx + COLS * pitch - 3)}" y="${f(shipY + 30)}" text-anchor="end" font-family="${MONO}" font-size="12" fill="#7d8794">${d.contributions.activeDays} active days · ${tg.length ? 'wave ' + n : 'ready'}<tspan fill="#4ade80">_<animate attributeName="opacity" values="1;0;1" dur="1.2s" repeatCount="indefinite" calcMode="discrete"/></tspan></text>`;
  const body = grid + layer + fx + bullets + ship + hud;
  return frame(W, shipY + 48, 'Contribution game: a ship shoots your contribution days', body, false);
}

function footerSVG() {
  const W = 860, H = 120, pw = 230, px = (W - pw) / 2;
  const body = `<rect x="28" y="26" width="${W - 56}" height="${H - 52}" rx="22" fill="#090b0f" fill-opacity=".6" stroke="#2f6dab" stroke-opacity=".7"/>` +
    `<clipPath id="pc"><rect x="${px}" y="35" width="${pw}" height="50" rx="25"/></clipPath>` +
    `<rect x="${px}" y="35" width="${pw}" height="50" rx="25" fill="#0d121a" stroke="#6aa9e8" stroke-opacity=".8"/>` +
    `<g clip-path="url(#pc)"><rect x="${px - 80}" y="30" width="46" height="60" fill="#9fd0ff" fill-opacity=".16" transform="skewX(-20)"><animate attributeName="x" values="${px - 80};${px + pw + 40};${px + pw + 40}" keyTimes="0;.45;1" dur="3.6s" repeatCount="indefinite"/></rect></g>` +
    `<circle cx="${px + 33}" cy="60" r="17" fill="#1c2430" stroke="#6aa9e8" stroke-opacity=".7"/>` +
    `<path transform="translate(${px + 21} 48) scale(1.5)" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" fill="#eef3fb"/>` +
    `<text x="${px + 60}" y="55" font-family="${SANS}" font-size="11.5" font-weight="700" fill="#8a96a6">GitHub</text>` +
    `<text x="${px + 60}" y="73" font-family="${SANS}" font-size="16" font-weight="800" fill="#f4f7fb">@${esc(U.toLowerCase())}</text>`;
  return frame(W, H, `${U} on GitHub`, body, false);
}

async function avatarData(url) {
  try {
    const r = await fetch(url + (url.includes('?') ? '&' : '?') + 's=220', { headers: { 'User-Agent': 'profile-cards' } });
    if (!r.ok) return null;
    const type = r.headers.get('content-type') || 'image/png';
    return `data:${type};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
  } catch { return null; }
}

/* ---------------- README ---------------- */
function fill(tpl, vars) { return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in vars ? vars[k] : '')); }

async function main() {
  const d = SAMPLE ? await sampleData() : await liveData();
  const byName = Object.fromEntries(d.repos.map(r => [r.name.toLowerCase(), r]));
  const picks = cfg.featured.map(n => byName[n.toLowerCase()]).filter(Boolean).map(r => ({ ...r, shownDescription: cfg.descriptions[r.name] || r.description }));
  if (!picks.length) d.repos.slice(0, 4).forEach(r => picks.push({ ...r, shownDescription: r.description }));

  const outDir = path.join(ROOT, 'assets/cards');
  await fs.mkdir(outDir, { recursive: true });
  for (const old of ['stack.svg', 'heatmap.svg']) await fs.rm(path.join(outDir, old), { force: true });
  const av = await avatarData(d.user.avatar);
  await fs.writeFile(path.join(outDir, 'header.svg'), headerSVG(d, av));
  await fs.writeFile(path.join(outDir, 'projects.svg'), projectsSVG(d, picks));
  await fs.writeFile(path.join(outDir, 'game.svg'), gameSVG(d));
  await fs.writeFile(path.join(outDir, 'stats.svg'), statsSVG(d));
  await fs.writeFile(path.join(outDir, 'footer.svg'), footerSVG());

  const raw = 'https://raw.githubusercontent.com/' + U + '/' + U + '/main/assets/cards/';
  const tpl = await fs.readFile(path.join(ROOT, 'scripts/README.template.md'), 'utf8');
  const md = fill(tpl, { user: U, base: raw });
  await fs.writeFile(path.join(ROOT, 'README.md'), md);
  console.log(SAMPLE ? 'Built from sample data.' : 'Built from live data.', d.repos.length, 'repos,', d.contributions.total, 'contributions');
}
main().catch(e => { console.error(e); process.exit(1); });

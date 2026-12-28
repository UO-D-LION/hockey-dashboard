// Vercel serverless function: GET /api/slate?league=nhl|liiga&date=YYYY-MM-DD[&debug=1]
// Env: PROPLINE_API_KEY (required), PROPLINE_BOOK (optional preferred book), PROPLINE_LIIGA_KEY (optional)

const BASE = 'https://api.prop-line.com/v1';
const KEY = (process.env.PROPLINE_API_KEY || '').trim().split(/\s+/)[0];
const PREFERRED = (process.env.PROPLINE_BOOK || 'bet365').toLowerCase();
const SPORTS = { nhl: 'hockey_nhl', liiga: process.env.PROPLINE_LIIGA_KEY || 'hockey_liiga' };
const TZ = { nhl: 'America/New_York', liiga: 'Europe/Helsinki' };
const PLAYER_MARKETS = ['player_goals', 'player_points', 'player_shots_on_goal', 'player_power_play_points'];
const TEAM_MARKETS = ['h2h', 'totals'];

const arr = v => Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [];
const CAT = k => /power/.test(k) ? 'Power Play' : /shot/.test(k) ? 'Shots' : /goal/.test(k) ? 'Goals' : /point/.test(k) ? 'Points' : 'Props';
const dec = o => {
  const d = Number(o.decimal ?? o.price ?? o.odds);
  if (d > 1 && d < 1000) return d;
  const a = Number(o.american);
  return a ? (a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a)) : null;
};
const dayOf = (iso, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const hhmm = (iso, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

async function pl(path, errors) {
  try {
    const sep = path.includes('?') ? '&' : '?';
    const res = await fetch(`${BASE}${path}${sep}apiKey=${encodeURIComponent(KEY)}`, {
      headers: { 'X-API-Key': KEY, Accept: 'application/json' }
    });
    if (!res.ok) { errors.push(`${path} -> ${res.status} ${(await res.text()).slice(0, 160)}`); return null; }
    return await res.json();
  } catch (e) { errors.push(`${path} -> ${e.message}`); return null; }
}

function collect(raw) {
  // returns [{book, market, name, player, point, decimal}]
  const out = [];
  for (const b of arr(raw && (raw.books || raw.bookmakers || raw.data))) {
    const book = String(b.key || b.slug || b.name || b.title || '').toLowerCase();
    for (const m of arr(b.markets || b.odds)) {
      const market = String(m.key || m.market_key || m.name || '').toLowerCase();
      for (const o of arr(m.outcomes || m.prices)) {
        const decimal = dec(o);
        if (!decimal) continue;
        out.push({ book, market, name: String(o.name || o.description || ''), player: o.player || o.player_name || o.description || '',
          point: o.point ?? o.line ?? o.handicap ?? null, decimal });
      }
    }
  }
  return out;
}

// prefer the chosen book, else best price across all books
function best(rows, keyFn) {
  const map = new Map();
  for (const r of rows) {
    const k = keyFn(r), cur = map.get(k);
    const pref = r.book.includes(PREFERRED);
    if (!cur || (pref && !cur.pref) || (pref === cur.pref && r.decimal > cur.r.decimal)) map.set(k, { r, pref });
  }
  return [...map.values()].map(x => x.r);
}

export default async function handler(req, res) {
  if (!KEY) return res.status(500).json({ error: 'Missing PROPLINE_API_KEY' });
  const league = SPORTS[req.query.league] ? req.query.league : 'nhl';
  const tz = TZ[league];
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : dayOf(new Date().toISOString(), tz);
  const debug = req.query.debug === '1';
  const errors = [], seenBooks = new Set(), seenMarkets = new Set();
  try {
    const evRaw = await pl(`/sports/${SPORTS[league]}/events`, errors);
    let events = arr(evRaw && (evRaw.events || evRaw.data || evRaw));
    const total = events.length;
    events = events.filter(e => {
      const t = e.commence_time || e.start_time;
      return !t || dayOf(t, tz) === date;
    }).slice(0, 16);

    const games = [], props = [];
    let sample = null;
    for (const e of events) {
      const id = e.id || e.event_id;
      const home = e.home_team || e.home || '', away = e.away_team || e.away || '';
      const t = e.commence_time || e.start_time || '';
      const teamRaw = await pl(`/sports/${SPORTS[league]}/events/${id}/odds?markets=${TEAM_MARKETS.join(',')}`, errors);
      const playerRaw = league === 'nhl' ? await pl(`/sports/${SPORTS[league]}/events/${id}/odds?markets=${PLAYER_MARKETS.join(',')}`, errors) : null;
      if (!sample) sample = { team: teamRaw, player: playerRaw };
      const rows = [...collect(teamRaw), ...collect(playerRaw)];
      rows.forEach(r => { seenBooks.add(r.book); seenMarkets.add(r.market); });

      const g = { id: String(id), home, away, time: t ? hhmm(t, tz) + ' ' + (league === 'nhl' ? 'ET' : 'EET') : '', goalies: {}, note: '', markets: true,
        hOdds: null, aOdds: null, total: 5.5, oOdds: null, uOdds: null };
      const ml = best(rows.filter(r => /h2h|moneyline/.test(r.market)), r => r.name);
      g.hOdds = (ml.find(r => r.name === home) || {}).decimal || null;
      g.aOdds = (ml.find(r => r.name === away) || {}).decimal || null;
      const tot = best(rows.filter(r => /total/.test(r.market) && !r.market.startsWith('player_')), r => r.name.toLowerCase() + r.point);
      const over = tot.find(r => /over/i.test(r.name)); const under = tot.find(r => /under/i.test(r.name));
      if (over) { g.total = Number(over.point) || g.total; g.oOdds = over.decimal; }
      if (under) g.uOdds = under.decimal;
      games.push(g);

      const pr = best(rows.filter(r => r.market.startsWith('player_')), r => r.market + r.player + r.name + r.point);
      for (const r of pr) {
        props.push({ player: r.player, label: `${r.name} ${r.point ?? ''} ${r.market.replace('player_', '').replace(/_/g, ' ')}`.trim(),
          cat: CAT(r.market), line: Number(r.point) || null, decimal: r.decimal, book: r.book, team: '', opp: `${away} @ ${home}`, l10: null });
      }
    }
    res.setHeader('Cache-Control', 's-maxage=45, stale-while-revalidate=90');
    const body = { league, date, updatedAt: new Date().toISOString(), games, props };
    if (debug) Object.assign(body, { debug: { eventsTotal: total, eventsOnDate: events.length, books: [...seenBooks], markets: [...seenMarkets], errors,
      sample: JSON.stringify(sample).slice(0, 2500) } });
    return res.status(200).json(body);
  } catch (err) {
    return res.status(502).json({ error: err.message, errors });
  }
}

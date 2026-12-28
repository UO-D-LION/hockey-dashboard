// Vercel serverless function: GET /api/slate?league=nhl|liiga&date=YYYY-MM-DD
// Required env var: PROPLINE_API_KEY  (never put the key in index.html)

const BASE = 'https://api.prop-line.com/v1';
const KEY = process.env.PROPLINE_API_KEY;

// Sport keys: hockey_nhl is documented. The Liiga key is a guess; check GET /v1/sports and edit.
const SPORTS = {
  nhl: 'hockey_nhl',
  liiga: process.env.PROPLINE_LIIGA_KEY || 'hockey_liiga'
};
const BOOK = (process.env.PROPLINE_BOOK || 'bet365').toLowerCase();
const MARKETS = {
  nhl: ['player_goals', 'player_points', 'player_shots_on_goal', 'player_power_play_points'],
  liiga: []
};
const CAT = k => /power/.test(k) ? 'Power Play' : /shot/.test(k) ? 'Shots' : /goal/.test(k) ? 'Goals' : /point/.test(k) ? 'Points' : 'Props';

async function pl(path) {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${BASE}${path}${sep}apiKey=${encodeURIComponent(KEY)}`, {
    headers: { 'X-API-Key': KEY, Accept: 'application/json' }
  });
  if (!res.ok) throw new Error(`PropLine ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
const arr = v => Array.isArray(v) ? v : v ? Object.values(v) : [];
const dec = o => Number(o.decimal ?? o.price ?? o.odds) || (Number(o.american) ? (o.american > 0 ? 1 + o.american / 100 : 1 + 100 / Math.abs(o.american)) : null);

export default async function handler(req, res) {
  if (!KEY) return res.status(500).json({ error: 'Missing PROPLINE_API_KEY' });
  const league = SPORTS[req.query.league] ? req.query.league : 'nhl';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : new Date().toISOString().slice(0, 10);
  try {
    const evRaw = await pl(`/sports/${SPORTS[league]}/events`);
    const events = arr(evRaw.events || evRaw.data || evRaw).filter(e => {
      const t = String(e.commence_time || e.start_time || '');
      return !t || t.slice(0, 10) === date || new Date(t) - new Date(date + 'T12:00:00Z') < 36e5 * 18 && new Date(t) - new Date(date + 'T12:00:00Z') > -36e5 * 18;
    }).slice(0, 16);

    const games = [], props = [];
    for (const e of events) {
      const id = e.id || e.event_id;
      const home = e.home_team || e.home, away = e.away_team || e.away;
      const q = MARKETS[league].length ? `?markets=${MARKETS[league].join(',')}` : '';
      const odds = await pl(`/sports/${SPORTS[league]}/events/${id}/odds${q}`);
      const g = { id: String(id), home, away, time: e.commence_time || '', goalies: {}, note: '', markets: true,
        hOdds: null, aOdds: null, total: 5.5, oOdds: null, uOdds: null };
      for (const b of arr(odds.books || odds.bookmakers || odds.data)) {
        const bk = String(b.key || b.slug || b.name || '').toLowerCase();
        if (!bk.includes(BOOK)) continue;
        for (const m of arr(b.markets || b.odds)) {
          const key = String(m.key || m.market_key || m.name || '');
          for (const o of arr(m.outcomes || m.prices)) {
            const d = dec(o); if (!d) continue;
            const name = o.name || o.description || '';
            if (/^h2h|moneyline/.test(key)) {
              if (name === home) g.hOdds = d; else if (name === away) g.aOdds = d;
            } else if (/^totals/.test(key)) {
              g.total = Number(o.point ?? o.line ?? g.total);
              if (/over/i.test(name)) g.oOdds = d; else if (/under/i.test(name)) g.uOdds = d;
            } else if (key.startsWith('player_')) {
              props.push({ player: o.player || o.player_name || o.description, label: `${name} ${o.point ?? o.line ?? ''} ${key.replace('player_', '').replace(/_/g, ' ')}`.trim(),
                cat: CAT(key), line: Number(o.point ?? o.line ?? 0) || null, decimal: d, book: bk, team: '', opp: `${away} @ ${home}`, l10: null });
            }
          }
        }
      }
      games.push(g);
    }
    res.setHeader('Cache-Control', 's-maxage=45, stale-while-revalidate=90');
    return res.status(200).json({ league, date, updatedAt: new Date().toISOString(), games, props });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
}

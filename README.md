# Hockey Props Dashboard (NHL + Liiga)

```
hockey-dashboard/
├── index.html      Dashboard (league dropdown, date picker, slip)
├── api/slate.js    Serverless proxy for PropLine (/api/slate)
├── package.json
├── vercel.json
├── .env.example
└── .gitignore
```

## Deploy
1. Rotate your PropLine key (the one pasted in chat is exposed).
2. Push this folder to GitHub, import it in Vercel (framework: Other).
3. Add env var `PROPLINE_API_KEY` (Production, Preview, Development), redeploy.
4. Open the site: the status badge shows `Live · N` when the proxy answers.

## Next-day behaviour
- On open, each league jumps to today's date in its own timezone (NHL: US Eastern, Liiga: Helsinki), or the next date that has data.
- With the proxy deployed, odds load for any date you pick and refresh every 60 seconds.
- Without it, the embedded packs in `index.html` (`DATA.packs`) are used. Add a new date by copying a pack.

## Notes
- The Liiga sport key is unverified; call `/v1/sports` and set `PROPLINE_LIIGA_KEY`.
- Probability is a 50/50 blend of L10 hit rate and book-implied probability.

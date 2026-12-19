# Quokka Scout

NFT-Übersicht für den Internet Computer: Sammlungen mit Floor, Volumen und Verkäufen, Halter, Listings, Verkaufshistorie,
Floor-Verlauf, Portfolio je Wallet, Halter-Snapshot und CSV-Export. Nachfolger für den NFT-Teil von nftGeek (Abschaltung 31.12.2026).

Läuft nur lokal. Kein Deploy ohne Hanks Freigabe.

## Aufbau

| Teil | Datei | Läuft auf |
|---|---|---|
| Datenbank | `schema.sql` | D1 (lokal: `.wrangler/state`) |
| Import nftGeek-Abzug | `import.ts` | Node, schreibt per `wrangler d1 execute --local` |
| Indexer und API | `src/worker.ts`, Logik in `src/lib.ts` | Cloudflare Worker, Cron alle 10 Minuten |
| Frontend | `public/` (eine Seite, kein Build) | Worker-Assets lokal, später Asset-Canister |

Bilder kommen direkt aus den Sammlungs-Canistern (`<canister>.raw.icp0.io/?tokenid=...&type=thumbnail`). Wir speichern keine Bilder.

## Starten

```
cd ~/Developer/quokka-nft/explorer
npm install
# Archiv holen (gitignored), dann importieren, ca. 75 s
rsync -a mac2:Developer/quokka-nft-archiv/archiv/ ../archiv/
npm run import
npx wrangler dev --test-scheduled --port 8790 --var ADMIN_TOKEN:lokal
```

Dann http://localhost:8790 öffnen.

| Was | Befehl |
|---|---|
| Tests (Import, Parser, Floor, Account-ID) | `npm test` |
| Browser-Prüfung bei Handybreite, braucht laufenden Server | `npm run browser -- <ordner für screenshots>` |
| Cron einmal auslösen | `curl "localhost:8790/__scheduled?cron=*/10+*+*+*+*"` |
| Eine Sammlung sofort indexieren | `curl -X POST -H "authorization: Bearer lokal" "localhost:8790/api/admin/index?cid=<canister>"` |
| Neue Sammlung aufnehmen (EXT oder ICRC7) | `curl -X POST -H "authorization: Bearer lokal" "localhost:8790/api/admin/add?cid=<canister>&interface=ICRC7&name=Name"` |

Ohne `ADMIN_TOKEN` sind die Admin-Routen gesperrt.

## API (GET)

`/api/market?range=24h|7d|30d|all`, `/api/feed`, `/api/daily`, `/api/collections`, `/api/collection/<id>`,
`/api/collection/<id>/holders|sales|listings|snapshot|floor` (`?limit=` bis 50.000, `?offset=`),
`/api/token/<canister>/<index>`, `/api/wallet/<principal oder account-id>`, `/api/wallet/<id>/tokens`,
`/api/img/<canister>/<index>` (Bild-Rückfall, siehe unten).

## Bilder

1. Zuordnung aus dem Abzug (`media`, 420.808 Token in 223 Sammlungen): Thumbnail und Original, MP4 als Video.
2. Sonst `<canister>.raw.icp0.io/?tokenid=...&type=thumbnail`, dann ohne Thumbnail.
3. Scheitert das, `/api/img/...`: der Worker holt `http_request` per Query-Call und folgt Streaming-Callbacks in
   andere Canister (das Gateway lehnt das mit 503 ab, z. B. Poked Bots Mutant Army) oder HTML-Hüllen mit `<img src>`.
4. Tote Canister (ohne Wasm, gestoppt, ohne Cycles) zeigen den Platzhalter.

Preise in e8s, USD in 1/10.000 $ wie im nftGeek-Abzug, Zeiten in ms.

## Grenzen, Stand 19.12.2026

- Verkäufe kommen aus `transactions()` der EXT-Canister. Verkäufe, die nur ein Marktplatz-Canister kennt, fehlen ab jetzt.
- Neue Verkäufe haben keinen USD-Preis (keine Kursquelle eingebaut).
- ICRC-7: Besitzer werden gelesen, Verkäufe und Listings nicht (der Standard hat keine). Bilder für ICRC-7 noch nicht.
- ICPSWAP- und GIGA-Sammlungen (33) zeigen nur den Archivstand.
- Halter-Snapshot ist der aktuelle Stand, keine Zeitreise.
- Token-Salden ohne Preis (keine Kursquelle). Abfrage über 117 Ledger dauert lokal rund 12 s.
- SVG-Hüllen, die auf externe Bilder zeigen (BTC/ETH/ICP Flower), bleiben leer, weil Browser in <img> keine externen
  Inhalte aus SVG laden.

-- Quokka Scout. Preise in e8s (ICP), USD in 1/10000 $ wie im nftGeek-Abzug. Zeiten in ms.
CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY, name TEXT, alias TEXT, interface TEXT,
  supply INTEGER, floor INTEGER, floor_usd INTEGER, listed INTEGER, holders INTEGER,
  volume INTEGER, volume_usd INTEGER, sales INTEGER, first_sale INTEGER, last_sale INTEGER,
  indexed_at INTEGER,
  -- Canister-Zustand, wöchentlich: ok, leer (kein Wasm, Cycles aus), gestoppt, eingefroren; cycles aus availableCycles o. ä.
  status TEXT, cycles REAL, status_t INTEGER
);
-- Zweitmarkt-Verkäufe. Archiv und Indexer treffen sich über den UNIQUE-Schlüssel.
CREATE TABLE IF NOT EXISTS sales (
  cid TEXT NOT NULL, token INTEGER NOT NULL, t INTEGER NOT NULL, price INTEGER NOT NULL, price_usd INTEGER,
  buyer TEXT, seller TEXT, src TEXT,
  UNIQUE (cid, token, t, price)
);
CREATE INDEX IF NOT EXISTS sales_t ON sales (cid, t);
CREATE INDEX IF NOT EXISTS sales_buyer ON sales (buyer);
CREATE INDEX IF NOT EXISTS sales_seller ON sales (seller);
-- Erstverkäufe (Launchpad), oft mehrere Token je Kauf.
CREATE TABLE IF NOT EXISTS primary_sales (
  cid TEXT NOT NULL, t INTEGER NOT NULL, price INTEGER, price_usd INTEGER, buyer TEXT, seller TEXT, tokens TEXT
);
CREATE INDEX IF NOT EXISTS primary_sales_buyer ON primary_sales (buyer);
CREATE INDEX IF NOT EXISTS primary_cid ON primary_sales (cid);
-- Aktueller Besitzer je Token. account = Account-ID (hex) bei EXT, Principal bei ICRC-7.
CREATE TABLE IF NOT EXISTS owners (
  cid TEXT NOT NULL, token INTEGER NOT NULL, account TEXT NOT NULL, principal TEXT, seen INTEGER,
  PRIMARY KEY (cid, token)
);
CREATE INDEX IF NOT EXISTS owners_account ON owners (account);
CREATE INDEX IF NOT EXISTS owners_principal ON owners (principal);
CREATE TABLE IF NOT EXISTS listings (
  cid TEXT NOT NULL, token INTEGER NOT NULL, price INTEGER NOT NULL, price_usd INTEGER, seller TEXT, t INTEGER,
  PRIMARY KEY (cid, token)
);
CREATE INDEX IF NOT EXISTS listings_seller ON listings (seller);
-- Floor-Verlauf (Kerzen aus dem Archiv, Punkte vom Indexer mit o=h=l=c).
CREATE TABLE IF NOT EXISTS floor_history (
  cid TEXT NOT NULL, t INTEGER NOT NULL, o INTEGER, h INTEGER, l INTEGER, c INTEGER,
  PRIMARY KEY (cid, t)
);
-- Bild/Video je Token aus dem nftGeek-Abzug (collection-resources), wenn der Sammlungs-Canister es nicht selbst liefert.
CREATE TABLE IF NOT EXISTS media (
  cid TEXT NOT NULL, token INTEGER NOT NULL, thumb TEXT, url TEXT,
  PRIMARY KEY (cid, token)
);
CREATE INDEX IF NOT EXISTS sales_time ON sales (t);
-- Fungible Tokens (ICRC-1-Ledger) aus dem nftGeek-Abzug, für die Salden einer Wallet.
CREATE TABLE IF NOT EXISTS ledgers (id TEXT PRIMARY KEY, symbol TEXT, name TEXT, decimals INTEGER);
-- Besitzerwechsel, die der Indexer zwischen zwei Abfragen sieht (Verkauf, Weitergabe, Airdrop). Ab Start des Indexers.
CREATE TABLE IF NOT EXISTS transfers (
  cid TEXT NOT NULL, token INTEGER NOT NULL, t INTEGER NOT NULL, from_acc TEXT, to_acc TEXT,
  PRIMARY KEY (cid, token, t)
);
CREATE INDEX IF NOT EXISTS transfers_from ON transfers (from_acc);
CREATE INDEX IF NOT EXISTS transfers_to ON transfers (to_acc);
-- Kennzahlen je Indexer-Lauf, für Verlaufs-Charts (Halter, Listings, Verkäufer mit Listing).
CREATE TABLE IF NOT EXISTS stats_history (
  cid TEXT NOT NULL, t INTEGER NOT NULL, supply INTEGER, holders INTEGER, listed INTEGER, sellers INTEGER, floor INTEGER,
  PRIMARY KEY (cid, t)
);
-- Tages-Verläufe aus dem nftGeek-Abzug. id = Sammlung oder Ledger. kind: holders, listed, sellers (Sammlung),
-- tx, accounts_new, uniques, volume, volume_usd (Token).
CREATE TABLE IF NOT EXISTS charts (id TEXT NOT NULL, kind TEXT NOT NULL, day INTEGER NOT NULL, v REAL, PRIMARY KEY (id, kind, day));
-- Token-Kennzahlen und Top-Halter, Stand nftGeek-Abzug (die Ledger kennen keine Halterzahl und keine Rangliste).
CREATE TABLE IF NOT EXISTS ledger_stats (id TEXT PRIMARY KEY, holders INTEGER, tx INTEGER, t INTEGER);
CREATE TABLE IF NOT EXISTS token_holders (ledger TEXT NOT NULL, rank INTEGER NOT NULL, account TEXT, amount REAL, PRIMARY KEY (ledger, rank));
-- Wie man an die Transaktionen eines Ledgers kommt: index_id (ICRC-106 oder ICP-Index), api = get_transactions | icrc3 | none.
CREATE TABLE IF NOT EXISTS ledger_meta (id TEXT PRIMARY KEY, index_id TEXT, api TEXT, log_length INTEGER, checked INTEGER);
-- Eigener Token-Index für Ledger ohne Index-Canister (full=1, alle Transaktionen) und Tageszahlen für alle Ledger
-- ab Start des Indexers (full=0: nur zählen, ab dem aktuellen Block). next = nächster zu lesender Block.
CREATE TABLE IF NOT EXISTS ledger_scan (id TEXT PRIMARY KEY, next INTEGER NOT NULL, full INTEGER NOT NULL, t INTEGER);
CREATE TABLE IF NOT EXISTS token_tx (ledger TEXT NOT NULL, id INTEGER NOT NULL, t INTEGER, op TEXT, from_acc TEXT, to_acc TEXT, amount TEXT, PRIMARY KEY (ledger, id));
CREATE INDEX IF NOT EXISTS token_tx_from ON token_tx (from_acc);
CREATE INDEX IF NOT EXISTS token_tx_to ON token_tx (to_acc);
CREATE TABLE IF NOT EXISTS token_daily (id TEXT NOT NULL, day INTEGER NOT NULL, tx INTEGER, volume REAL, PRIMARY KEY (id, day));
-- Live-Feed: Listing-Ereignisse aus dem Vergleich zweier Indexer-Läufe (listed, up, down, removed, floor).
CREATE TABLE IF NOT EXISTS events (cid TEXT NOT NULL, token INTEGER, t INTEGER NOT NULL, kind TEXT NOT NULL, price INTEGER, old INTEGER);
CREATE INDEX IF NOT EXISTS events_t ON events (t);
CREATE UNIQUE INDEX IF NOT EXISTS events_u ON events (cid, token, t, kind);
CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, rows INTEGER NOT NULL DEFAULT 0, gelesen INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS market_scan (cid TEXT PRIMARY KEY, t INTEGER);
-- Telegram-Alarme je Chat und wie weit die neuen Einträge schon abgeglichen sind (rowid je Tabelle).
CREATE TABLE IF NOT EXISTS tg_alerts (id INTEGER PRIMARY KEY, chat INTEGER NOT NULL, kind TEXT NOT NULL, cid TEXT, account TEXT, principal TEXT, max INTEGER, lang TEXT, created INTEGER, thread INTEGER);
CREATE INDEX IF NOT EXISTS tg_alerts_chat ON tg_alerts (chat);
CREATE TABLE IF NOT EXISTS tg_cursor (tab TEXT PRIMARY KEY, rid INTEGER NOT NULL);
-- ICP/USD-Kurs (Coinbase, Ersatz Kraken), alle 5 Minuten vom Cron.
CREATE TABLE IF NOT EXISTS rates (t INTEGER PRIMARY KEY, usd REAL NOT NULL);

-- Weitere Canister einer Sammlung (Bilder, Ebenen), gefunden in Bildadressen und Bildinhalten. Zustand wie bei collections.
CREATE TABLE IF NOT EXISTS canisters (cid TEXT NOT NULL, canister TEXT NOT NULL, status TEXT, cycles REAL, t INTEGER, PRIMARY KEY (cid, canister));

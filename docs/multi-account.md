# Mehrere Stripe-Konten

Jedes Konto bekommt einen Schlüssel; die Variablen werden mit dem Schlüssel in Großbuchstaben präfigiert.

```dotenv
STRIPE_ACCOUNTS=main,shop

MAIN_STRIPE_API_SEC_KEY=sk_live_…
MAIN_DATEV_BERATER=1234567
MAIN_DATEV_MANDANT=54321
MAIN_KONTO_DEBITOR=10004
# … weitere Konten

SHOP_STRIPE_API_SEC_KEY=sk_live_…
SHOP_DATEV_BERATER=1234567
SHOP_DATEV_MANDANT=40921
SHOP_KONTO_DEBITOR=10005
# … weitere Konten
```

Ohne `STRIPE_ACCOUNTS` liest StripeJack die Variablen ohne Präfix — der einfache Fall bleibt einfach.

## Ausführen

```bash
stripe-jack export              # alle Konten nacheinander
stripe-jack export --account shop
stripe-jack accounts            # aufgelöste Konfiguration aller Konten anzeigen
```

Jedes Konto schreibt in einen eigenen Unterordner:

```
out/
├── main/
│   ├── DATEV_Stripe_…_2026-07.zip
│   └── stripe-jack_main_2026-07.manifest.json
└── shop/
    ├── DATEV_Stripe_…_2026-07.zip
    └── stripe-jack_shop_2026-07.manifest.json
```

Bei einem einzelnen, unbenannten Konto entfällt der Unterordner.

## Getrennte Sperren, getrennte Fehler

Sperre und Fehlerbehandlung gelten je Konto. Schlägt ein Konto fehl, werden die übrigen trotzdem vollständig exportiert; zurückgegeben wird der höchste aufgetretene Exit-Code (siehe [cron.md](cron.md#exit-codes)).

## Vollständig getrennte Mandanten

Konten mit unterschiedlichen Beraternummern, Kontenrahmen oder Empfängern sind kein Problem — DATEV-Stammdaten und Konten werden je Konto aufgelöst. Nur die SMTP-Zugangsdaten sind gemeinsam; der Empfänger wird über `<KONTO>_MAIL_TO` gesetzt.

Wenn Mandanten in getrennten Umgebungen laufen sollen (eigener Benutzer, eigenes Ausgabeverzeichnis, eigene Cron-Zeile), ist eine `.env` je Mandant sauberer:

```bash
stripe-jack export --env-file /srv/mandant-a/.env --out /srv/mandant-a/exports
stripe-jack export --env-file /srv/mandant-b/.env --out /srv/mandant-b/exports
```

## Getrennte Zeiträume

Konten müssen nicht denselben Zeitraum abdecken. Der Zeitraum gilt pro Aufruf, nicht pro Konfiguration:

```bash
stripe-jack export --account main --month 2026-07
stripe-jack export --account shop --from 2026-07-15 --to 2026-07-31
```

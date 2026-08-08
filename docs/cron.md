# Automatischer Betrieb

StripeJack ist für den unbeaufsichtigten Lauf gebaut: ohne Argumente exportiert es den letzten abgeschlossenen Monat.

```bash
stripe-jack export
```

## Cron

```cron
# Am 3. jedes Monats um 04:15 den Vormonat exportieren
15 4 3 * * cd /srv/stripe-jack && /usr/bin/npx stripe-jack export >> /var/log/stripe-jack.log 2>&1
```

Der 3. statt der 1. ist Absicht: Stripe verbucht Gebühren am Monatsanfang teils rückwirkend, und ein oder zwei Tage Abstand ersparen einen Nachtrag.

Cron startet ohne die Shell-Umgebung eines Logins. Entweder in das Projektverzeichnis wechseln, damit die `.env` gefunden wird, oder den Pfad explizit angeben:

```cron
15 4 3 * * /usr/bin/npx stripe-jack export --env-file /srv/stripe-jack/.env --out /srv/exports
```

## systemd

```ini
# /etc/systemd/system/stripe-jack.service
[Unit]
Description=StripeJack DATEV export
After=network-online.target

[Service]
Type=oneshot
User=stripe-jack
WorkingDirectory=/srv/stripe-jack
ExecStart=/usr/bin/npx stripe-jack export
```

```ini
# /etc/systemd/system/stripe-jack.timer
[Unit]
Description=Monatlicher DATEV-Export

[Timer]
OnCalendar=*-*-03 04:15:00
Persistent=true

[Install]
WantedBy=timers.target
```

`Persistent=true` holt einen Lauf nach, der ausgefallen ist, weil die Maschine aus war.

## macOS (launchd)

```xml
<!-- ~/Library/LaunchAgents/de.jungherz.stripe-jack.plist -->
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>de.jungherz.stripe-jack</string>
    <key>WorkingDirectory</key><string>/Users/me/stripe-jack</string>
    <key>ProgramArguments</key>
    <array>
        <string>/usr/local/bin/npx</string>
        <string>stripe-jack</string>
        <string>export</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Day</key><integer>3</integer>
        <key>Hour</key><integer>4</integer>
        <key>Minute</key><integer>15</integer>
    </dict>
    <key>StandardOutPath</key><string>/tmp/stripe-jack.log</string>
    <key>StandardErrorPath</key><string>/tmp/stripe-jack.err</string>
</dict>
</plist>
```

```bash
launchctl load ~/Library/LaunchAgents/de.jungherz.stripe-jack.plist
```

## Exit-Codes

| Code | Bedeutung | Reaktion |
|---|---|---|
| `0` | Erfolg | — |
| `1` | Konfigurationsfehler | `.env` prüfen, `stripe-jack accounts` |
| `2` | Stripe oder Netzwerk | später erneut versuchen |
| `3` | Datenfehler (z. B. mehrere Währungen, fehlender Kurs) | Meldung lesen, manuell klären |
| `4` | Mailversand fehlgeschlagen | **Das Archiv liegt bereits im Ausgabeverzeichnis.** |
| `5` | Ein anderer Lauf hält die Sperre | normal bei Überschneidung, nichts zu tun |

Bei mehreren Konten wird der höchste Code zurückgegeben; die übrigen Konten werden trotzdem vollständig exportiert.

## Sperre

Je Konto und Monat wird eine Lockdatei im Ausgabeverzeichnis angelegt. Ein zweiter Lauf endet mit Code `5`, statt dieselbe Datei ein zweites Mal zu schreiben. Die Sperre eines abgestürzten Prozesses wird erkannt und übernommen, blockiert also nicht dauerhaft.

## Wiederholte Läufe

Ein bereits exportierter Zeitraum wird nicht überschrieben — StripeJack erkennt das an der Manifest-Datei und bricht mit Code `3` ab. `--force` überschreibt bewusst.

```bash
stripe-jack export --month 2026-07 --force
```

## Logging

Auf einem Terminal schreibt StripeJack lesbare Zeilen, sonst JSON-Lines — geeignet für `journalctl`, Loki, Datadog und Ähnliches:

```json
{"time":"2026-08-03T04:15:02.113Z","level":"info","message":"Export written","account":"main","file":"/srv/exports/main/DATEV_Stripe_….zip","bytes":612344,"balanceTransactions":58,"paymentRows":35}
```

Erzwingen lässt sich das Format über `EXPORT_LOG_FORMAT=json` bzw. `pretty`. Zugangsdaten werden in keinem Fall ausgegeben.

## Manifest

Neben jedem Archiv entsteht `stripe-jack_<konto>_<YYYY-MM>.manifest.json`:

```json
{
  "tool": "StripeJack",
  "version": "0.1.0",
  "generatedAt": "2026-08-03T04:15:02.113Z",
  "account": "main",
  "stripeAccountId": "acct_…",
  "profile": "strict",
  "currency": "EUR",
  "period": { "from": "20260701", "to": "20260731" },
  "counts": { "balanceTransactions": 58, "skippedTransactions": 30, "paymentRows": 35, "invoiceRows": 4, "documents": 7 },
  "totals": { "payments": 2731.4, "invoices": 888.93 },
  "warnings": [],
  "files": [{ "name": "…", "bytes": 16876, "sha256": "…" }],
  "archive": { "bytes": 612344, "sha256": "…" }
}
```

Das ist die Prüfspur: welcher Zeitraum, aus welchem Stripe-Konto, unter welchem Profil, mit welchen Summen und Prüfsummen. Wenn die Kanzlei später eine Zahl hinterfragt, steht hier genau, was ausgeliefert wurde.

## Überwachung

Für Monitoring reicht der Exit-Code. Ein Dead-Man-Switch lässt sich anhängen:

```bash
stripe-jack export && curl -fsS https://hc-ping.com/<uuid>
```

Warnungen im Manifest (`warnings`) sind der zweite Blickfang — sie zeigen Buchungen auf dem Klärungskonto, die jemand ansehen sollte.

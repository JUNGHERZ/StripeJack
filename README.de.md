<p align="center">
  <a href="https://www.npmjs.com/package/@jungherz-de/stripe-jack"><img src="https://img.shields.io/npm/v/@jungherz-de/stripe-jack?style=flat-square&color=cb3837&label=npm" alt="npm"></a>
  <a href="https://github.com/JUNGHERZ/StripeJack/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JUNGHERZ/StripeJack/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
  <img src="https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square" alt="Lizenz">
  <img src="https://img.shields.io/badge/node-%3E%3D20-brightgreen?style=flat-square" alt="Node >= 20">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square" alt="TypeScript strict">
  <img src="https://img.shields.io/badge/DATEV-EXTF%20700-6f42c1?style=flat-square" alt="DATEV EXTF 700">
  <a href="https://github.com/JUNGHERZ/StripeJack/blob/main/CHANGELOG.md"><img src="https://img.shields.io/badge/changelog-Keep%20a%20Changelog-f5a623?style=flat-square" alt="Changelog"></a>
</p>

<h1 align="center">🃏 StripeJack</h1>

<p align="center">
  <a href="https://github.com/JUNGHERZ/StripeJack/blob/main/README.md">English</a> · <strong>Deutsch</strong>
</p>

<p align="center">
  <a href="https://stripe-jack.jungherz.com/">stripe-jack.jungherz.com</a>
</p>

<p align="center">
  <strong>Stripe-Transaktionen nach DATEV exportieren.</strong><br>
  EXTF-Buchungsstapel · BEDI-Belegarchiv · Rechnungsabgrenzung · cronfähig · mehrkontenfähig
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#schnellstart">Schnellstart</a> ·
  <a href="#konfiguration">Konfiguration</a> ·
  <a href="#cli">CLI</a> ·
  <a href="#automatischer-betrieb">Cron</a> ·
  <a href="#mehrere-konten">Multi-Account</a> ·
  <a href="#versand-an-die-kanzlei">Mail</a> ·
  <a href="#was-exportiert-wird">Ergebnis</a> ·
  <a href="#buchungsregeln">Buchungsregeln</a> ·
  <a href="#ein-bestehendes-werkzeug-ablösen">Umstieg</a> ·
  <a href="#datenschutz-und-eigener-betrieb">Datenschutz</a> ·
  <a href="#einsatz-mit-claude-code">Claude Code</a> ·
  <a href="#entwicklung">Entwicklung</a> ·
  <a href="#lizenz">Lizenz</a>
</p>

---

Die Buchhaltung erwartet ein sehr bestimmtes Paket: einen EXTF-Buchungsstapel, die passenden Rechnungs-PDFs im BEDI-Archiv und eine Abgrenzungsübersicht für Abonnements. StripeJack erzeugt genau das aus einem Stripe-Konto — mit einem Befehl, fertig für den Upload in DATEV Unternehmen online.

Geprüft wurde es gegen einen echten DATEV-Export, den andere Software für denselben Monat erzeugt hat: im Kompatibilitätsmodus stimmt die Ausgabe Feld für Feld überein, abgesehen vom Zeitstempel im Dateikopf.

## Installation

```bash
npm install -g @jungherz-de/stripe-jack
```

Oder ohne Installation:

```bash
npx @jungherz-de/stripe-jack export --month 2026-07
```

Voraussetzung ist Node.js 20 oder neuer.

## Schnellstart

```bash
stripe-jack init         # fragt Stripe-Key und Kontonummern ab, schreibt die .env
stripe-jack accounts     # Konfiguration prüfen, ohne API-Aufruf
stripe-jack export       # letzten abgeschlossenen Monat exportieren
```

`init` belegt alle Kontonummern mit den üblichen Werten des gewählten Kontenrahmens (SKR 03 oder 04) vor und prüft das Ergebnis, bevor es geschrieben wird — ein Tippfehler fällt sofort auf und nicht erst beim ersten Export. Lieber selbst ausfüllen? Vorlage ist [`.env.example`](.env.example).

Das Archiv liegt danach in `./out`, daneben ein Manifest mit Zählern, Summen und Prüfsummen.

## Konfiguration

`stripe-jack init` schreibt die Datei. Sie sieht danach etwa so aus — die vollständige Referenz steht in [docs/configuration.md](docs/configuration.md):

```dotenv
STRIPE_API_SEC_KEY=sk_live_…

# Aus dem Schreiben der Kanzlei
DATEV_BERATER=1234567
DATEV_MANDANT=12345
DATEV_SACHKONTENLAENGE=4
EXTF_SKR=04

# Stammkonten (hier SKR 04; SKR-03-Entsprechungen in der Referenz)
KONTO_DEBITOR=10004        # Forderungen gegenüber Kunden
KONTO_GEBUEHREN=6855       # Stripe- und PSP-Gebühren
KONTO_GELDTRANSIT=1461     # Geldtransit zum Bankkonto
KONTO_GUTHABEN=1810        # das Stripe-Guthaben selbst
KONTO_KLAERUNG=1370        # Klärungskonto
ERLOES_REGEL=4400          # Erlöse Regelsteuersatz
```

StripeJack liest ausschließlich, deshalb gehört hier ein **eingeschränkter Schlüssel** (`rk_live_…`) hinein und kein vollwertiger Secret Key. Am schnellsten geht es über Stripes Berechtigungsvorlage „Berichterstattung, Analysen und Buchhaltung“; einzig **Basic Business Contact Information** muss zusätzlich auf *Read* stehen — darüber wird das Sitzland gelesen, und das bestimmt jedes Erlöskonto. Schreibrechte braucht das Werkzeug keine. Die vollständige Liste steht in [docs/configuration.md](docs/configuration.md#stripe-schlüssel-und-minimale-rechte).

### Welche Kontonummern gehören wohin?

Die Werte stammen aus dem Schreiben der Kanzlei bzw. von DATEV. Wenn etwas unklar ist, sind das die Fragen an die Kanzlei:

| Einstellung | Frage an die Kanzlei |
|---|---|
| `KONTO_DEBITOR` | Auf welchem Debitorenkonto sollen Stripe-Kunden gesammelt werden? |
| `KONTO_GUTHABEN` | Welches Konto bildet das Stripe-Guthaben ab? |
| `KONTO_GELDTRANSIT` | Über welches Geldtransitkonto laufen die Auszahlungen? |
| `KONTO_GEBUEHREN` | Auf welches Konto gehen Zahlungsverkehrsgebühren? |
| `ERLOES_REGEL` / `ERLOES_ERMAESSIGT` | Welche Erlöskonten für 19 % bzw. 7 %? |
| `ERLOES_EU_OSS` u. a. | Nur nötig, wenn ins EU-Ausland oder in Drittländer verkauft wird. |
| `KONTO_KLAERUNG` | Wohin mit allem, was nicht eindeutig zuzuordnen ist? |

`KONTO_DEBITOR` muss zwischen 10000 und 69999 liegen — außerhalb behandelt DATEV die Nummer als Sachkonto, und jede Zahlung verlöre still ihren Kundenbezug. StripeJack lehnt solche Werte ab.

## CLI

```bash
stripe-jack init                                     # geführte Einrichtung, schreibt die .env
stripe-jack export                                   # letzter abgeschlossener Monat, alle Konten
stripe-jack export --month 2026-07
stripe-jack export --from 2026-07-01 --to 2026-07-31
stripe-jack export --account shop --out ./exports --no-mail
stripe-jack export --month 2026-07 --dry-run         # nur berichten, nichts schreiben
stripe-jack export --month 2026-07 --force           # vorhandenen Export ersetzen

stripe-jack accounts                                 # aufgelöste Konfiguration anzeigen
stripe-jack verify --month 2026-07 --against alt-export.zip
```

Exit-Codes: `0` Erfolg · `1` Konfiguration · `2` Stripe/Netzwerk · `3` Daten · `4` Mail · `5` Sperre belegt. Ein fehlgeschlagener Versand kostet nie den Export — das Archiv liegt auf der Platte, bevor das erste Byte hinausgeht.

## Automatischer Betrieb

```cron
15 4 3 * * cd /srv/stripe-jack && /usr/bin/npx stripe-jack export >> /var/log/stripe-jack.log 2>&1
```

Ohne Argumente exportiert StripeJack den letzten abgeschlossenen Monat. Läufe sind je Konto gesperrt, bereits exportierte Zeiträume werden nicht stillschweigend überschrieben, und die Ausgabe erfolgt als JSON-Lines, sobald stdout kein Terminal ist. Units für systemd und launchd stehen in [docs/cron.md](docs/cron.md).

Der 3. des Monats statt des 1. ist Absicht: Stripe verbucht Gebühren am Monatsanfang teils rückwirkend.

## Mehrere Konten

```dotenv
STRIPE_ACCOUNTS=main,shop
MAIN_STRIPE_API_SEC_KEY=sk_live_…
MAIN_DATEV_MANDANT=54321
SHOP_STRIPE_API_SEC_KEY=sk_live_…
SHOP_DATEV_MANDANT=40921
```

Jedes Konto wird in einen eigenen Unterordner exportiert, mit eigenem Kontenrahmen, eigener Sperre und eigenem Empfänger. Details in [docs/multi-account.md](docs/multi-account.md).

## Versand an die Kanzlei

```dotenv
MAIL_ENABLED=true
MAIL_SMTP_HOST=smtp.example.com
MAIL_FROM=buchhaltung@example.com
MAIN_MAIL_TO=kanzlei@example.de
```

Die E-Mail enthält das Archiv und eine Zusammenfassung mit Zählern, Summen und etwaigen Warnungen. `--dry-run` zeigt, was gesendet würde, ohne zu senden.

## Was exportiert wird

```
DATEV_Stripe_<kennung>_<uuid>_2026-07.zip
├── Stripe_PRAP_…xlsx              Rechnungsabgrenzung je Abo-Rechnung
├── Income_By_Product_…xlsx        Nettoerlöse je Produkt, wöchentlich/monatlich/jährlich
├── EXTF_Stripe_Zahlungen_…csv     Buchungsstapel der Zahlungen
├── EXTF_Stripe_Rechnungen_…csv    Buchungsstapel der Rechnungen
└── documents.zip                  Rechnungs-PDFs + BEDI-Index document.xml
```

Feldgenaue Beschreibung des Formats: [docs/datev-format.md](docs/datev-format.md).

## Buchungsregeln

Das Stripe-Guthaben wird wie ein Bankkonto geführt. Zahlungen gleichen Forderungen aus, Gebühren werden zum Aufwand, Auszahlungen laufen über das Geldtransitkonto, und Rückerstattungen drehen dasselbe Kontenpaar um, statt die Konten zu tauschen — so bleibt die Steuerautomatik der Erlöskonten wirksam.

Das Erlöskonto wird abgeleitet, nicht je Kunde konfiguriert: Inland zum Regel- oder ermäßigten Satz, innergemeinschaftliches Reverse Charge, One-Stop-Shop, Drittland. Was StripeJack nicht sicher einordnen kann, geht auf das Klärungskonto — **mit Warnung**, nie als plausible Vermutung.

Vollständiger Entscheidungsbaum, die Abgrenzungsrechnung und die Fremdwährungsbehandlung: [docs/booking-rules.md](docs/booking-rules.md).

## Ein bestehendes Werkzeug ablösen

StripeJack bringt zwei Profile mit:

| Profil | Verhalten |
|---|---|
| `strict` (Standard) | buchhalterisch korrekt |
| `compat` | folgt den Konventionen älterer Exportwerkzeuge |

```bash
# Gegen einen Export des bisherigen Werkzeugs prüfen
stripe-jack verify --month 2026-07 --profile compat --against alt-export.zip
# → No differences.
```

Für den Übergangsmonat `compat` verwenden, damit sich für die Kanzlei nichts ändert, danach auf `strict` wechseln. Die fünf Unterschiede sind in [docs/compatibility.md](docs/compatibility.md) beschrieben — darunter das Erlöskonto, das ohne hinterlegte Rechnungsadresse auf EU-OSS fällt, auch bei einer Inlandsrechnung mit 19 % USt.

## Datenschutz und eigener Betrieb

StripeJack läuft auf der eigenen Maschine. Es gibt keinen Dienst dahinter, kein Konto, keine Registrierung und keinen Server des Herausgebers, der irgendetwas zu sehen bekäme.

Das ist datenschutzrechtlich der entscheidende Punkt. Ein Export enthält personenbezogene Daten — Kundennamen, Anschriften, Rechnungsbeträge und die Rechnungs-PDFs. Beteiligt sind dabei nur das eigene Unternehmen, Stripe (das die Daten ohnehin hat) und die Steuerkanzlei. **Ein dritter Anbieter kommt nicht hinzu.** Damit entfällt die Auftragsverarbeitung nach Art. 28 DSGVO, es ist kein fremder Serverstandort zu bewerten und kein zusätzlicher Eintrag im Verarbeitungsverzeichnis zu führen.

Wer den Export lieber gehostet betreiben lässt, findet ihn als [StripeJack Cloud](https://stripe-jack.cloud/) — denselben Kern, betrieben von der Jungherz GmbH auf einem Server in Deutschland. Dort gilt das Obige nicht: Es wird im Auftrag verarbeitet, und der Vertrag nach Art. 28 DSGVO gehört zum Abo. Die Wahl hängt daran, wer Betrieb und Datenhaltung verantworten will.

Ausgehend baut das Werkzeug genau zwei Arten von Verbindungen auf, beide vom eigenen Rechner: zu `api.stripe.com`, um zu lesen, und zum eigenen SMTP-Server — aber nur, wenn der Versand ausdrücklich eingeschaltet wurde. Keine Telemetrie, keine Nutzungsstatistik, kein Update-Check. Der Quelltext ist offen, und die einzigen ausgehenden Aufrufe stehen in [`src/stripe/`](src/stripe/) und [`src/output/mailer.ts`](src/output/mailer.ts).

Gespeichert wird nichts außer dem Archiv und seinem Manifest im Ausgabeverzeichnis: keine Datenbank, kein Cache, kein Zwischenspeicher.

Ausführlich, inklusive Betrieb unter eigenem Systembenutzer und Umgang mit Auskunfts- und Löschersuchen: [docs/datenschutz.md](docs/datenschutz.md).

## Einsatz mit Claude Code

Dem Paket liegt eine [`SKILL.md`](SKILL.md) bei. Claude Code — oder ein anderer Agent, der Skill-Dateien liest — kennt damit die Befehle, die Bedeutung der Exit-Codes und die Reihenfolge der Einrichtung und fragt fehlende Werte gezielt ab.

```
„Richte StripeJack für mein Stripe-Konto ein und exportiere den letzten Monat."
```

Nötig ist ein Agent dafür nicht: `stripe-jack init` führt dieselbe Einrichtung eigenständig durch.

## Entwicklung

```bash
npm install
npm run typecheck
npm run lint
npm test          # Unit-Tests + Golden-Master-Test ohne Netzwerk
npm run build
```

Der Golden-Master-Test spielt eine aufgezeichnete Stripe-Antwort ab und vergleicht das Ergebnis mit einem Referenzexport desselben Monats. Beide Seiten anonymisiert `scripts/anonymize-fixture.ts` mit einer gemeinsamen Ersetzungstabelle — die Pseudonyme behalten die ursprüngliche Zeichenlänge, damit die 60-Zeichen-Kürzung des Formats weiterhin geprüft wird.

In diesem Repository liegen keine Kundendaten und keine echten Schlüssel.

## Lizenz

MIT © [Jungherz GmbH](https://www.jungherz.com)

StripeJack steht in keiner Verbindung zu Stripe, Inc. oder DATEV eG. Es erzeugt Importdateien nach öffentlich dokumentierten Formaten; die Prüfung der entstehenden Buchungen bleibt Sache des Anwenders und seiner Kanzlei.

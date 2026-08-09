# Konfiguration

Alles wird über Umgebungsvariablen gesetzt, üblicherweise in einer `.env` neben dem Projekt.

## Geführte Einrichtung

```bash
stripe-jack init
```

`init` fragt die Werte ab, die sich nicht erraten lassen, und belegt den Rest mit den üblichen Konten des gewählten Kontenrahmens vor. Vor dem Schreiben wird die Konfiguration validiert — eine Kontonummer im falschen Bereich fällt sofort auf und nicht erst beim ersten Export.

```
$ stripe-jack init

StripeJack setup

The account numbers come from the letter of your tax firm. Where you are unsure,
press Enter to accept the conventional value and confirm it with them later.

Stripe
  Secret key (sk_live_… or a restricted rk_live_…): sk_live_…

DATEV master data
  Beraternummer: 1234567
  Mandantennummer: 12345
  Länge der Sachkontonummern [4]:
  Kontenrahmen (03 or 04) [04]:

Core accounts
  Debitorenkonto (10000–69999): 10004
  Gebührenkonto (Stripe/PSP) [6855]:
  …
```

Eine vorhandene `.env` wird nicht angetastet; `--force` ersetzt sie vollständig (kein Zusammenführen). Mit `--out` lässt sich ein anderer Pfad schreiben.

## Von Hand

Vorlage ist [`.env.example`](../.env.example):

```bash
cp .env.example .env
# ausfüllen, dann prüfen:
stripe-jack accounts
```

`stripe-jack accounts` liest und validiert die Konfiguration, ohne Stripe zu kontaktieren.

## Global

| Variable | Standard | Bedeutung |
|---|---|---|
| `STRIPE_ACCOUNTS` | leer | Komma-Liste der Konto-Schlüssel. Leer = ein Konto ohne Präfix. |
| `EXPORT_OUT_DIR` | `./out` | Zielverzeichnis; je Konto ein Unterordner |
| `EXPORT_PROFILE` | `strict` | `strict` oder `compat`, siehe [compatibility.md](compatibility.md) |
| `EXPORT_LOG_FORMAT` | `auto` | `auto`, `json` oder `pretty` |
| `EXPORT_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

## Pro Konto

Bei `STRIPE_ACCOUNTS=main,shop` werden die Präfixe `MAIN_` und `SHOP_` gelesen. Ohne `STRIPE_ACCOUNTS` entfällt das Präfix. Die folgende Tabelle zeigt die Namen ohne Präfix.

### Zugang und Identität

| Variable | Pflicht | Bedeutung |
|---|---|---|
| `STRIPE_API_SEC_KEY` | ja | Stripe Secret Key. Ein eingeschränkter Schlüssel (`rk_live_…`) genügt, siehe unten. |
| `CLIENT_ID` | nein | Kennung in den Dateinamen. Ohne Angabe die Stripe-Account-ID. Beim Werkzeugwechsel auf den bisherigen Wert setzen, damit die Dateinamen gleich bleiben. |

### DATEV-Stammdaten

Diese Werte stehen im Schreiben der Kanzlei.

| Variable | Pflicht | Standard | Bedeutung |
|---|---|---|---|
| `DATEV_BERATER` | ja | | Beraternummer |
| `DATEV_MANDANT` | ja | | Mandantennummer |
| `DATEV_SACHKONTENLAENGE` | nein | `4` | Länge der Sachkontonummern |
| `DATEV_WJ_BEGINN` | nein | `0101` | Beginn des Wirtschaftsjahres als `DDMM`, kombiniert mit dem Jahr des Zeitraums. Ein vollständiges `YYYYMMDD` wird unverändert übernommen |
| `EXTF_SKR` | nein | `04` | Kontenrahmen, `03` oder `04` |
| `EXTF_BEZEICHNUNG` | nein | `StripeJack Stripe to DATEV` | Bezeichnung des Buchungsstapels |
| `EXTF_DIKTAT` | nein | `SJ` | Diktatkürzel, max. 2 Zeichen |
| `EXTF_ANWENDUNG` | nein | `StripeJack` | Anwendungsinformation im Kopf |
| `BEDI_MANDANT` | nein | `StripeJack` | oberste Ebene im Belegarchiv |

Die letzten vier benennen das erzeugende Programm. Sie sind nur zu ändern, wenn ein vorhandener Referenzexport exakt nachgebildet werden soll — siehe [compatibility.md](compatibility.md#bezeichnungen).

### Stammkonten

| Variable | Pflicht | Beispiel SKR 04 | SKR 03 |
|---|---|---|---|
| `KONTO_DEBITOR` | ja | `10004` | `10004` |
| `KONTO_GEBUEHREN` | ja | `6855` | `4970` |
| `BU_GEBUEHREN` | nein | leer | |
| `KONTO_GELDTRANSIT` | ja | `1461` | `1361` |
| `KONTO_GUTHABEN` | ja | `1810` | `1210` |
| `KONTO_KLAERUNG` | ja | `1370` | `1590` |

`KONTO_DEBITOR` muss zwischen 10000 und 69999 liegen. Außerhalb dieses Bereichs behandelt DATEV die Nummer als Sachkonto — jede Zahlung verlöre still ihren Kundenbezug. StripeJack lehnt solche Werte deshalb ab.

### Erlöskonten Inland

| Variable | Pflicht | Beispiel SKR 04 | SKR 03 |
|---|---|---|---|
| `ERLOES_REGEL` | ja | `4400` | `8400` |
| `BU_REGEL` | nein | leer | |
| `ERLOES_ERMAESSIGT` | nein | `4300` | `8300` |
| `BU_ERMAESSIGT` | nein | leer | |
| `ERLOES_STANDARD` | nein | leer | Auffangkonto für Anbieter ohne Steuerdaten |

`ERLOES_STANDARD` bewusst leer lassen, wenn im Zweifel lieber das Klärungskonto bebucht werden soll.

### Erlöskonten grenzüberschreitend

| Variable | Beispiel SKR 04 | SKR 03 | Fall |
|---|---|---|---|
| `ERLOES_REVERSE_CHARGE_EU` | `4336` | `8336` | EU-B2B, Steuerschuld beim Leistungsempfänger |
| `ERLOES_DRITTLAND` | `4338` | `8338` | außerhalb der EU |
| `ERLOES_EU_REGEL` / `BU_EU_REGEL` | `4316` | `8316` | EU-Verkauf zum inländischen Satz |
| `ERLOES_EU_ERMAESSIGT` / `BU_EU_ERMAESSIGT` | `4311` | `8311` | dito, ermäßigt |
| `ERLOES_EU_OSS` / `BU_EU_OSS` | `4331` | `8331` | Besteuerung im Bestimmungsland (One-Stop-Shop) |

Nicht gesetzte Konten führen dazu, dass der jeweilige Fall auf dem Klärungskonto landet — mit Warnung, aber ohne falsche Buchung.

### Stripe Connect

Nur nötig, wenn Connected Accounts im Einsatz sind.

| Variable | Beispiel | Bedeutung |
|---|---|---|
| `KONTO_TRANSFER` | `70000` | Kreditorenkonto für Auszahlungen an Connected Accounts |
| `ERLOES_APPLICATION_FEES` | `4200` | Erlöskonto für einbehaltene Plattformgebühren |
| `BU_APPLICATION_FEES` | leer | zugehöriger Buchungsschlüssel |

### E-Mail-Empfänger

| Variable | Bedeutung |
|---|---|
| `MAIL_TO` | Empfänger für dieses Konto, mehrere durch Komma getrennt |

## E-Mail-Versand

Gilt für alle Konten gemeinsam.

| Variable | Standard | Bedeutung |
|---|---|---|
| `MAIL_ENABLED` | `false` | Versand aktivieren |
| `MAIL_SMTP_HOST` | | SMTP-Server (Pflicht, wenn aktiviert) |
| `MAIL_SMTP_PORT` | `587` | Port |
| `MAIL_SMTP_SECURE` | aus Port | `true` bei Port 465 (implizites TLS), sonst STARTTLS |
| `MAIL_SMTP_REQUIRE_TLS` | `true` | Auf Ports, die im Klartext starten, die STARTTLS-Hochstufung erzwingen. Nur für ein Relay auf demselben Rechner abschalten |
| `MAIL_SMTP_USER` / `MAIL_SMTP_PASS` | | Zugangsdaten, optional |
| `MAIL_FROM` | | Absender (Pflicht, wenn aktiviert) |
| `MAIL_SUBJECT_TEMPLATE` | `DATEV-Export {account} {month}` | Platzhalter `{account}`, `{month}` |

Port 465 ist die ruhigste Wahl: dort ist die Verbindung von der ersten Sekunde an verschlüsselt. Auf 587 oder 2525 beginnt sie im Klartext und wird per STARTTLS hochgestuft — StripeJack besteht auf dieser Hochstufung, sodass ein Server ohne TLS einen Fehler bekommt statt der Zugangsdaten.

Der Versand ist bewusst vom Erzeugen getrennt: das Archiv liegt fertig auf der Platte, bevor das erste Byte hinausgeht. Ein nicht erreichbarer SMTP-Server kostet nie den Export — der Lauf endet dann mit Exit-Code `4`, die Datei ist trotzdem da.

## Stripe-Schlüssel und minimale Rechte

StripeJack liest ausschließlich — es legt nichts an, ändert nichts und löscht nichts. Statt eines vollwertigen Secret Keys (`sk_live_…`) gehört deshalb ein **eingeschränkter Schlüssel** (Restricted Key, `rk_live_…`) in die `.env`. Geht er verloren, kann damit weder Geld bewegt noch eine Rechnung verändert werden.

### Anlegen — der kurze Weg

Stripe Dashboard → **Entwickler/innen → API-Schlüssel → Eingeschränkte Schlüssel → Schlüssel erstellen**. Stripe bietet dabei Berechtigungsvorlagen an; die passende heißt **„Berichterstattung, Analysen und Buchhaltung"** (im englischen Dashboard die Vorlage für schreibgeschützten Zugriff für Buchhaltungsintegrationen). Sie vergibt ausschließlich Leserechte und deckt alles ab, was StripeJack abruft.

Eine Berechtigung fehlt darin allerdings, weil sie unter den Kontodaten liegt und nicht unter Reporting:

> **Basic Business Contact Information** — auf **Read** setzen (`accounts_kyc_basic_read`)

Daran hängt mehr, als der Name vermuten lässt: StripeJack liest darüber das Sitzland des Unternehmens, und das entscheidet über Inland, EU oder Drittland — also über jedes Erlöskonto. Ohne das Recht bricht der Export sofort ab.

Bei Stripe Connect zusätzlich **Transfers** auf *Read*.

Dieser Weg ist an zwei produktiven Stripe-Konten geprüft: Der Export mit dem eingeschränkten Schlüssel ist Feld für Feld identisch mit dem, den ein Schlüssel mit Vollzugriff erzeugt.

### Anlegen — die vollständige Liste

Wer die Rechte einzeln setzen will, statt eine Vorlage zu nehmen: Alle stehen standardmäßig auf *None*; nur die folgenden auf **Read** setzen:

| Ressource | Recht | Wofür |
|---|---|---|
| Balance transactions | Read | Grundlage der Zahlungsdatei — jede Bewegung auf dem Stripe-Guthaben |
| Charges | Read | wird beim Auflösen der Transaktionsquelle mitgeladen (Zahlungsart, Rechnungsbezug) |
| Payouts | Read | Beschreibung und Status der Auszahlungen |
| Customers | Read | Kundenname und Adresse für Buchungstext und Erlöskonto |
| Invoices | Read | Rechnungen, Positionen, Zahlungszuordnung und die Rechnungs-PDF |
| Credit notes | Read | Gutschriften als Erlösminderung |
| Prices | Read | Abrechnungsintervall für die Rechnungsabgrenzung |
| Account | Read | Sitzland des Mandanten für die umsatzsteuerliche Einordnung |

Nur bei Stripe Connect zusätzlich:

| Ressource | Recht | Wofür |
|---|---|---|
| Transfers | Read | Auszahlungen an Connected Accounts |
| Application fees | Read | einbehaltene Plattformgebühren |

Alles andere bleibt auf *None*. Insbesondere sind **keine** Schreibrechte nötig und auch kein Zugriff auf Products, Subscriptions, Payment Intents, Payment Methods, Disputes, Radar oder Webhooks.

Die Bezeichnungen im Dashboard unterscheiden sich je nach Kontotyp leicht; „Prices" kann dort unter „Products" gruppiert sein. Maßgeblich ist die Ressource, nicht die Überschrift.

### Prüfen

```bash
stripe-jack export --month 2026-07 --dry-run
```

Der Trockenlauf ruft dieselben Endpunkte ab wie ein echter Export, schreibt aber nichts. Fehlt ein Recht, nennt Stripe die Ressource in der Fehlermeldung.

### Umgang mit dem Schlüssel

- Die `.env` wird von `stripe-jack init` mit Dateirechten `600` angelegt — nur der eigene Benutzer darf sie lesen.
- Sie gehört nicht in die Versionsverwaltung. Das mitgelieferte `.gitignore` schließt sie aus; nach einem `git init` in einem eigenen Verzeichnis mit `git check-ignore -v .env` gegenprüfen.
- Der Schlüssel wird nie ausgegeben: der Logger maskiert Werte, die wie Zugangsdaten aussehen, unabhängig davon, an welcher Stelle eines Datensatzes sie stehen.
- Für mehrere Mandanten je Konto einen eigenen Schlüssel anlegen, statt einen zu teilen — dann lässt sich einer davon zurückziehen, ohne die anderen zu treffen.

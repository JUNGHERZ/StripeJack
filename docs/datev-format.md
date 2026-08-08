# Das DATEV-Exportformat

Referenz für alles, was StripeJack erzeugt. Die Angaben stammen aus der DATEV-Formatbeschreibung „EXTF Buchungsstapel", Version 700/12, und wurden gegen einen echten, von DATEV akzeptierten Export verifiziert. Wo beides voneinander abweicht, gilt das tatsächlich akzeptierte Verhalten; die Unterschiede zwischen den Profilen stehen in [compatibility.md](compatibility.md).

## Inhalt des Archivs

```
DATEV_Stripe_<CLIENT_ID>_<UUID>_<YYYY-MM>.zip
├── Stripe_PRAP_<CLIENT_ID>_<VON>_to_<BIS>_.xlsx        ← Unterstrich vor .xlsx ist korrekt
├── Income_By_Product_<CLIENT_ID>_<VON>_to_<BIS>.xlsx
├── EXTF_Stripe_Zahlungen_<CLIENT_ID>_<VON>_to_<BIS>.csv
├── EXTF_Stripe_Rechnungen_<CLIENT_ID>_<VON>_to_<BIS>.csv
└── documents.zip
    ├── <guid>.pdf
    └── document.xml
```

`CLIENT_ID` kommt aus `*_CLIENT_ID`; ohne Angabe wird die Stripe-Account-ID verwendet. `VON`/`BIS` sind `YYYYMMDD`.

## Kodierung

- **UTF-8 ohne BOM**, Zeilenende **LF**. Die ältere DATEV-Dokumentation nennt CP1252 und CRLF; beides wird akzeptiert, aber der Referenzexport nutzt UTF-8/LF, und StripeJack hält sich daran, damit sich Dateien direkt vergleichen lassen.
- Trennzeichen `;`
- Textfelder in `"` eingefasst, enthaltene `"` werden verdoppelt (`""`) — genau so schreibt der Referenzexport das Feld `Beleglink`.
- Leere Textfelder werden als `""` geschrieben, leere Zahlenfelder bleiben komplett leer. DATEV unterscheidet damit „kein Text" von „keine Zahl".

## Zeitzone

**Alle Datumsangaben werden in UTC abgeleitet.**

Beleg dafür ist Rechnung `RE2026XX-0108` im Referenzexport: erstellt am 2026-07-09 22:00 UTC, also am 10.07. nach Europe/Berlin — das Belegdatum lautet `0907`. Würde man auf lokale Zeit umstellen, wanderten Buchungen an Monatsgrenzen in den falschen Monat und der Abgleich mit Stripe ginge nicht mehr auf.

## Kopfzeile (Zeile 1, 31 Felder)

| # | Inhalt | Beispiel |
|---|---|---|
| 1 | Kennung | `"EXTF"` |
| 2 | Versionsnummer | `700` |
| 3 | Formatkategorie | `21` (Buchungsstapel) |
| 4 | Formatname | `"Buchungsstapel"` |
| 5 | Formatversion | `12` |
| 6 | Erzeugt am | `20260804001450794` (`YYYYMMDDHHMMSSmmm`) |
| 7 | Importiert (reserviert) | leer |
| 8–10 | Herkunft, Exportiert von, Importiert von | `""` |
| 11 | Beraternummer | `1234567` |
| 12 | Mandantennummer | `54321` |
| 13 | Beginn Wirtschaftsjahr | `20260101` |
| 14 | Sachkontenlänge | `4` |
| 15 | Datum von | `20260701` |
| 16 | Datum bis | `20260731` |
| 17 | Bezeichnung des Stapels | `"StripeJack Stripe to DATEV"` |
| 18 | Diktatkürzel | `"SJ"` |
| 19 | Buchungstyp | `1` (Finanzbuchführung) |
| 20 | Rechnungslegungszweck | `0` |
| 21 | Festschreibung | `0` (nicht festgeschrieben) |
| 22 | Währungskennzeichen des Stapels | `"EUR"` |
| 23 | reserviert | leer |
| 24 | Derivatskennzeichen | `""` |
| 25–26 | reserviert | leer |
| 27 | Sachkontenrahmen | `"04"` |
| 28 | Branchenlösungs-Id | leer |
| 29 | reserviert | leer |
| 30 | reserviert | `""` |
| 31 | Anwendungsinformation | `"StripeJack"` |

Zeile 2 enthält die 124 Spaltenüberschriften des Formats. Sie liegen als [`src/datev/extf-columns.ts`](../src/datev/extf-columns.ts) im Code und wurden unverändert aus einem Referenzexport übernommen — die Spaltenposition ist Teil des Formats.

## Buchungssätze

Gefüllt werden nur diese Spalten; alles Übrige bleibt leer:

| Spalte | Inhalt |
|---|---|
| `Umsatz` | Betrag als Absolutwert, deutsches Dezimalkomma, zwei Nachkommastellen |
| `Soll-/Haben-Kennzeichen` | `S` bucht den Betrag im Soll auf `Konto`, `H` im Haben |
| `WKZ Umsatz`, `Kurs`, `Basisumsatz`, `WKZ Basisumsatz` | nur bei Fremdwährung, siehe [booking-rules.md](booking-rules.md) |
| `Konto`, `Gegenkonto (ohne BU-Schlüssel)` | die beiden Konten des Buchungssatzes |
| `BU-Schlüssel` | nur, wenn das Erlöskonto keine eigene Steuerautomatik hat |
| `Belegdatum` | `DDMM` in UTC |
| `Belegfeld 1` | Rechnungs- bzw. Gutschriftnummer, max. 36 Zeichen |
| `Buchungstext` | **hart auf 60 Zeichen gekürzt** |
| `Beleglink` | `BEDI "<guid>"` — verweist auf eine PDF in `documents.zip` |
| `Fälligkeit` | Fälligkeitsdatum der Rechnung als `DDMM` |
| `Zusatzinformation - Art 1` / `- Inhalt 1` | `Transaktions-ID`, `Invoice-ID` oder `CreditNote-ID` und der zugehörige Stripe-Identifier |
| `Festschreibung` | `0`, damit die Kanzlei den Stapel noch bearbeiten kann |

Die 60-Zeichen-Grenze ist keine Kosmetik: ein Firmenname wie `Musterhaus & Kollegen - StBG PartG mbB` wird mitten im Wort abgeschnitten. StripeJack macht das genauso, sonst weichen die Dateien von einem Referenzexport ab.

## `documents.zip` (BEDI)

DATEV nennt den Belegdatenimport BEDI. Das innere Archiv enthält die PDFs und einen `document.xml`-Index:

```xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<archive xmlns="http://xml.datev.de/bedi/tps/document/v06.0" … version="6.0" generatingSystem="StripeJack">
    <header>
        <date>2026-08-04T00:14:50.794000000</date>
    </header>
    <content>
        <document guid="…" processID="2">
            <keywords>RE-1001</keywords>
            <extension xsi:type="File" name="….pdf"/>
            <repository>
                <level id="1" name="StripeJack"/>
                <level id="2" name="2026-07"/>
                <level id="3" name="Stripe"/>
            </repository>
        </document>
    </content>
</archive>
```

Ein Buchungssatz verweist über `Beleglink` auf die `guid`. Dokumente ohne solchen Verweis findet DATEV weiterhin über `<keywords>`, das die Belegnummer enthält — so wird die Zahlung einer Rechnung aus einem früheren Monat trotzdem ihrem Beleg zugeordnet.

## `Stripe_PRAP…xlsx`

Passive Rechnungsabgrenzung: verteilt den Nettobetrag wiederkehrender Rechnungen auf die Monate, die sie abdecken. Einmalige Positionen erscheinen nicht.

Spalten: `Rechnungsnummer | Rechnungsstatus | Erlöskonto | Debitorkonto | KOST1 | KOST2 | Rechnungsdatum | Startdatum | Enddatum | Laufzeit | Netto | Rest | <MM.YYYY>…`

- Datums- und Laufzeitspalten sind numerisch (Excel-Seriennummern ohne Datumsformat).
- Beträge stehen als **Text** mit Dezimalkomma und bis zu fünf Nachkommastellen, ohne nachlaufende Nullen (`149`, `128,44828`).
- `Rest` ist der Betrag, der über den Exportmonat hinausreicht — der abzugrenzende Anteil.

Die Aufteilung folgt kaufmännischen 30-Tage-Monaten; das Rechenverfahren steht in [booking-rules.md](booking-rules.md#passive-rechnungsabgrenzung-prap).

## `Income_By_Product…xlsx`

Nettoerlöse je Produkt, datiert nach Rechnungsdatum (nicht nach Zahlungseingang), damit die Zahlen zu den Erlösbuchungen passen. Vier Blätter:

| Blatt | Gruppierung |
|---|---|
| `Summary` | Exportzeitraum, Summe je Produkt, Gesamtsumme |
| `Weekly` | ISO-Kalenderwoche (`2026-W28`) mit Wochenanfang und -ende |
| `Monthly` | `YYYY-MM` |
| `Yearly` | `YYYY` |

Gutschriften werden abgezogen.

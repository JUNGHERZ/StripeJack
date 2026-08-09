# Kompatibilitätsmodus

StripeJack kennt zwei Profile:

| Profil | Verhalten |
|---|---|
| `strict` (Standard) | buchhalterisch korrekt |
| `compat` | folgt Konventionen älterer Exportwerkzeuge |

```bash
stripe-jack export --month 2026-07 --profile compat
```

Der Kompatibilitätsmodus ist für den Umstieg gedacht. Wer bisher ein anderes Werkzeug für den DATEV-Export genutzt hat, bekommt damit einen Übergangsmonat, der für die Kanzlei exakt so aussieht wie bisher — und kann einen erzeugten Export Zeile für Zeile gegen eine vorhandene Referenzdatei prüfen:

```bash
stripe-jack verify --month 2026-07 --profile compat --against referenz-export.zip
```

Danach ist `strict` der richtige Modus. Die folgenden siebzehn Schalter sind der ganze Unterschied. Sie sind aus sechs Referenzexporten zweier Stripe-Konten abgeleitet, von einem einzelnen Monat bis zu einem vollen Geschäftsjahr.

---

## C1 — `null` als Buchungsschlüssel

**`compat`:** Die Gebührenzeile einer Zahlung enthält im Feld `BU-Schlüssel` die Zeichenkette `null`:

```
0,89;"S";"";;;"";6855;1802;"null";2707;"RE2026XX-0111";…
```

Das entsteht, wenn ein nicht gesetzter Buchungsschlüssel zu Text gemacht wird, statt das Feld leer zu lassen. Eigenständige Gebührenzeilen sind davon nicht betroffen.

**`strict`:** Das Feld bleibt leer, sofern `*_BU_GEBUEHREN` nicht gesetzt ist. DATEV importiert beides, `null` ist aber kein gültiger Buchungsschlüssel.

---

## C2 — Erlöskonto nur aus der Rechnungsadresse

**`compat`:** Das Land kommt ausschließlich aus `invoice.customer_address.country`. Fehlt die Rechnungsadresse, fällt die Rechnung auf das EU-OSS-Konto. Und es zählt nur eine Steuer, die Stripe selbst eingestuft hat (`standard_rated` oder `reduced_rated`) — bei jeder anderen Einstufung geht die Rechnung aufs Klärungskonto, ebenso jeder Umsatz außerhalb der EU. Reverse Charge wird erkannt.

Zwei Folgen sind unangenehm. Rechnungen aus Checkout oder dem Customer Portal tragen häufig nur eine Lieferadresse, und Kartenzahlungen führen das Land ohnehin am Charge: eine Inlandsrechnung mit 19 % Umsatzsteuer landet dann auf dem OSS-Konto und erscheint in der Umsatzsteuervoranmeldung als Umsatz im Bestimmungsland. Und ein von Hand gesetzter Steuersatz meldet `not_available`, sodass eine gewöhnliche deutsche Rechnung mit 19 % auf dem Klärungskonto landet, obwohl an ihr nichts unklar ist.

**`strict`:** Ermittlungskette `customer_address` → `customer_shipping.address` → `charge.billing_details.address`, danach der Entscheidungsbaum aus [booking-rules.md](booking-rules.md#erlöskonto-ermittlung). Der Steuersatz wird aus Betrag und Bemessungsgrundlage gerechnet, gleich wer ihn gesetzt hat. Ist gar kein Land ermittelbar, geht die Rechnung auf das Klärungskonto — nie auf ein geratenes Erlöskonto.

---

## C3 — Eine Beleg-PDF je Buchung statt je Beleg

**`compat`:** Jede Rechnung wird zweimal ins Belegarchiv gelegt, unter zwei GUIDs: einmal für die Rechnungsbuchung, einmal für die Zahlungsbuchung. Bei sieben Zahlungen zu vier Rechnungen enthält `documents.zip` elf statt sieben PDFs.

**`strict`:** Eine PDF je Beleg, beide Buchungen verweisen auf dieselbe GUID. Eine Zahlung, die eine Rechnung aus einem früheren Monat ausgleicht, erhält weiterhin ihre eigene Kopie — dieser Beleg liegt sonst in keinem Archiv des aktuellen Zeitraums.

---

## C4 — Kein `Beleglink` in der Zahlungsdatei

**`compat`:** `EXTF_Stripe_Zahlungen.csv` enthält kein `Beleglink`-Feld, obwohl die zugehörigen PDFs mitgeliefert werden. Die Zuordnung gelingt in DATEV nur über die Belegnummer im `<keywords>`-Eintrag.

**`strict`:** Zahlungsbuchungen mit Rechnungsbezug tragen `BEDI "<guid>"` und sind damit direkt mit ihrem Beleg verknüpft.

---

## C5 — Fälligkeit nicht gefüllt

**`compat`:** Die Spalte `Fälligkeit` bleibt leer, obwohl Stripe für jede Rechnung ein `due_date` liefert.

**`strict`:** `due_date` wird als `DDMM` eingetragen, damit DATEV ein Mahnwesen auf der Forderung aufsetzen kann.

---

## C6 — Gebührenzeilen immer im Soll

**`compat`:** Eine Gebührenzeile wird stets im Soll gebucht, unabhängig vom Vorzeichen des Betrags:

```
0,02;"S";"";;;"";6855;1801;"";2107;"";"";;"Radar (2026-06-01 - 2026-07-20): Radar for Fraud Teams";…
```

Stripe erstattet gelegentlich eine Gebühr — etwa bei einer Abrechnungskorrektur für Radar oder Connect. Eine solche Buchung kommt mit positivem Betrag herein und gehört ins Haben. Wird sie trotzdem ins Soll gebucht, erhöht sie den Gebührenaufwand, statt ihn zu mindern: der Aufwand ist am Ende um den doppelten Erstattungsbetrag zu hoch.

**`strict`:** Das Vorzeichen entscheidet. Eine erstattete Gebühr steht im Haben auf demselben Konto und mindert den Aufwand.

---

## C7 — Erlöse je Produkt-ID statt je Position

**`compat`:** `Income_By_Product.xlsx` fasst alle Positionen einer Produkt-ID zusammen und beschriftet die Zeile mit der Bezeichnung der ersten Position, die im Zeitraum auftaucht.

Stripe schreibt den Preis in die Positionsbezeichnung (`1 × Das Premium-Paket (at €90.00 / month)`). Nutzt ein Produkt mehrere Preise, steht in der Auswertung dann eine Summe über alle Preisvarianten — unter der Bezeichnung genau einer davon. Die Zeile `1 × Das Premium-Paket (at €90.00 / month) · 1.085,00 €` enthält im Beispielmonat auch einen Jahresplan zu 840 €. Die Summe stimmt, die Beschriftung führt in die Irre.

**`strict`:** Gruppiert wird nach Bezeichnung und Produkt-ID. Preisvarianten bleiben getrennt und tragen jeweils ihre eigene Bezeichnung; die Gesamtsumme ist dieselbe.

---

## C8 — Nur bezahlte Rechnungen als Erlös

**`compat`:** In `Income_By_Product.xlsx` zählen ausschließlich Rechnungen mit Status `paid`. Eine festgeschriebene, aber noch offene Rechnung fehlt.

Das ist in sich widersprüchlich: dieselbe Rechnung steht sehr wohl im Buchungsstapel und in der Rechnungsabgrenzung — nur die Produktauswertung lässt sie aus. Die drei Dateien eines Exports sagen dann Unterschiedliches über denselben Monat.

**`strict`:** Jede festgeschriebene Rechnung zählt, unabhängig davon, ob sie bereits bezahlt ist. Das entspricht der Soll-Versteuerung und deckt sich mit den übrigen Dateien des Exports.

---

## C9 — Connect-Transfers fehlen

**`compat`:** Eine Überweisung an ein verbundenes Konto (`transfer`) wird gar nicht gebucht.

Das Geld verlässt das Stripe-Guthaben endgültig. Fehlt die Buchung, ist der Stapel um genau diesen Betrag zu kurz und das Guthabenkonto lässt sich nicht mehr mit Stripe abstimmen — im geprüften Dezember 2025 waren das 124,95 € in einem einzigen Vorgang.

**`strict`:** Gebucht gegen `*_KONTO_TRANSFER`. Ist das Konto nicht gesetzt, geht der Vorgang mit Warnung aufs Klärungskonto — sichtbar statt verschwunden.

---

## C10 — Storno durch Kontentausch

**`compat`:** Eine stornierte Rechnung wird zweimal gebucht: die Rechnung selbst, direkt gefolgt vom Storno zum Datum der Stornierung. Der Storno tauscht `Konto` und `Gegenkonto` und bleibt im Soll:

```
107,10;"S";…;10003;4401;…;1012;"RE2026XX-0148";…;"R.Nr. RE2026XX-0148 - DE - Musterhaus"
107,10;"S";…;4401;10003;…;1112;"RE2026XX-0148";…;"Storno von  R.Nr. RE2026XX-0148 - DE - Musterhaus"
```

Beachte das doppelte Leerzeichen nach „Storno von".

**`strict`:** Gleiches Kontenpaar, `S` wird zu `H`. Das Erlöskonto bleibt damit in der Position, in der DATEV seine Steuerautomatik erwartet, und der Storno erscheint als Erlösminderung — dieselbe Behandlung wie bei einer Gutschrift.

Dass die Rechnung überhaupt gebucht wird, ist in beiden Profilen gleich und beabsichtigt: mit dem Festschreiben ist die Nummer vergeben, und der Nummernkreis muss lückenlos bleiben.

---

## C11 — Erstattungen fehlen

**`compat`:** Rückerstattungen an Kunden werden nicht gebucht.

In den geprüften Referenzdateien taucht keine einzige auf — auch nicht die 445,42 € vom 3. März 2025. Erlös und Stripe-Guthaben sind dadurch beide zu hoch ausgewiesen.

**`strict`:** Die Erstattung kehrt die ursprüngliche Zahlung um.

---

## C12 — Immer das eigene Land im Buchungstext

**`compat`:** Im Buchungstext einer Rechnung steht stets das Land des Mandanten, nie das des Kunden:

```
R.Nr. RE2026XX-0138 - DE - Reinhard Riedler     ← Kunde sitzt in Österreich
R.Nr. RE2026XX-0101 - DE - Thomas Lingg Anstalt ← Kunde sitzt in Liechtenstein
```

Über fünf Referenzdateien hinweg lautet der Ländercode in **allen 155 Rechnungszeilen** `DE`. Wer den Stapel liest, hält jeden Auslandsumsatz für einen Inlandsumsatz — das Erlöskonto sagt zwar etwas anderes, der Text widerspricht ihm aber.

**`strict`:** Das ermittelte Kundenland.

---

## C13 — Abgelaufene Abgrenzungen zusammengefasst

**`compat`:** Endet die Laufzeit einer Rechnung noch innerhalb des Exportzeitraums, zeigt `Stripe_PRAP.xlsx` keine Monatsverteilung mehr, sondern eine einzige Zahl im Rechnungsmonat: den Betrag, der damals abzugrenzen war. `Rest` ist 0.

Das fällt nur bei mehrmonatigen Exporten auf. Bei einem Monatsexport endet die Laufzeit immer erst im Folgemonat, sodass dieser Fall nicht eintritt.

**`strict`:** Die Monatsverteilung bleibt stehen. In einer Jahresübersicht ist damit weiterhin ablesbar, in welchem Monat der Erlös realisiert wurde.

---

## C14 — Erlösauswertung ohne Gutschriften

**`compat`:** `Income_By_Product.xlsx` zählt ausschließlich positive Beträge. Gutschriften fallen heraus, ebenso die negativen Positionen, die Stripe bei einem Tarifwechsel für die nicht genutzte Zeit erzeugt.

Im geprüften Jahr 2024 waren das 415,46 € bei einem einzigen Produkt — die Auswertung weist mehr Erlös aus, als der Buchungsstapel und die Rechnungen hergeben.

**`strict`:** Gutschriften und Minderungen werden abgezogen.

---

## C15 — Gebühr der Sofortauszahlung nicht gebucht

**`compat`:** Bei einer Sofortauszahlung wird nur der Betrag gebucht, der auf dem Bankkonto ankommt. Die Gebühr, die Stripe für die vorzeitige Auszahlung einbehält, erscheint nirgends.

Eine solche Auszahlung meldet Stripe mit `amount` = 507,78 €, `fee` = 5,08 € und `net` = 512,86 €. Aus dem Guthaben gehen 512,86 € ab, auf dem Bankkonto kommen 507,78 € an. Bleibt die Gebühr ungebucht, ist das Guthabenkonto dauerhaft zu hoch.

**`strict`:** Zwei Zeilen — der Auszahlungsbetrag aufs Geldtransitkonto, die Gebühr aufs Gebührenkonto. Beide Seiten stimmen dann.

---

## C16 — Gutschriften fehlen im Stapel

**`compat`:** Gutschriften werden weder gebucht noch ins Belegarchiv gelegt.

Eine Gutschrift mindert eine Forderung, die der Stapel bereits gebucht hat. Fehlt sie, bleibt beim Debitor ein offener Posten stehen, den nie eine Zahlung ausgleicht.

**`strict`:** Gebucht als Umkehr des ursprünglichen Kontenpaars, mit Beleg.

---

## C17 — Zahlungen ohne Rechnungsbezug fehlen

**`compat`:** Lässt sich zu einer Zahlung keine Rechnung finden, wird sie samt Gebührenzeile weggelassen.

Das Geld ist trotzdem im Stripe-Guthaben eingegangen. Ohne die Buchung fehlt es im Stapel, und die Abstimmung geht nicht auf.

**`strict`:** Die Zahlung wird gegen das Klärungskonto gebucht und in den Warnungen genannt — dort lässt sie sich zuordnen.

---

## Nicht schaltbar: was `strict` grundsätzlich anders macht

Drei Punkte sind keine Profilschalter, weil das Altverhalten nachweislich falsch ist und niemand es reproduzieren will:

**Stornierte Rechnungen werden gebucht.** Früher fielen sie ganz heraus, was eine Lücke im Nummernkreis hinterließ.

**Der Startmonat einer Abgrenzung zählt seine echten Tage.** Eine Laufzeit ab dem 25. Februar umfasst 27 Tage, nicht 29 — der Februar kann keine Tage beisteuern, die er nicht hat. Bei allen anderen Monaten ändert sich dadurch nichts.

**Nullbeträge.** Eine Rücklagenbewegung über 0,00 € wird übersprungen; eine Auszahlung über 0,00 € bleibt stehen, weil sie einen tatsächlichen Auszahlungslauf dokumentiert.

## Der Kontenrahmen ist kein Schalter

Ein weiterer Unterschied zu manchem Altbestand betrifft Kopffeld 27, den Sachkontenrahmen. Er gehört nicht zum Profil, sondern kommt aus `*_EXTF_SKR` und muss zu den tatsächlich verwendeten Kontonummern passen. Wenn eine vorhandene Referenzdatei dort `03` führt, obwohl SKR-04-Konten gebucht werden, setzt man für den Vergleich `EXTF_SKR=03` und korrigiert es danach.

Dasselbe gilt für Kopffeld 13, den Beginn des Wirtschaftsjahres. StripeJack setzt ihn aus `*_DATEV_WJ_BEGINN` (`DDMM`) und dem Jahr des Exportzeitraums zusammen. Führt eine Referenzdatei dort ein festes Datum, das nicht zum Zeitraum passt, gibt man für den Vergleich das vollständige Datum an — `*_DATEV_WJ_BEGINN=20250101` wird unverändert übernommen.

## Bezeichnungen

Auch die Felder, die das erzeugende Programm benennen — Kopffeld 17 (Bezeichnung), 18 (Diktatkürzel), 31 (Anwendungsinformation) und die oberste Ebene im Belegarchiv — gehören nicht zum Profil. StripeJack schreibt dort in beiden Profilen seinen eigenen Namen. Wer eine Referenzdatei exakt nachbilden will, setzt sie für den Übergangsmonat selbst:

```dotenv
EXTF_BEZEICHNUNG=…
EXTF_DIKTAT=…
EXTF_ANWENDUNG=…
BEDI_MANDANT=…
```

## Nachvollziehen

Der automatisierte Gegenbeweis liegt in [`test/golden.test.ts`](../test/golden.test.ts): der Test spielt eine aufgezeichnete Stripe-Antwort ab, vergleicht das Ergebnis im `compat`-Profil mit einer Referenzdatei desselben Monats und prüft anschließend, dass `strict` genau um die dokumentierten Punkte davon abweicht. Er läuft ohne Netzwerk.

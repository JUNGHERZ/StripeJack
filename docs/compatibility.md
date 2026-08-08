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

Danach ist `strict` der richtige Modus. Die folgenden fünf Schalter sind der ganze Unterschied.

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

**`compat`:** Das Erlöskonto wird ausschließlich aus `invoice.customer_address.country` abgeleitet. Fehlt die Rechnungsadresse, fällt die Rechnung auf das EU-OSS-Konto.

Das trifft mehr Fälle als man erwartet: Rechnungen aus Checkout oder dem Customer Portal tragen häufig nur eine Lieferadresse, und Kartenzahlungen führen das Land ohnehin am Charge. Eine Inlandsrechnung mit 19 % Umsatzsteuer landet dann auf dem OSS-Konto und erscheint in der Umsatzsteuervoranmeldung als Umsatz im Bestimmungsland.

**`strict`:** Ermittlungskette `customer_address` → `customer_shipping.address` → `charge.billing_details.address`, danach der Entscheidungsbaum aus [booking-rules.md](booking-rules.md#erlöskonto-ermittlung). Ist gar kein Land ermittelbar, geht die Rechnung auf das Klärungskonto — nie auf ein geratenes Erlöskonto.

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

## Der Kontenrahmen ist kein Schalter

Ein weiterer Unterschied zu manchem Altbestand betrifft Kopffeld 27, den Sachkontenrahmen. Er gehört nicht zum Profil, sondern kommt aus `*_EXTF_SKR` und muss zu den tatsächlich verwendeten Kontonummern passen. Wenn eine vorhandene Referenzdatei dort `03` führt, obwohl SKR-04-Konten gebucht werden, setzt man für den Vergleich `EXTF_SKR=03` und korrigiert es danach.

## Bezeichnungen

Auch die Felder, die das erzeugende Programm benennen — Kopffeld 17 (Bezeichnung), 18 (Diktatkürzel), 31 (Anwendungsinformation) und die oberste Ebene im Belegarchiv — gehören nicht zum Profil. StripeJack schreibt dort in beiden Profilen seinen eigenen Namen. Wer eine Referenzdatei exakt nachbilden will, setzt sie für den Übergangsmonat selbst:

```dotenv
EXTF_BEZEICHNUNG=…
EXTF_DIKTAT=…
EXTF_ANWENDUNG=…
BEDI_MANDANT=…
```

## Nachvollziehen

Der automatisierte Gegenbeweis liegt in [`test/golden.test.ts`](../test/golden.test.ts): der Test spielt eine aufgezeichnete Stripe-Antwort ab, vergleicht das Ergebnis im `compat`-Profil mit einer Referenzdatei desselben Monats und prüft anschließend, dass `strict` genau um C1–C5 davon abweicht. Er läuft ohne Netzwerk.

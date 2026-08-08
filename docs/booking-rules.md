# Buchungsregeln

Welcher Stripe-Vorgang auf welchem Konto landet — und warum.

## Grundmodell

Das Stripe-Guthaben wird wie ein Bankkonto geführt (`KONTO_GUTHABEN`, z. B. 1802 in SKR 04). Jeder Buchungssatz hat dieses Konto auf einer Seite:

- Geld **kommt hinein** aus Forderungen gegenüber Kunden (Debitorenkonto).
- Geld **geht hinaus** als Gebühr, als Transfer an ein Connected Account oder — über das Geldtransitkonto — auf das echte Bankkonto.

Das Geldtransitkonto (`KONTO_GELDTRANSIT`, z. B. 1461) überbrückt die Tage zwischen Stripe-Payout und Gutschrift auf dem Bankkonto. Der Bankbuchungssatz der Kanzlei bucht später gegen dasselbe Konto; danach ist es wieder ausgeglichen.

## Zahlungen (`EXTF_Stripe_Zahlungen.csv`)

Quelle sind die Balance-Transactions des Zeitraums, in der Reihenfolge der Stripe-API (neueste zuerst).

| Stripe-Typ | Sätze | Konto | Gegenkonto | Betrag |
|---|---|---|---|---|
| `payout_minimum_balance_hold` / `_release`, `payment_network_reserve_hold` / `_release` | — | übersprungen | | |
| `payout` | 1 | Geldtransit | Guthaben | `abs(net)` |
| `payout_cancel`, `payout_failure` | 1 | Geldtransit | Guthaben | wie oben, aber `H` |
| `payment`, `charge` | 2 | siehe unten | | |
| `payment_refund`, `payment_reversal`, `refund`, `refund_failure`, `payment_failure_refund` | 2 | wie Zahlung, Richtung umgekehrt | | |
| `stripe_fee`, `stripe_fx_fee`, `tax_fee`, `contribution`, `climate_order_*`, `stripe_balance_payment_debit*` | 1 | Gebühren | Guthaben | `abs(net)` |
| `transfer`, `transfer_cancel`, `transfer_failure`, `transfer_refund`, `connect_collection_transfer` | 1 | Transferkonto | Guthaben | `abs(net)` |
| `application_fee`, `application_fee_refund` | 1 | Guthaben | Erlöskonto Application Fees | `abs(net)` |
| `topup`, `topup_reversal` | 1 | Guthaben | Geldtransit | `abs(net)` |
| `adjustment` (Chargeback) | 1 | Klärungskonto | Guthaben | `abs(net)` + Warnung |
| Finanzierung, Reserven, Issuing, `payment_unreconciled` | 1 | Klärungskonto | Guthaben | `abs(net)` + Warnung |
| unbekannter Typ | 1 | Klärungskonto | Guthaben | `abs(net)` + Warnung |

### Warum Hold und Release übersprungen werden

Stripe erzeugt bei konfiguriertem Mindestguthaben zu jedem Payout ein Paar aus Einbehalt und Freigabe. Beide zusammen sind null und bewegen kein Geld nach außen — sie verschieben nur innerhalb des Guthabens. Sie zu buchen produzierte auf einem Konto mit täglicher Auszahlung rund 30 sinnlose Zeilen pro Monat.

### Warum eine Zahlung zwei Sätze erzeugt

Stripe schreibt den Nettobetrag gut, die Rechnung lautet aber über den Bruttobetrag. Würde man nur den Nettobetrag buchen, bliebe auf der Forderung dauerhaft ein Rest in Höhe der Gebühr stehen. Deshalb:

1. **Gebühr:** Gebührenkonto an Guthaben, Betrag `bt.fee` — die **Summe aller** `fee_details`. Der Buchungstext übernimmt die Bezeichnung des ersten Eintrags, weil sie den Verursacher nennt (`Stripe processing fees`, `PayPal fees`). Eine PayPal-Zahlung trägt zwei Gebühren (Durchleitung und Stripe) und wird trotzdem als ein Satz gebucht.
2. **Zahlung:** Guthaben an Debitorenkonto, Betrag brutto.

Beträgt die Gebühr null, entfällt der erste Satz.

### Umkehrungen

Eine Rückerstattung ist kein neues Konto, sondern die Gegenrichtung. StripeJack behält das Kontenpaar bei und dreht nur das Soll-/Haben-Kennzeichen. Das ist wichtig, weil Automatikkonten ihre Steuerautomatik an das Konto knüpfen — würde man Konto und Gegenkonto tauschen, ginge sie verloren.

### Zahlungen ohne Rechnungsbezug

Ohne Rechnung lässt sich nicht sagen, welche Forderung ausgeglichen wird. Solche Zahlungen gehen auf das Klärungskonto, nicht auf einen beliebigen Debitor, und werden im Log und im Manifest als Warnung ausgewiesen.

> **Hinweis zur Stripe-API:** Seit API-Version 2025-10-29 trägt ein Charge kein Feld `invoice`
> mehr. StripeJack löst den Bezug über `invoice_payments` anhand des Payment Intents auf.

## Rechnungen (`EXTF_Stripe_Rechnungen.csv`)

Gebucht werden finalisierte Rechnungen (`open`, `paid`, `uncollectible`). Entwürfe haben keine rechtsgültige Nummer, stornierte Rechnungen sind nie zur Forderung geworden — beide bleiben außen vor.

Buchungssatz: **Debitorenkonto an Erlöskonto, brutto.** Die Steueraufteilung übernimmt die Automatik des Erlöskontos; genau dafür sind Automatikkonten gedacht.

### Erlöskonto-Ermittlung

Die umsatzsteuerliche Behandlung hängt davon ab, wo der Kunde sitzt, ob er eine gültige USt-IdNr. hat und welcher Satz tatsächlich berechnet wurde. Stripe Tax hält alle drei Angaben vor, also wird das Konto abgeleitet statt je Kunde konfiguriert.

1. **Land nicht ermittelbar** → Klärungskonto, mit Warnung. Ermittlungskette: `customer_address.country` → `customer_shipping.address.country` → `charge.billing_details.address.country`.
2. **Inland** (Kundenland = Sitzland des Mandanten):
   - Regelsteuersatz → `ERLOES_REGEL`
   - ermäßigter Satz → `ERLOES_ERMAESSIGT`
   - 0 % ohne erkennbaren Grund → Klärungskonto, mit Warnung
3. **EU-Ausland**:
   - `taxability_reason = reverse_charge`, oder 0 % bei gültiger EU-USt-IdNr. → `ERLOES_REVERSE_CHARGE_EU`
   - Steuer zum **Satz des Bestimmungslands** berechnet → `ERLOES_EU_OSS` (One-Stop-Shop)
   - Steuer zum **inländischen Satz** berechnet → `ERLOES_EU_REGEL` bzw. `ERLOES_EU_ERMAESSIGT`
4. **Drittland** → `ERLOES_DRITTLAND`
5. **Keine Steuerdaten** → `ERLOES_STANDARD`, sofern gesetzt, sonst Klärungskonto mit Warnung

Regel- und ermäßigter Satz werden über die Höhe des tatsächlich berechneten Satzes unterschieden, nicht über feste 19/7 %. Der effektive Satz ergibt sich aus Steuerbetrag geteilt durch Bemessungsgrundlage, damit auch Rechnungen mit gemischten Positionen richtig einsortiert werden. Die EU-Mitgliedsliste und die Regelsteuersätze stehen in [`src/datev/eu.ts`](../src/datev/eu.ts); Nordirland (`XI`) zählt zum EU-Mehrwertsteuergebiet, Großbritannien (`GB`) als Drittland.

Ohne konfiguriertes Zielkonto fällt jeder Zweig auf das Klärungskonto zurück — StripeJack rät nie ein Erlöskonto.

### Gutschriften

Gutschriften mindern den Erlös. Gebucht wird dasselbe Kontenpaar wie bei der Ursprungsrechnung, nur mit `H` statt `S` — auch hier, damit die Steuerautomatik greift. Liegt die Ursprungsrechnung aus einem früheren Zeitraum vor, wird deren Erlöskonto erneut ermittelt; ist sie gar nicht auffindbar, geht die Gutschrift auf das Klärungskonto.

## Fremdwährung

Ein DATEV-Buchungsstapel führt genau eine Währung.

- **Zahlungen** meldet Stripe bereits in der Settlement-Währung des Guthabens. Enthält ein Zeitraum mehrere Settlement-Währungen, bricht der Export mit Exit-Code `3` ab, statt sie still zu vermischen.
- **Rechnungen** in abweichender Währung erhalten zusätzlich `WKZ Umsatz`, `Kurs` (bis sechs Nachkommastellen), `Basisumsatz` und `WKZ Basisumsatz`. Der Kurs stammt aus dem `exchange_rate` der Balance-Transaction, die die Rechnung bezahlt hat — also aus dem Kurs, zu dem das Geld tatsächlich geflossen ist. Für eine unbezahlte Fremdwährungsrechnung gibt es keinen solchen Kurs; der Export bricht dann mit einer klaren Meldung ab, statt einen Kurs zu erfinden.
- Währungen ohne Nachkommastellen (JPY, KRW …) und mit drei Nachkommastellen (KWD, BHD …) werden korrekt skaliert.

## Passive Rechnungsabgrenzung (PRAP)

Eine am 26. Juli für einen Monat abgerechnete Subscription verdient im Juli nur wenige Tage; der Rest gehört in den August. Das Blatt teilt jede wiederkehrende Rechnung auf die betroffenen Monate auf.

Gerechnet wird mit **kaufmännischen 30-Tage-Monaten** (30E/360), nicht mit Kalendertagen:

```
tage_gesamt   = 30 * Laufzeit - 1
Startmonat    = 30 - Starttag
Endmonat      = Endtag - 1
volle Monate  = 30
tagessatz     = round(netto / tage_gesamt, 5)
Monatsbetrag  = round(tagessatz * tage, 5)
Rest          = netto - Betrag des Exportmonats
```

Weil Start- und Endtag identisch sind, ergibt eine Laufzeit von einem Monat immer 29 Tage.

Beispiel aus dem Referenzexport — 149 € netto, Rechnungsdatum 26.07.:

```
tagessatz = round(149 / 29, 5) = 5,13793
Juli   =  4 Tage → 20,55172
August = 25 Tage → 128,44825
Rest   = 149 − 20,55172 = 128,44828
```

Die Differenz zwischen `Rest` (128,44828) und dem Augustwert (128,44825) ist kein Fehler: der Tagessatz wird vor der Multiplikation gerundet. Diese Rundung ist Teil des Verfahrens und bewusst so nachgebildet, damit die Zahlen zu bestehenden Abgrenzungsübersichten passen.

Die Laufzeit ergibt sich aus dem Abrechnungsintervall des Preises (`month` × Anzahl, `year` × 12). Positionen ohne wiederkehrenden Preis werden nicht abgegrenzt.

## Klärungskonto

Alles, was StripeJack nicht sicher zuordnen kann, geht auf das Klärungskonto und erzeugt eine Warnung — im Log, in der E-Mail und im Manifest. Ein sichtbarer Posten auf 1370, den die Kanzlei umbucht, ist deutlich billiger als eine plausibel aussehende Fehlbuchung auf einem Erlöskonto.

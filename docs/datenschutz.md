# Datenschutz und Betrieb in der eigenen Infrastruktur

StripeJack ist ein Kommandozeilenwerkzeug, das auf der eigenen Maschine läuft. Es gibt keinen Dienst dahinter, kein Konto, keine Registrierung und keinen Server des Herausgebers, der irgendetwas zu sehen bekäme.

Dieser Text beschreibt, was das praktisch bedeutet. Er ist keine Rechtsberatung — die datenschutzrechtliche Bewertung des eigenen Einsatzes bleibt Sache des Verantwortlichen und ggf. seines Datenschutzbeauftragten.

## Wer die Daten sieht

Ein Export enthält personenbezogene Daten: Namen, Anschriften und E-Mail-Adressen von Kundinnen und Kunden, Rechnungsbeträge, Zahlungszeitpunkte und die Rechnungs-PDFs.

Beim Einsatz von StripeJack sind daran beteiligt:

| Beteiligter | Rolle |
|---|---|
| Das eigene Unternehmen | Verantwortlicher |
| Stripe | Zahlungsdienstleister, ohnehin schon im Besitz der Daten |
| Die Steuerkanzlei bzw. DATEV | Empfänger des Exports, wie bei jeder anderen Buchhaltungsübergabe |

**Kein weiterer Anbieter kommt hinzu.** Das ist der Unterschied zu einem gehosteten Dienst für denselben Zweck: dort fließen dieselben Zahlungs- und Kundendaten zusätzlich über die Systeme eines Dritten, für den ein Auftragsverarbeitungsvertrag nach Art. 28 DSGVO zu schließen, ein Verarbeitungsverzeichnis zu führen und der Serverstandort zu bewerten ist.

Für StripeJack entfällt das, weil es keine Auftragsverarbeitung gibt. Die Software ist ein Werkzeug, kein Dienst — vergleichbar mit einem Tabellenkalkulationsprogramm, das lokal Buchungen aufbereitet.

Vollständigkeitshalber, weil es sonst wie eine Auslassung wirkte: Die Jungherz GmbH betreibt mit [StripeJack Cloud](https://stripe-jack.cloud/) selbst eine gehostete Fassung dieses Kerns. Dort trifft alles zu, was oben über einen gehosteten Dienst steht — deshalb gehört dort der Vertrag nach Art. 28 DSGVO zum Angebot und ist im Preis enthalten. Welcher Weg der richtige ist, hängt daran, wer Betrieb und Datenhaltung verantworten will; dieses Dokument beschreibt den Weg, bei dem die Antwort „ich selbst" lautet.

## Wohin Daten gehen

StripeJack baut genau zwei Arten von Verbindungen auf, beide vom eigenen Rechner aus:

1. **Zur Stripe-API** (`api.stripe.com`), um Transaktionen, Rechnungen und Belege zu lesen. Ausschließlich lesend, mit einem eingeschränkten Schlüssel (siehe [configuration.md](configuration.md#stripe-schlüssel-und-minimale-rechte)).
2. **Zum eigenen SMTP-Server**, aber nur wenn der Versand ausdrücklich eingeschaltet wurde (`MAIL_ENABLED=true`). Standardmäßig ist er aus.

Es gibt keine Telemetrie, keine Nutzungsstatistik, keinen Update-Check und keinen Aufruf irgendeiner anderen Adresse. Das lässt sich prüfen: der Quelltext ist offen, und die einzigen ausgehenden Aufrufe stehen in [`src/stripe/`](../src/stripe/) und [`src/output/mailer.ts`](../src/output/mailer.ts).

## Wo Daten liegen

- Das fertige Archiv und das Manifest im Ausgabeverzeichnis (`EXPORT_OUT_DIR`, Standard `./out`).
- Sonst nichts. Es gibt keine Datenbank, keinen Cache und kein Zwischenverzeichnis; Belege werden im Arbeitsspeicher gehalten und direkt ins Archiv geschrieben.

Damit liegt die Aufbewahrung vollständig in eigener Hand. Für die Aufbewahrungsfrist nach § 147 AO gelten die Buchhaltungsdaten in DATEV; die erzeugten Archive sind Zwischenergebnisse und können nach dem Upload gelöscht werden.

Praktische Hinweise:

- Ausgabeverzeichnis auf ein Laufwerk legen, das ohnehin gesichert und verschlüsselt ist.
- Zugriff auf das Verzeichnis auf den Personenkreis beschränken, der auch sonst Buchhaltungsunterlagen sieht.
- Alte Archive löschen, wenn sie in DATEV eingespielt sind — sie enthalten dieselben Belege ein zweites Mal.

## Versand an die Kanzlei

Der E-Mail-Versand ist bewusst abschaltbar und standardmäßig aus. Wird er genutzt, verlässt ein Archiv mit personenbezogenen Daten das Haus über den konfigurierten SMTP-Server. Zu bedenken:

- Der eigene oder ein vertraglich gebundener Mailserver ist einem beliebigen Freemail-Konto vorzuziehen.
- Transportverschlüsselung ist Pflicht: Port 465 (implizites TLS) oder 587 mit STARTTLS. StripeJack wählt das anhand des Ports automatisch.
- Wenn die Kanzlei ein Mandantenportal oder DATEV Unternehmen online anbietet, ist der Upload dorthin meist der sauberere Weg als E-Mail. Dann `MAIL_ENABLED=false` lassen und die Datei aus dem Ausgabeverzeichnis hochladen.

## Betrieb im eigenen Netz

Für den unbeaufsichtigten Betrieb genügt eine Maschine mit Node.js und ausgehendem HTTPS zu `api.stripe.com`. Ein eingehender Port wird nicht gebraucht — StripeJack nimmt keine Verbindungen an.

Bewährt hat sich:

- ein eigener Systembenutzer ohne weitere Rechte,
- die `.env` mit Dateirechten `600` diesem Benutzer zugeordnet (`stripe-jack init` legt sie so an),
- Ausführung über systemd-Timer oder Cron, siehe [cron.md](cron.md),
- ein eingeschränkter Stripe-Schlüssel je Mandant, damit einer zurückgezogen werden kann, ohne die anderen zu treffen.

Container sind ebenfalls unproblematisch: das Werkzeug ist zustandslos, der Schlüssel kommt aus der Umgebung, und das Ausgabeverzeichnis wird als Volume eingehängt.

## Auskunft und Löschung

Kommt ein Auskunfts- oder Löschersuchen nach Art. 15 bzw. 17 DSGVO, betrifft es die Daten in Stripe und in der Buchhaltung — nicht StripeJack, das nichts eigenständig speichert. Zu beachten ist, dass Rechnungsdaten regelmäßig handels- und steuerrechtlichen Aufbewahrungspflichten unterliegen und deshalb nicht gelöscht werden dürfen, solange diese laufen.

Erzeugte Archive im Ausgabeverzeichnis sind Kopien und sollten bei einem solchen Ersuchen mitbedacht werden.

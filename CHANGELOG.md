# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0] - 2026-08-09

Verified against a second Stripe account and its reference export. Every finding below came out of that comparison, which now reports no differences for either account.

### Fixed

- PRAP sheet: a value with fewer than five decimals is padded rather than trimmed (`83,79310`, not `83,7931`), and months outside an invoice's term carry a zero instead of an empty cell. Both match the reference format; only whole numbers stay without decimals.
- `src/reports/income-by-product.ts` carried two raw NUL bytes as key separators instead of the escape sequence. They worked at runtime but made the file binary to some tooling.

### Added

- `*_DATEV_WJ_BEGINN` accepts a full `YYYYMMDD` alongside `DDMM`. `DDMM` still pairs with the year of the exported period; a full date is written to header field 13 unchanged, which is needed when a reference export pins its fiscal year.
- C6: a refunded fee (Stripe credits one back as a positive amount) is booked to the credit side of the fee account under `strict`, lowering the expense. `compat` debits it like any other fee, which raises the expense by twice the refund.
- C7: `Income_By_Product.xlsx` groups by description and product id under `strict`, keeping price variants of one product apart. `compat` groups by product id alone and labels the row with the first description it sees.
- C8: an invoice that is finalised but unpaid counts as income under `strict`, matching the booking batch and the deferral sheet. `compat` counts only paid invoices.

## [1.0.0] - 2026-08-08

First public release.

### Added

- DATEV EXTF export (format 700, version 12) of Stripe balance transactions and invoices.
- BEDI document archive: invoice PDFs plus a `document.xml` index, linked from the booking records through `Beleglink`.
- Deferred-revenue report (PRAP) using commercial 30-day months.
- Income-by-product report with weekly, monthly and yearly aggregation.
- Revenue-account decision tree covering domestic standard and reduced rates, intra-community reverse charge, One-Stop-Shop, and third countries. Anything unclassifiable goes to the suspense account with a warning.
- Full balance-transaction type matrix including refunds, disputes, Connect transfers, application fees and top-ups; unknown types are booked to the suspense account rather than dropped.
- Credit notes, booked as a reversal of the original account pair.
- Foreign-currency invoices with `WKZ Umsatz`, `Kurs` and `Basisumsatz`.
- Multi-account support through prefixed environment variables.
- Optional SMTP delivery of the finished archive, separated from producing it.
- `verify` command for a field-by-field comparison against a reference archive.
- Per-run manifest with counts, totals and SHA-256 checksums.
- Locking, idempotent output, structured logging with secret redaction, and documented exit codes for unattended runs.
- `compat` profile following the conventions of older export tools, for a seamless switch-over month. See `docs/compatibility.md`.
- Project website at https://stripe-jack.jungherz.com, in German and English.
- `stripe-jack init` for a guided setup: asks for the values that cannot be guessed, defaults the rest from the chosen chart of accounts (SKR 03 or 04), and validates before writing.

[Unreleased]: https://github.com/JUNGHERZ/StripeJack/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/JUNGHERZ/StripeJack/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/JUNGHERZ/StripeJack/releases/tag/v1.0.0

# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Project website at https://stripe-jack.jungherz.com, in German and English, deployed from `site/` to GitHub Pages.

## [0.1.0] - 2026-08-08

Initial release.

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
- `stripe-jack init` for a guided setup: asks for the values that cannot be guessed, defaults the rest from the chosen chart of accounts (SKR 03 or 04), and validates before writing.

[Unreleased]: https://github.com/JUNGHERZ/StripeJack/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/JUNGHERZ/StripeJack/releases/tag/v0.1.0

# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.0] - 2026-12-01

A dependency release. The command line, the files it writes and the exit codes are unchanged. Installed on its own, the package now reports no known advisory: `npm audit --omit=dev` finds none, down from nine (one high, eight moderate), and an installation pulls in 27 packages instead of 274.

### Security

- `nodemailer` raised to 10.x (`^10.6.2`). This clears the remaining advisories in its address parser and SMTP client: quadratic-time parsing that a crafted address, a large folded header or a hostile server could turn into a denial of service; comments, quoted strings and `;` or `>` characters that ended an address early and turned display text into a recipient; and a process-wide DNS cache that reused the TLS server name across transports. Version 10 is a TypeScript rewrite whose only breaking change is requiring Node.js 20, which StripeJack already did. It ships its own type definitions, so `@types/nodemailer` is gone.
- `archiver` replaced by `fflate`. Through `archiver-utils`, `glob` and `minimatch`, archiver carried two advisories that archiver 8 does not clear either: it still pins a `readdir-glob` that requires `minimatch` 10, and only 11.0.1 is fixed. fflate has no dependencies and builds an archive from buffers, which is all StripeJack ever did with archiver.
- `exceljs` replaced by a writer and reader for the two spreadsheets (`src/output/xlsx.ts`). exceljs has seen no release since 2023 and pins `uuid` 8, so the advisory accepted in 1.1.2 could never have been fixed. Both reports are plain tables of text and numbers; writing one takes a handful of short XML parts.
- Lower bounds raised to the fixed releases, so an existing lockfile cannot hold on to an affected version: `adm-zip` `^0.6.1` (decompression limits, symlinks and permission bits on extraction, duplicate entry names) and `zod` `^4.6.6` (memory use when validating oversized collections).

### Changed

- The spreadsheets keep their sheets, rows, cell values and cell types: text in the shared-string table, numbers as plain values, as before. This was checked with exceljs itself, which reads the new files exactly as it read the old ones, on the October 2026 exports of both production accounts in both profiles. `verify` reads every workbook as before, the predecessor's own reference files included; all six reference comparisons produce the same result as with 1.1.2. What changed is what nobody reads: the files no longer carry an Office theme or claim to have been made by "Microsoft Excel", and they are about half the size.
- ZIP archives record each entry's size and checksum in its local header instead of a trailing data descriptor — the most widely readable form of the format.

### Development

- vitest 4, which no longer uses `tinypool`, the worker pool behind a critical advisory in vitest 3. vitest 5 would have dropped Node.js 20. Also typescript-eslint 8.74 and vite 7.3.8, the latter pinned on purpose.
- npm 10 cannot resolve this dependency tree from scratch, because of a bug in its handling of optional peer dependencies. `npm ci` and `npm install` against the lockfile work; changing dependencies needs npm 11. See `CONTRIBUTING.md`.

## [1.1.2] - 2026-08-09

### Security

- `nodemailer` raised to 9.x, clearing six advisories rated high — among them SMTP command injection through the transport name and through `envelope.size`, CRLF injection in `List-*` headers, and missing TLS certificate validation when fetching an OAuth2 token. None was reachable the way StripeJack calls the library, which only ever passes values from the configuration, but shipping them was unnecessary.
- CI now runs `npm audit --audit-level=high`, so the next such advisory surfaces on its own.

One moderate advisory remains and is accepted: `exceljs` depends on `uuid` 8, whose v3/v5/v6 generators miss a bounds check when the caller supplies a buffer. `exceljs` calls `uuid.v4()` without one, so the code path cannot be reached. There is no newer `exceljs`.

## [1.1.1] - 2026-08-09

### Added

- `MAIL_SMTP_REQUIRE_TLS`, default `true`. On a port that opens unencrypted, StripeJack now insists on the STARTTLS upgrade. Without it a server that does not offer STARTTLS would have received the credentials and the export in the clear. Turn it off only for a relay on the same machine.
- Two accounts configured with the same Stripe key are refused. That mistake is otherwise silent: the export succeeds and books one Stripe account's transactions onto the other's ledger accounts, under the other's file name.

### Changed

- The documentation now names Stripe's permission template for read-only accounting access as the quickest way to create a restricted key, and calls out the one permission it does not cover — `accounts_kyc_basic_read`, which carries the merchant's country and therefore every revenue account. Verified on two production accounts: a restricted key produces a byte-identical export.

## [1.1.0] - 2026-08-09

Derived from six reference archives across two Stripe accounts — single months, ten months and a full financial year. Four of the six now reproduce exactly; the remainder is described at the end.

### Fixed

- The first month of a deferral counts the days its calendar month actually has, capped at 30. A term starting 25 February spans 27 days, not 29, and the daily rate follows from that. No other month is affected.
- An instant payout is split into two records: the amount reaching the bank goes to money-in-transit, the fee Stripe keeps goes to the fee account. Booking `net` against money-in-transit carried the fee into an account that has to reconcile against the bank statement.
- A voided invoice is booked and immediately reversed instead of being dropped, so the invoice number sequence stays gapless. It stays out of the deferral sheet and the income report, having earned nothing.
- `advance` and `advance_funding` records belonging to a payout are skipped: they move the same money from pending to available and back, and only the payout is a real movement. Stripe Capital financing uses the same two types but a different source object and still goes to the suspense account with a warning.
- A reserve hold and its release, which Stripe reports as adjustments over 0,00, no longer produce a booking and a warning.
- The deferral sheet formats its columns as the reference does: `Netto` drops trailing zeros while an amount keeps five decimals, so one row can read `29` next to `29,00000`. Months outside a term carry a plain zero, the invoice month is listed even when it earns nothing.
- `sanitize()` no longer collapses runs of spaces. They occur inside customer names, and collapsing them changed what the document said.
- Income rows are sorted by product name, so the same product reads the same from one month to the next.
- `src/reports/income-by-product.ts` carried two raw NUL bytes as key separators instead of the escape sequence. They worked at runtime but made the file binary to some tooling.

### Added

- `*_DATEV_WJ_BEGINN` accepts a full `YYYYMMDD` alongside `DDMM`. `DDMM` still pairs with the year of the exported period; a full date reaches header field 13 unchanged, which is needed when a reference export pins its fiscal year.
- `verify` accepts `--from` / `--to`. A reference archive does not always cover the period its file name suggests — read fields 15 and 16 of its header line.
- Twelve further compatibility switches, C6 to C17, each documented with what it costs to get it wrong: every payment written on the debit side whichever way the money moved, income aggregated by product id, income counting only paid invoices, Connect transfers omitted, reversals by swapping accounts instead of flipping Soll/Haben, refunds omitted, the merchant's own country in every posting text, closed deferrals collapsed to a single figure, income ignoring credits, unbooked instant-payout fees, credit notes omitted, and payments without an invoice dropped. See `docs/compatibility.md`.
- The compatibility revenue-account path now models the predecessor properly: it recognises reverse charge, and it requires a tax rate Stripe classified itself — a manually applied rate reports `not_available` and lands on the suspense account, as does any sale outside the EU.

### Known deviations

Two of the six archives still differ, both year-to-date exports and both only in the deferral sheet and the income report. The predecessor derives the term of a deferral from the service period of the first invoice line and truncates the net amount to whole euros; StripeJack uses the billing interval and the exact amount. It shows on invoices with a plan change or a proration — four rows in a full year of 2024 data. The booking batches and the document archives match.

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

[Unreleased]: https://github.com/JUNGHERZ/StripeJack/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/JUNGHERZ/StripeJack/compare/v1.1.2...v1.2.0
[1.1.2]: https://github.com/JUNGHERZ/StripeJack/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/JUNGHERZ/StripeJack/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/JUNGHERZ/StripeJack/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/JUNGHERZ/StripeJack/releases/tag/v1.0.0

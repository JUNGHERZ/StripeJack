---
name: stripe-jack
description: Export Stripe transactions to DATEV — EXTF booking batches, BEDI document archives, deferred revenue (PRAP) and income-by-product reports. Use when the user mentions DATEV, EXTF, Buchungsstapel, BEDI, SKR 03/04, Buchhaltungsexport, a tax advisor ("Kanzlei", "Steuerberater"), or asks to get Stripe data into German accounting.
---

# StripeJack

CLI that turns a Stripe account into a DATEV upload package for a given period. Runs locally; no service behind it.

## When to reach for it

The user wants Stripe revenue in German bookkeeping: a monthly export for the tax firm, an EXTF `Buchungsstapel`, invoice PDFs as `Belege`, or a deferred-revenue schedule for subscriptions.

## First: is it configured?

Always start here. Everything else fails confusingly without a `.env`.

```bash
stripe-jack accounts
```

- **Prints the resolved configuration** → it is set up. Continue with the task.
- **Fails, or there is no `.env`** → set it up first, using one of the two routes below.

### Route A — let the CLI ask (preferred when the user has a terminal)

```bash
stripe-jack init
```

It asks for the values that cannot be guessed, defaults every account number from the chosen chart of accounts, validates the result and writes `.env` with mode `600`. Ask the user to run it themselves: it prompts for a live Stripe key, which should not pass through a transcript.

### Route B — collect the values in conversation

Use this when the user would rather answer in chat, or when `init` is not practical. Ask for the items below, **one topic at a time**, and write the `.env` yourself. Take [`.env.example`](.env.example) as the template.

1. **Stripe secret key** — must start with `sk_live_`, `sk_test_`, `rk_live_` or `rk_test_`. Recommend a restricted key; see *Minimal permissions* below. If the user pastes a live key into the chat, say plainly that it is now in the transcript and should be rolled in the Stripe dashboard once setup works.
2. **Chart of accounts** — SKR 03 or SKR 04. This decides every default that follows.
3. **DATEV master data** — Beraternummer (up to 7 digits) and Mandantennummer (up to 5 digits). Both come from the letter of the tax firm.
4. **Core accounts** — offer the conventional defaults and let the user correct them:

   | Purpose | SKR 04 | SKR 03 |
   |---|---|---|
   | `KONTO_DEBITOR` (receivables) | 10004 | 10004 |
   | `KONTO_GEBUEHREN` (Stripe/PSP fees) | 6855 | 4970 |
   | `KONTO_GELDTRANSIT` (money in transit) | 1461 | 1361 |
   | `KONTO_GUTHABEN` (the Stripe balance) | 1810 | 1210 |
   | `KONTO_KLAERUNG` (suspense) | 1370 | 1590 |
   | `ERLOES_REGEL` (standard rate) | 4400 | 8400 |
   | `ERLOES_ERMAESSIGT` (reduced rate) | 4300 | 8300 |

   `KONTO_DEBITOR` **must** be between 10000 and 69999 — outside that range DATEV books it as a general-ledger account and every payment silently loses its customer. Reject anything else and ask again.
5. **Cross-border sales?** Only if the user sells outside Germany, ask for `ERLOES_REVERSE_CHARGE_EU`, `ERLOES_DRITTLAND`, `ERLOES_EU_REGEL`, `ERLOES_EU_ERMAESSIGT`, `ERLOES_EU_OSS` (SKR 04: 4336 / 4338 / 4316 / 4311 / 4331; SKR 03: 8336 / 8338 / 8316 / 8311 / 8331). Otherwise leave them out — an unconfigured branch falls back to the suspense account with a warning, which is the safe outcome.
6. **Stripe Connect?** Only if the user runs a platform with connected accounts: `KONTO_TRANSFER`, `ERLOES_APPLICATION_FEES`.
7. **Mail delivery?** Off by default. If wanted: `MAIL_ENABLED=true`, `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT`, `MAIL_FROM`, `MAIL_TO`, and credentials if the server needs them.

Then confirm with `stripe-jack accounts`. Where a value is unclear, ask the user to check it against the letter from their tax firm before the first real export. When something is genuinely unknown, prefer the suspense account over a guess — a visible item someone reclassifies costs far less than a plausible-looking wrong booking.

## Commands

```bash
stripe-jack init                                     # guided setup, writes .env
stripe-jack accounts                                 # show the resolved configuration
stripe-jack export                                   # last completed month, all accounts
stripe-jack export --month 2026-07
stripe-jack export --from 2026-07-01 --to 2026-07-31
stripe-jack export --account shop --out ./exports --no-mail
stripe-jack export --month 2026-07 --dry-run         # report only, write nothing
stripe-jack export --month 2026-07 --force           # replace an existing export
stripe-jack verify --month 2026-07 --against old-export.zip
stripe-jack verify --from 2025-01-01 --to 2025-10-31 --against old-export.zip
```

Exit codes: `0` ok · `1` config · `2` Stripe/network · `3` data · `4` mail (archive is still on disk) · `5` lock held.

## Output

A ZIP per account and period containing two EXTF CSVs (payments, invoices), two XLSX reports (PRAP deferral, income by product) and `documents.zip` with the invoice PDFs and a BEDI `document.xml`. Next to it, a `*.manifest.json` with counts, totals and SHA-256 checksums.

## After a run

Read the warnings. They name bookings that went to the suspense account — an unclassifiable transaction type, a payment with no invoice, a sale whose VAT treatment could not be determined. Those are what the user should look at, and they are repeated in the manifest.

Quote the manifest's figures when reporting what was exported rather than re-deriving them.

## Minimal permissions

The tool only ever reads, so a restricted key (`rk_live_…`) is enough.

The quickest route is Stripe's own permission template for read-only accounting access — in the German dashboard **„Berichterstattung, Analysen und Buchhaltung"**. It covers everything the tool calls except one permission, which sits under the account settings rather than under reporting:

> **Basic Business Contact Information** → Read (`accounts_kyc_basic_read`)

That one is not optional: it is how the merchant's country is read, and the country decides every revenue account. Without it the export fails on the first call.

Set individually instead, the full set is read access to: Balance transactions · Charges · Payouts · Refunds · Customers · Invoices · Credit notes · Prices · Account. With Stripe Connect additionally Transfers and Application fees.

No write access, and no access to payment intents, subscriptions, disputes, Radar or webhooks. Verify with `stripe-jack export --month <YYYY-MM> --dry-run`: a missing permission is named by Stripe in the error, together with a link to the key's edit page.

## Things worth telling the user

- Everything is derived in **UTC**, deliberately. Local time would move bookings across month boundaries and break reconciliation with Stripe.
- Mailing is off by default and separate from producing the archive, so a failing SMTP server never costs an export.
- Multiple Stripe accounts: set `STRIPE_ACCOUNTS=main,shop` and prefix every variable with `MAIN_` / `SHOP_`.
- Migrating from another export tool: run the switch-over month with `--profile compat`, compare against the old file with `verify`, then move to `strict`.
- A reference archive does not always cover the period its file name suggests. Read `Datum von` and `Datum bis` — fields 15 and 16 of the first header line — and pass that range to `verify` with `--from` and `--to`.
- No data leaves the machine except to Stripe and, if enabled, the user's own SMTP server. No third-party processor is involved.

## Documentation

`docs/datev-format.md`, `docs/booking-rules.md`, `docs/compatibility.md`, `docs/configuration.md`, `docs/cron.md`, `docs/multi-account.md`, `docs/datenschutz.md` — all in German, matching the domain.

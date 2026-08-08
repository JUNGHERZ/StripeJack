# Contributing

Thanks for taking the time.

## Getting started

```bash
git clone https://github.com/JUNGHERZ/StripeJack.git
cd StripeJack
npm install
npm test
```

The test suite runs offline — no Stripe key needed.

## Before opening a pull request

```bash
npm run typecheck
npm run lint
npm test
```

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) and are written in English: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`.

## Things to know

- **Never commit customer data or keys.** `.env`, `out/`, `*.zip` and `test/fixtures/real/` are gitignored for that reason. Regenerate the committed fixture with `scripts/anonymize-fixture.ts`; it replaces identifying strings with same-length pseudonyms.
- **The format is not negotiable.** Column order, quoting and the 60-character truncation of `Buchungstext` come from a real, DATEV-accepted export. Changing them breaks the golden-master test, which is the point of that test.
- **Booking changes need a rationale.** A pull request that moves a transaction type to a different account should say which German accounting rule it follows. When in doubt, the suspense account with a warning is the right answer — a visible item someone reclassifies costs far less than a plausible-looking wrong booking.
- **Documentation.** `README.md` is English, `README.de.md` is German, and both must stay in sync including their anchors. Everything under `docs/` is German, because the domain is.

## Reporting a bug in the output

The most useful report contains the manifest next to the archive (`*.manifest.json`) with counts and totals, the profile used, and what you expected DATEV to do instead. Please redact customer names before attaching anything.

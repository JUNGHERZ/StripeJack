import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';
import { redact } from '../../src/util/logger.js';

const BASE = {
  STRIPE_API_SEC_KEY: 'sk_live_abcdefghijklmnop',
  DATEV_BERATER: '1234567',
  DATEV_MANDANT: '54321',
  KONTO_DEBITOR: '10004',
  KONTO_GEBUEHREN: '6855',
  KONTO_GELDTRANSIT: '1461',
  KONTO_GUTHABEN: '1802',
  KONTO_KLAERUNG: '1370',
  ERLOES_REGEL: '4402',
};

function prefixed(prefix: string, values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [`${prefix}${key}`, value]));
}

describe('single account', () => {
  it('reads unprefixed variables when STRIPE_ACCOUNTS is unset', () => {
    const config = loadConfig({ env: { ...BASE } });
    expect(config.accounts).toHaveLength(1);
    expect(config.accounts[0]?.name).toBe('default');
    expect(config.accounts[0]?.accounts.debitor).toBe('10004');
  });
});

describe('multiple accounts', () => {
  const env = {
    STRIPE_ACCOUNTS: 'main, shop',
    ...prefixed('MAIN_', BASE),
    ...prefixed('SHOP_', {
      ...BASE,
      KONTO_DEBITOR: '10005',
      DATEV_MANDANT: '40921',
      STRIPE_API_SEC_KEY: 'sk_test_second_account',
    }),
  };

  it('resolves one configuration per prefix', () => {
    const config = loadConfig({ env });
    expect(config.accounts.map((account) => account.name)).toEqual(['main', 'shop']);
    expect(config.accounts[1]?.accounts.debitor).toBe('10005');
  });

  it('can be narrowed to one account', () => {
    expect(loadConfig({ env, account: 'shop' }).accounts).toHaveLength(1);
    expect(() => loadConfig({ env, account: 'nope' })).toThrow(ConfigError);
  });

  it('refuses two accounts sharing one key', () => {
    // Left unchecked this exports one Stripe account onto the other's ledger accounts,
    // and nothing about the result looks wrong.
    const shared = { ...env, ...prefixed('SHOP_', { ...BASE, KONTO_DEBITOR: '10005' }) };
    expect(() => loadConfig({ env: shared })).toThrow(/same Stripe key/);
  });
});

describe('validation', () => {
  it('names the missing variable', () => {
    const { KONTO_DEBITOR: _omitted, ...withoutDebtor } = BASE;
    expect(() => loadConfig({ env: withoutDebtor })).toThrow(/KONTO_DEBITOR/);
  });

  it('rejects a receivable account outside the debtor range', () => {
    // 4402 is a revenue account; DATEV would treat it as a general-ledger posting and the
    // payment would lose its customer.
    expect(() => loadConfig({ env: { ...BASE, KONTO_DEBITOR: '4402' } })).toThrow(/10000 and 69999/);
  });

  it('rejects something that is not a Stripe secret key', () => {
    expect(() => loadConfig({ env: { ...BASE, STRIPE_API_SEC_KEY: 'pk_live_x' } })).toThrow(/secret key/);
  });

  it('rejects an unknown profile', () => {
    expect(() => loadConfig({ env: { ...BASE, EXPORT_PROFILE: 'lenient' } })).toThrow(ConfigError);
  });

  it('refuses to enable mail without a server', () => {
    expect(() => loadConfig({ env: { ...BASE, MAIL_ENABLED: 'true' } })).toThrow(/MAIL_SMTP_HOST/);
  });

  it('lets --no-mail win over the environment', () => {
    const env = { ...BASE, MAIL_ENABLED: 'true', MAIL_SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@b.c' };
    expect(loadConfig({ env }).mail.enabled).toBe(true);
    expect(loadConfig({ env, noMail: true }).mail.enabled).toBe(false);
  });
});

describe('profiles', () => {
  it('selects the behavioural switches', () => {
    expect(loadConfig({ env: BASE }).quirks.nullBuKeyOnFeeRows).toBe(false);
    expect(loadConfig({ env: BASE, profile: 'compat' }).quirks.nullBuKeyOnFeeRows).toBe(true);
  });

  it('brands the export the same way in both profiles', () => {
    // Matching an existing reference export means matching its labels too, but those
    // belong to whoever produced it — they are configured, not shipped as a profile.
    for (const profile of ['strict', 'compat'] as const) {
      expect(loadConfig({ env: BASE, profile }).accounts[0]?.datev).toMatchObject({
        anwendung: 'StripeJack',
        bezeichnung: 'StripeJack Stripe to DATEV',
        skr: '04',
      });
    }
  });

  it('lets an explicit setting override the default branding', () => {
    const config = loadConfig({
      env: { ...BASE, EXTF_SKR: '03', EXTF_ANWENDUNG: 'OtherTool', EXTF_DIKTAT: 'OT' },
    });
    expect(config.accounts[0]?.datev).toMatchObject({
      skr: '03',
      anwendung: 'OtherTool',
      diktat: 'OT',
    });
  });
});

describe('secret redaction', () => {
  it('masks keys wherever they appear', () => {
    expect(redact({ apiKey: 'sk_live_abcdefghijklmnop' }).apiKey).toBe('sk_live_***');
    expect(redact({ message: 'failed for sk_live_abcdefghijklmnop today' }).message).toBe(
      'failed for sk_live_*** today',
    );
    expect(redact({ nested: { password: 'hunter2' } }).nested.password).toBe('***');
  });
});

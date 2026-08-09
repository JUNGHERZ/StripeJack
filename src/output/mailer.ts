/**
 * Sends a finished export to the tax firm.
 *
 * Sending is deliberately separate from producing: the ZIP is always on disk before the
 * first byte goes out, so a failing SMTP server never costs you the export.
 */

import { createTransport } from 'nodemailer';
import type { AccountConfig, MailConfig } from '../config/types.js';
import type { Logger } from '../util/logger.js';

export interface MailInput {
  mail: MailConfig;
  account: AccountConfig;
  /** Period label used in the subject, e.g. `2026-07`. */
  month: string;
  fileName: string;
  zip: Buffer;
  /** Lines shown in the body — counts, totals, warnings. */
  summary: string[];
  dryRun: boolean;
  log: Logger;
}

export class MailError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MailError';
  }
}

/** Returns `true` when a mail was sent, `false` when sending was skipped. */
export async function sendExport(input: MailInput): Promise<boolean> {
  const { mail, account, month, fileName, zip, summary, dryRun, log } = input;

  if (!mail.enabled) return false;
  if (account.mailTo.length === 0) {
    log.warn('Mailing is enabled but no recipient is configured for this account', {
      account: account.name,
    });
    return false;
  }

  const subject = mail.subjectTemplate
    .replaceAll('{account}', account.name)
    .replaceAll('{month}', month);

  if (dryRun) {
    log.info('Dry run — mail not sent', { to: account.mailTo.join(', '), subject, attachment: fileName });
    return false;
  }

  const transport = createTransport({
    host: mail.host,
    port: mail.port,
    secure: mail.secure,
    // On 587 or 2525 the session opens unencrypted and upgrades. Demanding the upgrade
    // means a server that cannot do it gets an error, not the credentials in plain text.
    requireTLS: !mail.secure && mail.requireTls,
    auth: mail.user ? { user: mail.user, pass: mail.pass ?? '' } : undefined,
  });

  try {
    await transport.sendMail({
      from: mail.from,
      to: account.mailTo,
      subject,
      text: [`DATEV-Export ${month} (${account.name})`, '', ...summary].join('\n'),
      attachments: [{ filename: fileName, content: zip }],
    });
  } catch (error) {
    throw new MailError(`Sending the export mail failed: ${(error as Error).message}`, { cause: error });
  } finally {
    transport.close();
  }

  log.info('Export mailed', { to: account.mailTo.join(', '), subject });
  return true;
}

/**
 * Stripe client construction.
 */

import Stripe from 'stripe';

/**
 * Pinned so a future API version cannot silently change field semantics in an export
 * that has to stay reproducible. Bump deliberately, with a golden-master re-run.
 */
export const STRIPE_API_VERSION = '2025-10-29.clover' as Stripe.LatestApiVersion;

export function createStripeClient(apiKey: string): Stripe {
  return new Stripe(apiKey, {
    apiVersion: STRIPE_API_VERSION,
    // The SDK retries idempotent requests on connection errors and 429/5xx responses,
    // honouring Retry-After.
    maxNetworkRetries: 5,
    timeout: 60_000,
    appInfo: {
      name: 'StripeJack',
      url: 'https://github.com/JUNGHERZ/StripeJack',
    },
  });
}

// Mobile-money provider adapters. Each one: start a collection, read the true
// status from the provider's API, and authenticate its callback where the
// provider documents a signature. A wallet is never credited from a callback
// alone: payment-webhook always re-reads the status (see settle.ts).
//
// Sources for each API are listed next to the adapter. Orange Money (direct)
// and CamooPay take their endpoint URLs from configuration because their exact
// paths come with the merchant onboarding pack / OpenAPI file.

import { verifyHmacHex, verifyJwtHs256 } from './crypto.ts';
import {
  type AttemptContext,
  type CallbackHint,
  type CollectRequest,
  type CollectResult,
  type Env,
  type FetchLike,
  type IncomingCallback,
  type PaymentState,
  type ProviderAdapter,
  ProviderError,
  UncertainError,
  type StatusResult,
} from './types.ts';

/** `asks`: this call makes the payer's phone ring. Without a clear answer we cannot know whether it did. */
async function requestJson(provider: string, doFetch: FetchLike, url: string, init: RequestInit, asks?: { reference: string | null }) {
  let response: Response;
  let text: string;
  try {
    response = await doFetch(url, { ...init, signal: AbortSignal.timeout(asks ? 30_000 : 15_000) });
    text = await response.text();
  } catch (error) {
    const why = error instanceof Error ? error.message : 'no answer';
    if (asks) throw new UncertainError(provider, why, asks.reference);
    throw new ProviderError(provider, why);
  }
  if (asks && (response.status === 502 || response.status === 504)) throw new UncertainError(provider, `HTTP ${response.status}`, asks.reference);
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    throw new ProviderError(provider, `HTTP ${response.status} from ${new URL(url).pathname}`);
  }
  return { status: response.status, body: body as Record<string, any> };
}

function mapState(raw: string, success: string[], failure: string[]): PaymentState {
  const s = raw.trim().toLowerCase();
  if (success.includes(s)) return 'success';
  if (failure.includes(s)) return 'failed';
  return 'pending';
}

function parseBody(callback: IncomingCallback): Record<string, any> {
  try {
    return JSON.parse(callback.rawBody);
  } catch {
    return Object.fromEntries(new URLSearchParams(callback.rawBody));
  }
}

// ---------------------------------------------------------------------------
// Campay (Cameroon aggregator: MTN + Orange, USSD push to the payer's phone)
// API: POST /token/ {username,password} -> {token}; header "Authorization: Token <t>"
//      POST /collect/ {amount, currency, from, description, external_reference} -> {reference, ussd_code}
//      GET  /transaction/<reference>/ -> {status: PENDING|SUCCESSFUL|FAILED, amount}
// Callback carries `signature`: a JWT signed HS256 with the app's webhook key.
// Source: Campay Postman documentation.
// ---------------------------------------------------------------------------
export function campay(env: Env, doFetch: FetchLike = fetch): ProviderAdapter {
  const base = (env('CAMPAY_BASE_URL') ?? 'https://www.campay.net/api').replace(/\/$/, '');
  let token: { value: string; expires: number } | null = null;

  const auth = async () => {
    if (token && token.expires > Date.now()) return token.value;
    const { body } = await requestJson('campay', doFetch, `${base}/token/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: env('CAMPAY_USERNAME'), password: env('CAMPAY_PASSWORD') }),
    });
    if (!body?.token) throw new ProviderError('campay', 'no token in response');
    token = { value: body.token, expires: Date.now() + (Number(body.expires_in ?? 3600) - 60) * 1000 };
    return token.value;
  };

  return {
    id: 'campay',
    operators: ['mtn', 'orange'],
    configured: () => Boolean(env('CAMPAY_USERNAME') && env('CAMPAY_PASSWORD')),
    async collect(req: CollectRequest): Promise<CollectResult> {
      const { body } = await requestJson('campay', doFetch, `${base}/collect/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Token ${await auth()}` },
        body: JSON.stringify({
          amount: String(Math.round(req.amount)),
          currency: 'XAF',
          from: req.phone,
          description: req.description,
          external_reference: req.reference,
        }),
      }, { reference: null });
      if (!body?.reference) throw new ProviderError('campay', 'no reference in collect response');
      return { providerReference: String(body.reference), action: { type: 'approve_on_phone', ussdCode: body.ussd_code } };
    },
    async status(a: AttemptContext): Promise<StatusResult> {
      const { body } = await requestJson('campay', doFetch, `${base}/transaction/${encodeURIComponent(a.providerReference)}/`, {
        headers: { Authorization: `Token ${await auth()}` },
      });
      const raw = String(body?.status ?? '');
      return { state: mapState(raw, ['successful'], ['failed']), raw, amount: body?.amount !== undefined ? Number(body.amount) : undefined };
    },
    async parseCallback(cb: IncomingCallback): Promise<CallbackHint | null> {
      const params = { ...Object.fromEntries(cb.query), ...parseBody(cb) };
      const key = env('CAMPAY_WEBHOOK_KEY');
      if (!key || !(await verifyJwtHs256(params.signature, key))) return null;
      return { providerReference: params.reference, reference: params.external_reference };
    },
  };
}

// ---------------------------------------------------------------------------
// Notch Pay (aggregator: MTN + Orange in Cameroon, hosted payment page)
// API: base https://api.notchpay.co, header "Authorization: <public key>"
//      POST /payments {amount, currency, customer, description, reference, callback, locked_channel, locked_country}
//        -> {authorization_url, transaction:{reference}}
//      GET  /payments/<reference> -> {transaction:{status: complete|failed|...}}
// Webhook: header x-notch-signature = hex HMAC-SHA256 of the raw body with the
// webhook "hash key". Source: developer.notchpay.co.
// ---------------------------------------------------------------------------
export function notchpay(env: Env, doFetch: FetchLike = fetch): ProviderAdapter {
  const base = (env('NOTCHPAY_BASE_URL') ?? 'https://api.notchpay.co').replace(/\/$/, '');
  const headers = () => ({ 'Content-Type': 'application/json', Accept: 'application/json', Authorization: env('NOTCHPAY_PUBLIC_KEY') ?? '' });

  return {
    id: 'notchpay',
    // Cards go to Notch Pay's hosted, PCI-DSS checkout; the payer picks the card there.
    operators: ['mtn', 'orange', 'card'],
    configured: () => Boolean(env('NOTCHPAY_PUBLIC_KEY') && env('NOTCHPAY_HASH_KEY')),
    async collect(req: CollectRequest): Promise<CollectResult> {
      const { body } = await requestJson('notchpay', doFetch, `${base}/payments`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          amount: Math.round(req.amount),
          currency: 'XAF',
          reference: req.reference,
          description: req.description,
          customer: { phone: `+${req.phone}` },
          callback: req.returnUrl,
          ...(req.operator === 'card' ? {} : { locked_channel: req.operator === 'mtn' ? 'cm.mtn' : 'cm.orange' }),
          locked_country: 'CM',
        }),
      });
      const url = body?.authorization_url;
      if (!url) throw new ProviderError('notchpay', 'no authorization_url in response');
      return {
        providerReference: String(body?.transaction?.reference ?? req.reference),
        action: { type: 'redirect', url: String(url) },
      };
    },
    async status(a: AttemptContext): Promise<StatusResult> {
      const { body } = await requestJson('notchpay', doFetch, `${base}/payments/${encodeURIComponent(a.providerReference)}`, {
        headers: headers(),
      });
      const raw = String(body?.transaction?.status ?? '');
      return {
        state: mapState(raw, ['complete'], ['failed', 'canceled', 'rejected', 'abandoned', 'expired']),
        raw,
        amount: body?.transaction?.amount !== undefined ? Number(body.transaction.amount) : undefined,
      };
    },
    async parseCallback(cb: IncomingCallback): Promise<CallbackHint | null> {
      const key = env('NOTCHPAY_HASH_KEY') ?? '';
      if (!(await verifyHmacHex(cb.rawBody, cb.headers.get('x-notch-signature'), key))) return null;
      const body = parseBody(cb);
      const tx = body?.data ?? body?.transaction ?? body;
      return { providerReference: tx?.reference, reference: tx?.merchant_reference ?? tx?.trxref };
    },
  };
}

// ---------------------------------------------------------------------------
// MTN MoMo direct (Collections API, request-to-pay on the payer's phone)
// API: POST /collection/token/ (Basic apiUser:apiKey, Ocp-Apim-Subscription-Key) -> {access_token}
//      POST /collection/v1_0/requesttopay (X-Reference-Id: new UUID, X-Target-Environment,
//           X-Callback-Url) {amount, currency, externalId, payer:{partyIdType:MSISDN, partyId}} -> 202
//      GET  /collection/v1_0/requesttopay/<X-Reference-Id> -> {status: PENDING|SUCCESSFUL|FAILED, amount}
// The callback is not signed, so it only triggers a status read.
// Source: MTN MoMo developer portal. Set MTN_MOMO_BASE_URL to the production
// host MTN gives you at go-live (default: sandbox).
// ---------------------------------------------------------------------------
export function mtnMomo(env: Env, doFetch: FetchLike = fetch): ProviderAdapter {
  const base = (env('MTN_MOMO_BASE_URL') ?? 'https://sandbox.momodeveloper.mtn.com').replace(/\/$/, '');
  const target = () => env('MTN_MOMO_TARGET_ENV') ?? 'sandbox';
  let token: { value: string; expires: number } | null = null;

  const auth = async () => {
    if (token && token.expires > Date.now()) return token.value;
    const { body } = await requestJson('mtn_momo', doFetch, `${base}/collection/token/`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${env('MTN_MOMO_API_USER')}:${env('MTN_MOMO_API_KEY')}`)}`,
        'Ocp-Apim-Subscription-Key': env('MTN_MOMO_SUBSCRIPTION_KEY') ?? '',
      },
    });
    if (!body?.access_token) throw new ProviderError('mtn_momo', 'no access_token');
    token = { value: body.access_token, expires: Date.now() + (Number(body.expires_in ?? 3600) - 60) * 1000 };
    return token.value;
  };
  const headers = async () => ({
    Authorization: `Bearer ${await auth()}`,
    'Ocp-Apim-Subscription-Key': env('MTN_MOMO_SUBSCRIPTION_KEY') ?? '',
    'X-Target-Environment': target(),
  });

  return {
    id: 'mtn_momo',
    operators: ['mtn'],
    configured: () => Boolean(env('MTN_MOMO_SUBSCRIPTION_KEY') && env('MTN_MOMO_API_USER') && env('MTN_MOMO_API_KEY')),
    async collect(req: CollectRequest): Promise<CollectResult> {
      const referenceId = crypto.randomUUID();
      await requestJson('mtn_momo', doFetch, `${base}/collection/v1_0/requesttopay`, {
        method: 'POST',
        headers: { ...(await headers()), 'Content-Type': 'application/json', 'X-Reference-Id': referenceId, 'X-Callback-Url': req.callbackUrl },
        body: JSON.stringify({
          amount: String(Math.round(req.amount)),
          currency: env('MTN_MOMO_CURRENCY') ?? 'XAF',
          externalId: req.reference,
          payer: { partyIdType: 'MSISDN', partyId: req.phone },
          payerMessage: req.description.slice(0, 160),
          payeeNote: req.reference,
        }),
      }, { reference: referenceId });
      return { providerReference: referenceId, action: { type: 'approve_on_phone' } };
    },
    async status(a: AttemptContext): Promise<StatusResult> {
      const { body } = await requestJson('mtn_momo', doFetch, `${base}/collection/v1_0/requesttopay/${encodeURIComponent(a.providerReference)}`, {
        headers: await headers(),
      });
      const raw = String(body?.status ?? '');
      return { state: mapState(raw, ['successful'], ['failed', 'rejected', 'timeout']), raw, amount: body?.amount !== undefined ? Number(body.amount) : undefined };
    },
    async parseCallback(cb: IncomingCallback): Promise<CallbackHint | null> {
      const body = parseBody(cb);
      return { reference: body?.externalId, providerReference: body?.referenceId };
    },
  };
}

// ---------------------------------------------------------------------------
// Orange Money direct (Web Payment: the payer approves on an Orange page)
// Flow: OAuth token (client credentials, ORANGE_AUTH_HEADER = "Basic ...")
//       POST webpayment {merchant_key, currency, order_id, amount, return_url,
//            cancel_url, notif_url, lang, reference} -> {pay_token, payment_url, notif_token}
//       POST transactionstatus {order_id, amount, pay_token}
//            -> {status: INITIATED|PENDING|EXPIRED|SUCCESS|FAILED}
// Notification carries notif_token (matched to the one we stored).
// The three URLs come from Orange's Cameroon onboarding documentation.
// ---------------------------------------------------------------------------
export function orangeMoney(env: Env, doFetch: FetchLike = fetch): ProviderAdapter {
  let token: { value: string; expires: number } | null = null;
  const auth = async () => {
    if (token && token.expires > Date.now()) return token.value;
    const { body } = await requestJson('orange_money', doFetch, env('ORANGE_TOKEN_URL') ?? '', {
      method: 'POST',
      headers: { Authorization: env('ORANGE_AUTH_HEADER') ?? '', 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: 'grant_type=client_credentials',
    });
    if (!body?.access_token) throw new ProviderError('orange_money', 'no access_token');
    token = { value: body.access_token, expires: Date.now() + (Number(body.expires_in ?? 3600) - 60) * 1000 };
    return token.value;
  };

  return {
    id: 'orange_money',
    operators: ['orange'],
    configured: () =>
      Boolean(env('ORANGE_TOKEN_URL') && env('ORANGE_AUTH_HEADER') && env('ORANGE_MERCHANT_KEY') && env('ORANGE_WEBPAY_URL') && env('ORANGE_STATUS_URL')),
    async collect(req: CollectRequest): Promise<CollectResult> {
      const { body } = await requestJson('orange_money', doFetch, env('ORANGE_WEBPAY_URL') ?? '', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await auth()}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          merchant_key: env('ORANGE_MERCHANT_KEY'),
          currency: env('ORANGE_CURRENCY') ?? 'XAF',
          order_id: req.reference,
          amount: Math.round(req.amount),
          return_url: req.returnUrl,
          cancel_url: req.returnUrl,
          notif_url: req.callbackUrl,
          lang: 'fr',
          reference: 'MboaExpress',
        }),
      });
      if (!body?.pay_token || !body?.payment_url) throw new ProviderError('orange_money', 'no pay_token/payment_url');
      return {
        providerReference: String(body.pay_token),
        action: { type: 'redirect', url: String(body.payment_url) },
        data: { notif_token: String(body.notif_token ?? '') },
      };
    },
    async status(a: AttemptContext): Promise<StatusResult> {
      const { body } = await requestJson('orange_money', doFetch, env('ORANGE_STATUS_URL') ?? '', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await auth()}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ order_id: a.reference, amount: a.amount, pay_token: a.providerReference }),
      });
      const raw = String(body?.status ?? '');
      return { state: mapState(raw, ['success', 'successful'], ['failed', 'expired']), raw };
    },
    async parseCallback(cb: IncomingCallback): Promise<CallbackHint | null> {
      const body = parseBody(cb);
      return body?.notif_token ? { notifToken: String(body.notif_token) } : null;
    },
  };
}

// ---------------------------------------------------------------------------
// CamooPay (aggregator: MTN, Orange, Express Union)
// Callback: GET to notification_url with payment_id, status, status_time,
// [trx], sig = HMAC-SHA256(API secret) over
// "payment_id=..&status=..&status_time=..[&trx=..]". Documented in the
// camoo/payment-api README. The cashout / verify HTTP paths and auth headers
// are defined in Camoo's openapi.yaml, so they are configured here
// (CAMOO_CASHOUT_URL, CAMOO_VERIFY_URL with {id}, CAMOO_AUTH_HEADER).
// ---------------------------------------------------------------------------
export function camooPay(env: Env, doFetch: FetchLike = fetch): ProviderAdapter {
  const headers = () => ({ 'Content-Type': 'application/json', Accept: 'application/json', Authorization: env('CAMOO_AUTH_HEADER') ?? '' });
  return {
    id: 'camoo',
    operators: ['mtn', 'orange'],
    configured: () => Boolean(env('CAMOO_CASHOUT_URL') && env('CAMOO_VERIFY_URL') && env('CAMOO_AUTH_HEADER') && env('CAMOO_API_SECRET')),
    async collect(req: CollectRequest): Promise<CollectResult> {
      const { body } = await requestJson('camoo', doFetch, env('CAMOO_CASHOUT_URL') ?? '', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ phone_number: `+${req.phone}`, amount: Math.round(req.amount), notification_url: req.callbackUrl, external_reference: req.reference }),
      }, { reference: null });
      const id = body?.id ?? body?.data?.id;
      if (!id) throw new ProviderError('camoo', 'no payment id in response');
      return { providerReference: String(id), action: { type: 'approve_on_phone' } };
    },
    async status(a: AttemptContext): Promise<StatusResult> {
      const url = (env('CAMOO_VERIFY_URL') ?? '').replace('{id}', encodeURIComponent(a.providerReference));
      const { body } = await requestJson('camoo', doFetch, url, { headers: headers() });
      const raw = String(body?.status ?? body?.data?.status ?? '');
      return { state: mapState(raw, ['confirmed', 'success', 'successful'], ['failed', 'canceled', 'cancelled', 'declined', 'expired']), raw };
    },
    async parseCallback(cb: IncomingCallback): Promise<CallbackHint | null> {
      const q = cb.query;
      const fields = ['payment_id', 'status', 'status_time'].map((k) => `${k}=${encodeURIComponent(q.get(k) ?? '')}`);
      if (q.get('trx')) fields.push(`trx=${encodeURIComponent(q.get('trx') ?? '')}`);
      const ok = await verifyHmacHex(fields.join('&'), q.get('sig'), env('CAMOO_API_SECRET') ?? '');
      return ok ? { providerReference: q.get('payment_id') ?? undefined } : null;
    },
  };
}

export function allProviders(env: Env, doFetch: FetchLike = fetch): ProviderAdapter[] {
  return [campay(env, doFetch), notchpay(env, doFetch), mtnMomo(env, doFetch), orangeMoney(env, doFetch), camooPay(env, doFetch)];
}

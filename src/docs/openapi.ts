import { WEBHOOK_EVENT_TYPES } from '@/modules/webhooks/webhook-events';
import { SUPPORTED_CURRENCIES } from '@/shared/money';

// Hand-maintained OpenAPI document, assembled with small helpers instead of
// decorators so the contract stays reviewable in one place.

type Schema = Record<string, unknown>;

const str: Schema = { type: 'string' };
const int: Schema = { type: 'integer' };
const bool: Schema = { type: 'boolean' };
const dt: Schema = { type: 'string', format: 'date-time' };
const money: Schema = {
  type: 'integer',
  description: 'Amount in the smallest currency unit (e.g. cents)',
};
const currency: Schema = { type: 'string', enum: [...SUPPORTED_CURRENCIES] };

function nullable(schema: Schema): Schema {
  return { ...schema, nullable: true };
}

function obj(properties: Record<string, Schema>, required?: string[]): Schema {
  return { type: 'object', properties, ...(required ? { required } : {}) };
}

function arr(items: Schema): Schema {
  return { type: 'array', items };
}

function ref(name: string): Schema {
  return { $ref: `#/components/schemas/${name}` };
}

function data(schema: Schema): Schema {
  return obj({ data: schema });
}

function page(itemSchema: Schema): Schema {
  return obj({ data: arr(itemSchema), pagination: ref('Pagination') });
}

function json(description: string, schema: Schema) {
  return { description, content: { 'application/json': { schema } } };
}

const errorResponse = json('Error', obj({ error: ref('ApiError') }));

interface OperationOptions {
  tags: string[];
  summary: string;
  security?: Record<string, string[]>[];
  parameters?: unknown[];
  requestBody?: Schema;
  response?: { status?: number; schema: Schema; description?: string };
}

function op(options: OperationOptions) {
  const status = options.response?.status ?? 200;
  return {
    tags: options.tags,
    summary: options.summary,
    ...(options.security ? { security: options.security } : {}),
    ...(options.parameters ? { parameters: options.parameters } : {}),
    ...(options.requestBody
      ? {
          requestBody: {
            required: true,
            content: { 'application/json': { schema: options.requestBody } },
          },
        }
      : {}),
    responses: {
      [String(status)]:
        status === 204
          ? { description: options.response?.description ?? 'No content' }
          : json(
              options.response?.description ?? 'Success',
              options.response?.schema ?? data(obj({})),
            ),
      default: errorResponse,
    },
  };
}

function idParam(name = 'id') {
  return { name, in: 'path', required: true, schema: str };
}

const pageParams = [
  { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
  { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 20, maximum: 100 } },
];

const user: Record<string, string[]>[] = [{ userToken: [] }];
const secretKey: Record<string, string[]>[] = [{ apiKey: [] }];
const either: Record<string, string[]>[] = [{ apiKey: [] }, { userToken: [] }];

const idempotencyHeader = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description: 'Makes the request safely retryable for 24 hours',
  schema: str,
};

const schemas: Record<string, Schema> = {
  ApiError: obj(
    { code: str, message: str, details: { nullable: true }, requestId: nullable(str) },
    ['code', 'message'],
  ),
  Pagination: obj({ page: int, pageSize: int, total: int, totalPages: int }),
  User: obj({
    id: str,
    email: str,
    firstName: str,
    lastName: str,
    emailVerified: bool,
    roles: arr(str),
    createdAt: dt,
  }),
  Tokens: obj({ accessToken: str, refreshToken: str, expiresIn: int }),
  Session: obj({
    id: str,
    ipAddress: nullable(str),
    userAgent: nullable(str),
    lastSeenAt: dt,
    createdAt: dt,
    current: bool,
  }),
  Merchant: obj({
    id: str,
    businessName: str,
    country: str,
    defaultCurrency: currency,
    status: { type: 'string', enum: ['PENDING', 'ACTIVE', 'SUSPENDED'] },
    statementDescriptor: nullable(str),
    websiteUrl: nullable(str),
    feeBps: int,
    createdAt: dt,
  }),
  ApiKey: obj({
    id: str,
    name: str,
    type: { type: 'string', enum: ['SECRET', 'PUBLISHABLE'] },
    prefix: str,
    last4: str,
    key: { ...str, description: 'Full key. Returned only once, at creation.' },
    lastUsedAt: nullable(dt),
    expiresAt: nullable(dt),
    revokedAt: nullable(dt),
    createdAt: dt,
  }),
  Customer: obj({
    id: str,
    email: str,
    name: nullable(str),
    phone: nullable(str),
    description: nullable(str),
    metadata: { nullable: true },
    createdAt: dt,
  }),
  PaymentMethod: obj({
    id: str,
    type: str,
    brand: str,
    last4: str,
    expMonth: int,
    expYear: int,
    isDefault: bool,
    createdAt: dt,
  }),
  Wallet: obj({
    id: str,
    ownerType: str,
    currency,
    available: money,
    pending: money,
    updatedAt: dt,
  }),
  LedgerEntry: obj({
    id: str,
    direction: { type: 'string', enum: ['CREDIT', 'DEBIT'] },
    type: str,
    amount: money,
    currency,
    balanceAfter: money,
    sourceType: nullable(str),
    sourceId: nullable(str),
    description: nullable(str),
    createdAt: dt,
  }),
  Transaction: obj({
    id: str,
    type: str,
    status: str,
    amount: money,
    feeAmount: money,
    netAmount: money,
    currency,
    sourceType: nullable(str),
    sourceId: nullable(str),
    description: nullable(str),
    createdAt: dt,
  }),
  PaymentIntent: obj({
    id: str,
    amount: money,
    currency,
    status: {
      type: 'string',
      enum: [
        'REQUIRES_PAYMENT_METHOD',
        'REQUIRES_CONFIRMATION',
        'PROCESSING',
        'SUCCEEDED',
        'CANCELED',
        'FAILED',
      ],
    },
    clientSecret: str,
    customerId: nullable(str),
    paymentMethodId: nullable(str),
    description: nullable(str),
    statementDescriptor: nullable(str),
    metadata: { nullable: true },
    lastError: nullable(obj({ code: str, message: str })),
    succeededAt: nullable(dt),
    canceledAt: nullable(dt),
    createdAt: dt,
  }),
  CheckoutLineItem: obj({
    name: str,
    description: nullable(str),
    unitAmount: money,
    quantity: int,
  }),
  CheckoutSession: obj({
    id: str,
    status: { type: 'string', enum: ['OPEN', 'COMPLETE', 'EXPIRED'] },
    currency,
    amountTotal: money,
    customerId: nullable(str),
    customerEmail: nullable(str),
    paymentIntentId: nullable(str),
    successUrl: str,
    cancelUrl: str,
    lineItems: arr(ref('CheckoutLineItem')),
    expiresAt: dt,
    completedAt: nullable(dt),
    createdAt: dt,
  }),
  PublicCheckoutSession: obj({
    id: str,
    status: str,
    merchantName: str,
    currency,
    amountTotal: money,
    lineItems: arr(ref('CheckoutLineItem')),
    successUrl: str,
    cancelUrl: str,
    expiresAt: dt,
    payment: nullable(obj({ status: str, errorCode: nullable(str), errorMessage: nullable(str) })),
  }),
  Plan: obj({
    id: str,
    name: str,
    description: nullable(str),
    amount: money,
    currency,
    interval: { type: 'string', enum: ['DAY', 'WEEK', 'MONTH', 'YEAR'] },
    intervalCount: int,
    trialPeriodDays: int,
    active: bool,
    createdAt: dt,
  }),
  Subscription: obj({
    id: str,
    status: { type: 'string', enum: ['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'UNPAID'] },
    customerId: str,
    plan: ref('Plan'),
    defaultPaymentMethodId: nullable(str),
    currentPeriodStart: dt,
    currentPeriodEnd: dt,
    cancelAtPeriodEnd: bool,
    canceledAt: nullable(dt),
    trialEnd: nullable(dt),
    createdAt: dt,
  }),
  Invoice: obj({
    id: str,
    number: str,
    status: { type: 'string', enum: ['DRAFT', 'OPEN', 'PAID', 'VOID', 'UNCOLLECTIBLE'] },
    currency,
    amountDue: money,
    amountPaid: money,
    customerId: str,
    subscriptionId: nullable(str),
    paymentIntentId: nullable(str),
    description: nullable(str),
    dueDate: nullable(dt),
    lineItems: arr(obj({ description: str, quantity: int, unitAmount: money, amount: money })),
    attemptCount: int,
    nextPaymentAttemptAt: nullable(dt),
    finalizedAt: nullable(dt),
    paidAt: nullable(dt),
    voidedAt: nullable(dt),
    createdAt: dt,
  }),
  Refund: obj({
    id: str,
    paymentIntentId: str,
    amount: money,
    currency,
    reason: str,
    status: { type: 'string', enum: ['PENDING', 'SUCCEEDED', 'FAILED'] },
    failureReason: nullable(str),
    processedAt: nullable(dt),
    createdAt: dt,
  }),
  Dispute: obj({
    id: str,
    paymentIntentId: str,
    amount: money,
    currency,
    reason: str,
    status: { type: 'string', enum: ['NEEDS_RESPONSE', 'UNDER_REVIEW', 'WON', 'LOST'] },
    evidenceText: nullable(str),
    evidenceSubmittedAt: nullable(dt),
    dueBy: dt,
    resolvedAt: nullable(dt),
    createdAt: dt,
  }),
  WebhookEndpoint: obj({
    id: str,
    url: str,
    description: nullable(str),
    enabledEvents: arr(str),
    status: { type: 'string', enum: ['ENABLED', 'DISABLED'] },
    secret: { ...str, description: 'Signing secret. Returned only once, at creation.' },
    createdAt: dt,
  }),
  WebhookEvent: obj({ id: str, type: str, payload: { nullable: true }, createdAt: dt }),
  WebhookDelivery: obj({
    id: str,
    eventId: str,
    eventType: str,
    endpointId: str,
    endpointUrl: str,
    status: str,
    attemptCount: int,
    responseStatusCode: nullable(int),
    lastAttemptAt: nullable(dt),
    nextAttemptAt: nullable(dt),
    createdAt: dt,
  }),
  Notification: obj({
    id: str,
    type: str,
    title: str,
    body: str,
    data: { nullable: true },
    readAt: nullable(dt),
    createdAt: dt,
  }),
  AuditLog: obj({
    id: str,
    actorType: str,
    actorId: nullable(str),
    merchantId: nullable(str),
    action: str,
    resourceType: str,
    resourceId: nullable(str),
    ipAddress: nullable(str),
    metadata: { nullable: true },
    createdAt: dt,
  }),
  FraudAssessment: obj({
    id: str,
    paymentIntentId: str,
    score: int,
    verdict: { type: 'string', enum: ['ALLOW', 'REVIEW', 'BLOCK'] },
    signals: { nullable: true },
    createdAt: dt,
  }),
};

const cardFields = {
  cardNumber: { ...str, example: '4242424242424242' },
  expMonth: int,
  expYear: int,
  cvc: str,
};

const lineItemsBody = arr(
  obj({ description: str, quantity: int, unitAmount: money }, [
    'description',
    'quantity',
    'unitAmount',
  ]),
);

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Payforge API',
    version: '1.0.0',
    description:
      'Sandbox payment processing platform: payment intents, checkout sessions, wallets, ' +
      'subscriptions, invoices, refunds, disputes and signed webhooks. ' +
      'Money is always expressed in minor units. Test cards: 4242424242424242 succeeds, ' +
      '4000000000000002 is declined, 4000000000009995 fails with insufficient funds.',
  },
  servers: [{ url: '/api/v1' }],
  tags: [
    { name: 'Auth' },
    { name: 'Users' },
    { name: 'Merchants' },
    { name: 'API Keys' },
    { name: 'Customers' },
    { name: 'Payment Methods' },
    { name: 'Wallets' },
    { name: 'Transactions' },
    { name: 'Payment Intents' },
    { name: 'Checkout' },
    { name: 'Plans' },
    { name: 'Subscriptions' },
    { name: 'Invoices' },
    { name: 'Refunds' },
    { name: 'Disputes' },
    { name: 'Webhooks' },
    { name: 'Notifications' },
    { name: 'Audit' },
    { name: 'Fraud' },
    { name: 'Admin' },
  ],
  components: {
    securitySchemes: {
      userToken: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Dashboard access token from /auth/login',
      },
      apiKey: {
        type: 'http',
        scheme: 'bearer',
        description: 'Merchant secret API key (sk_test_...)',
      },
    },
    schemas,
  },
  paths: {
    '/auth/register': {
      post: op({
        tags: ['Auth'],
        summary: 'Register a new account',
        requestBody: obj({ email: str, password: str, firstName: str, lastName: str }, [
          'email',
          'password',
          'firstName',
          'lastName',
        ]),
        response: { status: 201, schema: data(ref('User')) },
      }),
    },
    '/auth/login': {
      post: op({
        tags: ['Auth'],
        summary: 'Sign in and receive tokens',
        requestBody: obj({ email: str, password: str }, ['email', 'password']),
        response: { schema: data(obj({ user: ref('User'), tokens: ref('Tokens') })) },
      }),
    },
    '/auth/refresh': {
      post: op({
        tags: ['Auth'],
        summary: 'Rotate the refresh token',
        requestBody: obj({ refreshToken: str }),
        response: { schema: data(ref('Tokens')) },
      }),
    },
    '/auth/logout': {
      post: op({
        tags: ['Auth'],
        summary: 'Revoke the current session',
        security: user,
        response: { status: 204, schema: obj({}) },
      }),
    },
    '/auth/logout-all': {
      post: op({
        tags: ['Auth'],
        summary: 'Revoke every session of the current user',
        security: user,
        response: { schema: data(obj({ revokedSessions: int })) },
      }),
    },
    '/auth/verify-email': {
      post: op({
        tags: ['Auth'],
        summary: 'Verify an email address',
        requestBody: obj({ token: str }, ['token']),
        response: { schema: data(obj({ verified: bool })) },
      }),
    },
    '/auth/resend-verification': {
      post: op({
        tags: ['Auth'],
        summary: 'Resend the verification email',
        requestBody: obj({ email: str }, ['email']),
        response: { status: 202, schema: data(obj({ status: str })) },
      }),
    },
    '/auth/forgot-password': {
      post: op({
        tags: ['Auth'],
        summary: 'Request a password reset email',
        requestBody: obj({ email: str }, ['email']),
        response: { status: 202, schema: data(obj({ status: str })) },
      }),
    },
    '/auth/reset-password': {
      post: op({
        tags: ['Auth'],
        summary: 'Reset the password with a token',
        requestBody: obj({ token: str, password: str }, ['token', 'password']),
        response: { schema: data(obj({ reset: bool })) },
      }),
    },
    '/auth/sessions': {
      get: op({
        tags: ['Auth'],
        summary: 'List active sessions',
        security: user,
        response: { schema: data(arr(ref('Session'))) },
      }),
    },
    '/auth/sessions/{id}': {
      delete: op({
        tags: ['Auth'],
        summary: 'Revoke a session',
        security: user,
        parameters: [idParam()],
        response: { status: 204, schema: obj({}) },
      }),
    },

    '/users/me': {
      get: op({
        tags: ['Users'],
        summary: 'Get the current user profile',
        security: user,
        response: { schema: data(ref('User')) },
      }),
      patch: op({
        tags: ['Users'],
        summary: 'Update the profile',
        security: user,
        requestBody: obj({ firstName: str, lastName: str }),
        response: { schema: data(ref('User')) },
      }),
    },
    '/users/me/change-password': {
      post: op({
        tags: ['Users'],
        summary: 'Change the password',
        security: user,
        requestBody: obj({ currentPassword: str, newPassword: str }, [
          'currentPassword',
          'newPassword',
        ]),
        response: { schema: data(obj({ changed: bool })) },
      }),
    },

    '/merchants': {
      post: op({
        tags: ['Merchants'],
        summary: 'Create a merchant account for the current user',
        security: user,
        requestBody: obj(
          {
            businessName: str,
            country: { ...str, example: 'US' },
            defaultCurrency: currency,
            statementDescriptor: str,
            websiteUrl: str,
          },
          ['businessName', 'country', 'defaultCurrency'],
        ),
        response: { status: 201, schema: data(ref('Merchant')) },
      }),
    },
    '/merchants/me': {
      get: op({
        tags: ['Merchants'],
        summary: 'Get my merchant account',
        security: user,
        response: { schema: data(ref('Merchant')) },
      }),
      patch: op({
        tags: ['Merchants'],
        summary: 'Update my merchant account',
        security: user,
        requestBody: obj({ businessName: str, statementDescriptor: str, websiteUrl: str }),
        response: { schema: data(ref('Merchant')) },
      }),
    },
    '/merchants/me/dashboard': {
      get: op({
        tags: ['Merchants'],
        summary: 'Merchant dashboard: balances and 30-day stats',
        security: either,
        response: { schema: data(obj({})) },
      }),
    },

    '/api-keys': {
      post: op({
        tags: ['API Keys'],
        summary: 'Create an API key (full key returned once)',
        security: user,
        requestBody: obj(
          { name: str, type: { type: 'string', enum: ['SECRET', 'PUBLISHABLE'] }, expiresAt: dt },
          ['name', 'type'],
        ),
        response: { status: 201, schema: data(ref('ApiKey')) },
      }),
      get: op({
        tags: ['API Keys'],
        summary: 'List API keys',
        security: user,
        response: { schema: data(arr(ref('ApiKey'))) },
      }),
    },
    '/api-keys/{id}/revoke': {
      post: op({
        tags: ['API Keys'],
        summary: 'Revoke an API key',
        security: user,
        parameters: [idParam()],
        response: { schema: data(ref('ApiKey')) },
      }),
    },
    '/api-keys/{id}/roll': {
      post: op({
        tags: ['API Keys'],
        summary: 'Roll an API key (revoke and replace)',
        security: user,
        parameters: [idParam()],
        response: { status: 201, schema: data(ref('ApiKey')) },
      }),
    },

    '/customers': {
      post: op({
        tags: ['Customers'],
        summary: 'Create a customer',
        security: secretKey,
        parameters: [idempotencyHeader],
        requestBody: obj(
          { email: str, name: str, phone: str, description: str, metadata: obj({}) },
          ['email'],
        ),
        response: { status: 201, schema: data(ref('Customer')) },
      }),
      get: op({
        tags: ['Customers'],
        summary: 'List customers',
        security: either,
        parameters: [
          ...pageParams,
          { name: 'search', in: 'query', schema: str },
          { name: 'email', in: 'query', schema: str },
        ],
        response: { schema: page(ref('Customer')) },
      }),
    },
    '/customers/{id}': {
      get: op({
        tags: ['Customers'],
        summary: 'Get a customer',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('Customer')) },
      }),
      patch: op({
        tags: ['Customers'],
        summary: 'Update a customer',
        security: secretKey,
        parameters: [idParam()],
        requestBody: obj({ email: str, name: str, phone: str, description: str }),
        response: { schema: data(ref('Customer')) },
      }),
      delete: op({
        tags: ['Customers'],
        summary: 'Delete a customer (soft delete)',
        security: secretKey,
        parameters: [idParam()],
        response: { status: 204, schema: obj({}) },
      }),
    },
    '/customers/{id}/payment-methods': {
      post: op({
        tags: ['Payment Methods'],
        summary: 'Attach a card (simulated tokenization, PAN never stored)',
        security: secretKey,
        parameters: [idParam()],
        requestBody: obj({ ...cardFields, setDefault: bool }, [
          'cardNumber',
          'expMonth',
          'expYear',
          'cvc',
        ]),
        response: { status: 201, schema: data(ref('PaymentMethod')) },
      }),
      get: op({
        tags: ['Payment Methods'],
        summary: 'List payment methods of a customer',
        security: either,
        parameters: [idParam()],
        response: { schema: data(arr(ref('PaymentMethod'))) },
      }),
    },
    '/payment-methods/{id}/detach': {
      post: op({
        tags: ['Payment Methods'],
        summary: 'Detach a payment method',
        security: secretKey,
        parameters: [idParam()],
        response: { status: 204, schema: obj({}) },
      }),
    },
    '/payment-methods/{id}/set-default': {
      post: op({
        tags: ['Payment Methods'],
        summary: 'Make a payment method the customer default',
        security: secretKey,
        parameters: [idParam()],
        response: { schema: data(ref('PaymentMethod')) },
      }),
    },

    '/wallets': {
      get: op({
        tags: ['Wallets'],
        summary: 'List merchant balances per currency',
        security: either,
        response: { schema: data(arr(ref('Wallet'))) },
      }),
    },
    '/wallets/{currency}/entries': {
      get: op({
        tags: ['Wallets'],
        summary: 'Ledger entries for a currency wallet',
        security: either,
        parameters: [idParam('currency'), ...pageParams],
        response: { schema: page(ref('LedgerEntry')) },
      }),
    },
    '/wallets/{currency}/top-up': {
      post: op({
        tags: ['Wallets'],
        summary: 'Add test funds to the merchant wallet',
        security: either,
        parameters: [idParam('currency')],
        requestBody: obj({ amount: money }, ['amount']),
        response: { status: 201, schema: data(ref('Wallet')) },
      }),
    },

    '/transactions': {
      get: op({
        tags: ['Transactions'],
        summary: 'Transaction history with filters',
        security: either,
        parameters: [
          ...pageParams,
          { name: 'type', in: 'query', schema: str },
          { name: 'status', in: 'query', schema: str },
          { name: 'currency', in: 'query', schema: str },
          { name: 'search', in: 'query', schema: str },
          { name: 'from', in: 'query', schema: dt },
          { name: 'to', in: 'query', schema: dt },
        ],
        response: { schema: page(ref('Transaction')) },
      }),
    },

    '/payment-intents': {
      post: op({
        tags: ['Payment Intents'],
        summary: 'Create a payment intent',
        security: secretKey,
        parameters: [idempotencyHeader],
        requestBody: obj(
          {
            amount: money,
            currency,
            customerId: str,
            paymentMethodId: str,
            description: str,
            statementDescriptor: str,
            metadata: obj({}),
          },
          ['amount', 'currency'],
        ),
        response: { status: 201, schema: data(ref('PaymentIntent')) },
      }),
      get: op({
        tags: ['Payment Intents'],
        summary: 'List payment intents',
        security: either,
        parameters: [
          ...pageParams,
          { name: 'status', in: 'query', schema: str },
          { name: 'customerId', in: 'query', schema: str },
          { name: 'search', in: 'query', schema: str },
        ],
        response: { schema: page(ref('PaymentIntent')) },
      }),
    },
    '/payment-intents/{id}': {
      get: op({
        tags: ['Payment Intents'],
        summary: 'Get a payment intent',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('PaymentIntent')) },
      }),
    },
    '/payment-intents/{id}/confirm': {
      post: op({
        tags: ['Payment Intents'],
        summary: 'Confirm a payment intent (runs fraud checks, then processes asynchronously)',
        security: secretKey,
        parameters: [idParam(), idempotencyHeader],
        requestBody: obj({ paymentMethodId: str }),
        response: { schema: data(ref('PaymentIntent')) },
      }),
    },
    '/payment-intents/{id}/cancel': {
      post: op({
        tags: ['Payment Intents'],
        summary: 'Cancel a payment intent',
        security: secretKey,
        parameters: [idParam()],
        response: { schema: data(ref('PaymentIntent')) },
      }),
    },

    '/checkout/sessions': {
      post: op({
        tags: ['Checkout'],
        summary: 'Create a hosted checkout session',
        security: secretKey,
        parameters: [idempotencyHeader],
        requestBody: obj(
          {
            currency,
            successUrl: str,
            cancelUrl: str,
            customerId: str,
            customerEmail: str,
            expiresInMinutes: int,
            lineItems: arr(
              obj({ name: str, description: str, unitAmount: money, quantity: int }, [
                'name',
                'unitAmount',
                'quantity',
              ]),
            ),
          },
          ['currency', 'successUrl', 'cancelUrl', 'lineItems'],
        ),
        response: { status: 201, schema: data(ref('CheckoutSession')) },
      }),
      get: op({
        tags: ['Checkout'],
        summary: 'List checkout sessions',
        security: either,
        parameters: [...pageParams, { name: 'status', in: 'query', schema: str }],
        response: { schema: page(ref('CheckoutSession')) },
      }),
    },
    '/checkout/sessions/{id}': {
      get: op({
        tags: ['Checkout'],
        summary: 'Get a checkout session',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('CheckoutSession')) },
      }),
    },
    '/checkout/public/{id}': {
      get: op({
        tags: ['Checkout'],
        summary: 'Public view of a session (hosted payment page)',
        parameters: [idParam()],
        response: { schema: data(ref('PublicCheckoutSession')) },
      }),
    },
    '/checkout/public/{id}/complete': {
      post: op({
        tags: ['Checkout'],
        summary: 'Pay a checkout session with card details',
        parameters: [idParam()],
        requestBody: obj({ ...cardFields, email: str, name: str }, [
          'cardNumber',
          'expMonth',
          'expYear',
          'cvc',
        ]),
        response: { status: 202, schema: data(ref('PublicCheckoutSession')) },
      }),
    },

    '/plans': {
      post: op({
        tags: ['Plans'],
        summary: 'Create a billing plan',
        security: secretKey,
        requestBody: obj(
          {
            name: str,
            description: str,
            amount: money,
            currency,
            interval: { type: 'string', enum: ['DAY', 'WEEK', 'MONTH', 'YEAR'] },
            intervalCount: int,
            trialPeriodDays: int,
          },
          ['name', 'amount', 'currency', 'interval'],
        ),
        response: { status: 201, schema: data(ref('Plan')) },
      }),
      get: op({
        tags: ['Plans'],
        summary: 'List plans',
        security: either,
        parameters: [...pageParams, { name: 'active', in: 'query', schema: bool }],
        response: { schema: page(ref('Plan')) },
      }),
    },
    '/plans/{id}': {
      get: op({
        tags: ['Plans'],
        summary: 'Get a plan',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('Plan')) },
      }),
    },
    '/plans/{id}/deactivate': {
      post: op({
        tags: ['Plans'],
        summary: 'Deactivate a plan without active subscribers',
        security: secretKey,
        parameters: [idParam()],
        response: { schema: data(ref('Plan')) },
      }),
    },

    '/subscriptions': {
      post: op({
        tags: ['Subscriptions'],
        summary: 'Subscribe a customer to a plan',
        security: secretKey,
        parameters: [idempotencyHeader],
        requestBody: obj({ customerId: str, planId: str, paymentMethodId: str }, [
          'customerId',
          'planId',
        ]),
        response: { status: 201, schema: data(ref('Subscription')) },
      }),
      get: op({
        tags: ['Subscriptions'],
        summary: 'List subscriptions',
        security: either,
        parameters: [
          ...pageParams,
          { name: 'status', in: 'query', schema: str },
          { name: 'customerId', in: 'query', schema: str },
          { name: 'planId', in: 'query', schema: str },
        ],
        response: { schema: page(ref('Subscription')) },
      }),
    },
    '/subscriptions/{id}': {
      get: op({
        tags: ['Subscriptions'],
        summary: 'Get a subscription',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('Subscription')) },
      }),
    },
    '/subscriptions/{id}/cancel': {
      post: op({
        tags: ['Subscriptions'],
        summary: 'Cancel now or at period end',
        security: secretKey,
        parameters: [idParam()],
        requestBody: obj({ atPeriodEnd: { ...bool, default: true } }),
        response: { schema: data(ref('Subscription')) },
      }),
    },
    '/subscriptions/{id}/resume': {
      post: op({
        tags: ['Subscriptions'],
        summary: 'Undo a scheduled cancellation',
        security: secretKey,
        parameters: [idParam()],
        response: { schema: data(ref('Subscription')) },
      }),
    },

    '/invoices': {
      post: op({
        tags: ['Invoices'],
        summary: 'Create an invoice',
        security: secretKey,
        parameters: [idempotencyHeader],
        requestBody: obj(
          {
            customerId: str,
            currency,
            description: str,
            dueDate: dt,
            finalize: bool,
            lineItems: lineItemsBody,
          },
          ['customerId', 'currency', 'lineItems'],
        ),
        response: { status: 201, schema: data(ref('Invoice')) },
      }),
      get: op({
        tags: ['Invoices'],
        summary: 'List invoices',
        security: either,
        parameters: [
          ...pageParams,
          { name: 'status', in: 'query', schema: str },
          { name: 'customerId', in: 'query', schema: str },
        ],
        response: { schema: page(ref('Invoice')) },
      }),
    },
    '/invoices/{id}': {
      get: op({
        tags: ['Invoices'],
        summary: 'Get an invoice',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('Invoice')) },
      }),
    },
    '/invoices/{id}/finalize': {
      post: op({
        tags: ['Invoices'],
        summary: 'Finalize a draft invoice',
        security: secretKey,
        parameters: [idParam()],
        response: { schema: data(ref('Invoice')) },
      }),
    },
    '/invoices/{id}/pay': {
      post: op({
        tags: ['Invoices'],
        summary: 'Charge the customer default payment method',
        security: secretKey,
        parameters: [idParam()],
        response: { status: 202, schema: data(ref('Invoice')) },
      }),
    },
    '/invoices/{id}/void': {
      post: op({
        tags: ['Invoices'],
        summary: 'Void an invoice',
        security: secretKey,
        parameters: [idParam()],
        response: { schema: data(ref('Invoice')) },
      }),
    },

    '/refunds': {
      post: op({
        tags: ['Refunds'],
        summary: 'Refund a succeeded payment (full or partial)',
        security: secretKey,
        parameters: [idempotencyHeader],
        requestBody: obj(
          {
            paymentIntentId: str,
            amount: money,
            reason: {
              type: 'string',
              enum: ['DUPLICATE', 'FRAUDULENT', 'REQUESTED_BY_CUSTOMER', 'OTHER'],
            },
          },
          ['paymentIntentId'],
        ),
        response: { status: 201, schema: data(ref('Refund')) },
      }),
      get: op({
        tags: ['Refunds'],
        summary: 'List refunds',
        security: either,
        parameters: [...pageParams, { name: 'status', in: 'query', schema: str }],
        response: { schema: page(ref('Refund')) },
      }),
    },
    '/refunds/{id}': {
      get: op({
        tags: ['Refunds'],
        summary: 'Get a refund',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('Refund')) },
      }),
    },

    '/disputes': {
      get: op({
        tags: ['Disputes'],
        summary: 'List disputes',
        security: either,
        parameters: [...pageParams, { name: 'status', in: 'query', schema: str }],
        response: { schema: page(ref('Dispute')) },
      }),
    },
    '/disputes/{id}': {
      get: op({
        tags: ['Disputes'],
        summary: 'Get a dispute',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('Dispute')) },
      }),
    },
    '/disputes/{id}/evidence': {
      post: op({
        tags: ['Disputes'],
        summary: 'Submit evidence for a dispute',
        security: either,
        parameters: [idParam()],
        requestBody: obj({ evidenceText: str }, ['evidenceText']),
        response: { schema: data(ref('Dispute')) },
      }),
    },

    '/webhook-endpoints': {
      post: op({
        tags: ['Webhooks'],
        summary: 'Register a webhook endpoint (secret returned once)',
        security: secretKey,
        requestBody: obj(
          {
            url: str,
            description: str,
            enabledEvents: { ...arr(str), example: [...WEBHOOK_EVENT_TYPES.slice(0, 3), '*'] },
          },
          ['url'],
        ),
        response: { status: 201, schema: data(ref('WebhookEndpoint')) },
      }),
      get: op({
        tags: ['Webhooks'],
        summary: 'List webhook endpoints',
        security: either,
        response: { schema: data(arr(ref('WebhookEndpoint'))) },
      }),
    },
    '/webhook-endpoints/{id}': {
      get: op({
        tags: ['Webhooks'],
        summary: 'Get a webhook endpoint',
        security: either,
        parameters: [idParam()],
        response: { schema: data(ref('WebhookEndpoint')) },
      }),
      patch: op({
        tags: ['Webhooks'],
        summary: 'Update a webhook endpoint',
        security: secretKey,
        parameters: [idParam()],
        requestBody: obj({ url: str, description: str, enabledEvents: arr(str), status: str }),
        response: { schema: data(ref('WebhookEndpoint')) },
      }),
      delete: op({
        tags: ['Webhooks'],
        summary: 'Delete a webhook endpoint',
        security: secretKey,
        parameters: [idParam()],
        response: { status: 204, schema: obj({}) },
      }),
    },
    '/webhook-events': {
      get: op({
        tags: ['Webhooks'],
        summary: 'List emitted events',
        security: either,
        parameters: [...pageParams, { name: 'type', in: 'query', schema: str }],
        response: { schema: page(ref('WebhookEvent')) },
      }),
    },
    '/webhook-deliveries': {
      get: op({
        tags: ['Webhooks'],
        summary: 'List delivery attempts',
        security: either,
        parameters: [
          ...pageParams,
          { name: 'endpointId', in: 'query', schema: str },
          { name: 'status', in: 'query', schema: str },
        ],
        response: { schema: page(ref('WebhookDelivery')) },
      }),
    },
    '/webhook-deliveries/{id}/retry': {
      post: op({
        tags: ['Webhooks'],
        summary: 'Re-queue a delivery',
        security: either,
        parameters: [idParam()],
        response: { status: 202, schema: data(obj({ status: str })) },
      }),
    },

    '/notifications': {
      get: op({
        tags: ['Notifications'],
        summary: 'List notifications for the current user',
        security: user,
        parameters: [...pageParams, { name: 'unread', in: 'query', schema: bool }],
        response: { schema: page(ref('Notification')) },
      }),
    },
    '/notifications/unread-count': {
      get: op({
        tags: ['Notifications'],
        summary: 'Count unread notifications',
        security: user,
        response: { schema: data(obj({ count: int })) },
      }),
    },
    '/notifications/{id}/read': {
      post: op({
        tags: ['Notifications'],
        summary: 'Mark a notification as read',
        security: user,
        parameters: [idParam()],
        response: { status: 204, schema: obj({}) },
      }),
    },
    '/notifications/read-all': {
      post: op({
        tags: ['Notifications'],
        summary: 'Mark all notifications as read',
        security: user,
        response: { schema: data(obj({ updated: int })) },
      }),
    },

    '/audit-logs': {
      get: op({
        tags: ['Audit'],
        summary: 'Merchant-scoped audit trail',
        security: either,
        parameters: [
          ...pageParams,
          { name: 'action', in: 'query', schema: str },
          { name: 'resourceType', in: 'query', schema: str },
        ],
        response: { schema: page(ref('AuditLog')) },
      }),
    },

    '/fraud-assessments': {
      get: op({
        tags: ['Fraud'],
        summary: 'Fraud assessments for my payments',
        security: either,
        parameters: [...pageParams, { name: 'verdict', in: 'query', schema: str }],
        response: { schema: page(ref('FraudAssessment')) },
      }),
    },

    '/admin/stats': {
      get: op({
        tags: ['Admin'],
        summary: 'Platform-wide statistics',
        security: user,
        response: { schema: data(obj({})) },
      }),
    },
    '/admin/users': {
      get: op({
        tags: ['Admin'],
        summary: 'List users',
        security: user,
        parameters: [
          ...pageParams,
          { name: 'search', in: 'query', schema: str },
          { name: 'status', in: 'query', schema: str },
        ],
        response: { schema: page(obj({})) },
      }),
    },
    '/admin/users/{id}/suspend': {
      post: op({
        tags: ['Admin'],
        summary: 'Suspend a user and revoke all sessions',
        security: user,
        parameters: [idParam()],
        response: { schema: data(obj({})) },
      }),
    },
    '/admin/users/{id}/reinstate': {
      post: op({
        tags: ['Admin'],
        summary: 'Reinstate a suspended user',
        security: user,
        parameters: [idParam()],
        response: { schema: data(obj({})) },
      }),
    },
    '/admin/merchants': {
      get: op({
        tags: ['Admin'],
        summary: 'List merchants',
        security: user,
        parameters: [...pageParams, { name: 'status', in: 'query', schema: str }],
        response: { schema: page(obj({})) },
      }),
    },
    '/admin/merchants/{id}/approve': {
      post: op({
        tags: ['Admin'],
        summary: 'Approve a pending merchant',
        security: user,
        parameters: [idParam()],
        response: { schema: data(obj({})) },
      }),
    },
    '/admin/merchants/{id}/suspend': {
      post: op({
        tags: ['Admin'],
        summary: 'Suspend a merchant',
        security: user,
        parameters: [idParam()],
        response: { schema: data(obj({})) },
      }),
    },
    '/admin/disputes': {
      get: op({
        tags: ['Admin'],
        summary: 'List all disputes',
        security: user,
        parameters: [...pageParams, { name: 'status', in: 'query', schema: str }],
        response: { schema: page(ref('Dispute')) },
      }),
      post: op({
        tags: ['Admin'],
        summary: 'Open a dispute against a payment (simulates a chargeback)',
        security: user,
        requestBody: obj({ paymentIntentId: str, reason: str }, ['paymentIntentId', 'reason']),
        response: { status: 201, schema: data(ref('Dispute')) },
      }),
    },
    '/admin/disputes/{id}/resolve': {
      post: op({
        tags: ['Admin'],
        summary: 'Resolve a dispute as WON or LOST',
        security: user,
        parameters: [idParam()],
        requestBody: obj({ outcome: { type: 'string', enum: ['WON', 'LOST'] } }, ['outcome']),
        response: { schema: data(ref('Dispute')) },
      }),
    },
    '/admin/audit-logs': {
      get: op({
        tags: ['Admin'],
        summary: 'Platform-wide audit trail',
        security: user,
        parameters: [...pageParams, { name: 'action', in: 'query', schema: str }],
        response: { schema: page(ref('AuditLog')) },
      }),
    },
  },
};

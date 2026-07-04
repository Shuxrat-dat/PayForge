export const QUEUES = {
  email: 'email',
  webhookDelivery: 'webhook-delivery',
  paymentProcessing: 'payment-processing',
  notification: 'notification',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export type EmailTemplate =
  | 'verify-email'
  | 'password-reset'
  | 'password-changed'
  | 'payment-receipt'
  | 'invoice-created'
  | 'subscription-canceled';

export interface EmailJob {
  to: string;
  template: EmailTemplate;
  context: Record<string, string>;
}

export interface WebhookDeliveryJob {
  deliveryId: string;
}

export type PaymentJob =
  | { kind: 'process_payment_intent'; paymentIntentId: string }
  | { kind: 'process_refund'; refundId: string }
  | { kind: 'pay_invoice'; invoiceId: string };

export interface NotificationJob {
  userId: string;
  type:
    | 'PAYMENT_SUCCEEDED'
    | 'PAYMENT_FAILED'
    | 'REFUND_PROCESSED'
    | 'DISPUTE_OPENED'
    | 'DISPUTE_CLOSED'
    | 'SUBSCRIPTION_RENEWED'
    | 'SUBSCRIPTION_PAYMENT_FAILED'
    | 'SECURITY'
    | 'SYSTEM';
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export interface QueuePayloads {
  [QUEUES.email]: EmailJob;
  [QUEUES.webhookDelivery]: WebhookDeliveryJob;
  [QUEUES.paymentProcessing]: PaymentJob;
  [QUEUES.notification]: NotificationJob;
}

export interface MessageBus {
  publish<Q extends QueueName>(queue: Q, payload: QueuePayloads[Q]): Promise<void>;
}

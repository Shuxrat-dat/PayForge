import { type Container } from '@/container';
import { sendMail } from '@/infra/mailer';
import { rabbit } from '@/infra/rabbitmq';
import {
  QUEUES,
  type EmailJob,
  type NotificationJob,
  type PaymentJob,
  type WebhookDeliveryJob,
} from '@/queues/contracts';

import { renderEmail } from './email-templates';

export async function startConsumers(container: Container): Promise<void> {
  await rabbit.consume(
    QUEUES.email,
    async (payload) => {
      const job = payload as EmailJob;
      const rendered = renderEmail(job.template, job.context);
      await sendMail({ to: job.to, ...rendered });
    },
    { prefetch: 10 },
  );

  await rabbit.consume(
    QUEUES.webhookDelivery,
    async (payload) => {
      const job = payload as WebhookDeliveryJob;
      await container.webhookService.attemptDelivery(job.deliveryId);
    },
    { prefetch: 10 },
  );

  await rabbit.consume(
    QUEUES.paymentProcessing,
    async (payload) => {
      const job = payload as PaymentJob;
      switch (job.kind) {
        case 'process_payment_intent':
          await container.paymentProcessor.processPaymentIntent(job.paymentIntentId);
          break;
        case 'process_refund':
          await container.refundService.processRefund(job.refundId);
          break;
        case 'pay_invoice':
          await container.invoiceService.chargeInvoice(job.invoiceId);
          break;
      }
    },
    { prefetch: 5 },
  );

  await rabbit.consume(
    QUEUES.notification,
    async (payload) => {
      const job = payload as NotificationJob;
      await container.notificationService.persist(job);
    },
    { prefetch: 10 },
  );
}

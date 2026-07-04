import { Router } from 'express';

import { type Container } from './container';
import { adminRoutes } from './modules/admin/admin.routes';
import { apiKeyRoutes } from './modules/api-keys/api-key.routes';
import { auditRoutes } from './modules/audit/audit.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { checkoutRoutes } from './modules/checkout/checkout.routes';
import { customerRoutes } from './modules/customers/customer.routes';
import { disputeRoutes } from './modules/disputes/dispute.routes';
import { fraudRoutes } from './modules/fraud/fraud.routes';
import { invoiceRoutes } from './modules/invoices/invoice.routes';
import { merchantRoutes } from './modules/merchants/merchant.routes';
import { notificationRoutes } from './modules/notifications/notification.routes';
import { paymentIntentRoutes } from './modules/payment-intents/payment-intent.routes';
import { paymentMethodRoutes } from './modules/payment-methods/payment-method.routes';
import { planRoutes } from './modules/plans/plan.routes';
import { refundRoutes } from './modules/refunds/refund.routes';
import { subscriptionRoutes } from './modules/subscriptions/subscription.routes';
import { transactionRoutes } from './modules/transactions/transaction.routes';
import { userRoutes } from './modules/users/user.routes';
import { walletRoutes } from './modules/wallets/wallet.routes';
import { webhookRoutes } from './modules/webhooks/webhook.routes';

export function buildApiRouter(container: Container): Router {
  const router = Router();

  router.use('/auth', authRoutes(container.authController));
  router.use('/users', userRoutes(container.authService));
  router.use('/merchants', merchantRoutes(container.merchantService));
  router.use('/api-keys', apiKeyRoutes(container.apiKeyService));
  router.use(
    '/customers',
    customerRoutes(container.customerService, container.paymentMethodService),
  );
  router.use('/payment-methods', paymentMethodRoutes(container.paymentMethodService));
  router.use('/wallets', walletRoutes(container.walletService));
  router.use('/transactions', transactionRoutes(container.transactionService));
  router.use('/payment-intents', paymentIntentRoutes(container.paymentIntentService));
  router.use('/checkout', checkoutRoutes(container.checkoutService));
  router.use('/plans', planRoutes(container.planService));
  router.use('/subscriptions', subscriptionRoutes(container.subscriptionService));
  router.use('/invoices', invoiceRoutes(container.invoiceService));
  router.use('/refunds', refundRoutes(container.refundService));
  router.use('/disputes', disputeRoutes(container.disputeService));
  router.use('/notifications', notificationRoutes(container.notificationController));
  router.use('/audit-logs', auditRoutes(container.auditController));
  router.use('/fraud-assessments', fraudRoutes(container.fraudService));
  router.use(
    '/admin',
    adminRoutes(container.adminService, container.disputeService, container.auditService),
  );
  router.use(webhookRoutes(container.webhookController));

  return router;
}

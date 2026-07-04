import { prisma } from '@/infra/prisma';
import { messageBus } from '@/queues/bus';
import { type MessageBus } from '@/queues/contracts';

import { AdminRepository } from './modules/admin/admin.repository';
import { AdminService } from './modules/admin/admin.service';
import { ApiKeyRepository } from './modules/api-keys/api-key.repository';
import { ApiKeyService } from './modules/api-keys/api-key.service';
import { AuditController } from './modules/audit/audit.controller';
import { AuditRepository } from './modules/audit/audit.repository';
import { AuditService } from './modules/audit/audit.service';
import { AuthController } from './modules/auth/auth.controller';
import { AuthRepository } from './modules/auth/auth.repository';
import { AuthService } from './modules/auth/auth.service';
import { CheckoutRepository } from './modules/checkout/checkout.repository';
import { CheckoutService } from './modules/checkout/checkout.service';
import { CustomerRepository } from './modules/customers/customer.repository';
import { CustomerService } from './modules/customers/customer.service';
import { DisputeRepository } from './modules/disputes/dispute.repository';
import { DisputeService } from './modules/disputes/dispute.service';
import { FraudRepository } from './modules/fraud/fraud.repository';
import { FraudService } from './modules/fraud/fraud.service';
import { InvoiceRepository } from './modules/invoices/invoice.repository';
import { InvoiceService } from './modules/invoices/invoice.service';
import { MerchantRepository } from './modules/merchants/merchant.repository';
import { MerchantService } from './modules/merchants/merchant.service';
import { NotificationController } from './modules/notifications/notification.controller';
import { NotificationRepository } from './modules/notifications/notification.repository';
import { NotificationService } from './modules/notifications/notification.service';
import { PaymentIntentRepository } from './modules/payment-intents/payment-intent.repository';
import { PaymentIntentService } from './modules/payment-intents/payment-intent.service';
import { PaymentProcessor } from './modules/payment-intents/payment-processor';
import { PaymentMethodRepository } from './modules/payment-methods/payment-method.repository';
import { PaymentMethodService } from './modules/payment-methods/payment-method.service';
import { PlanRepository } from './modules/plans/plan.repository';
import { PlanService } from './modules/plans/plan.service';
import { RefundRepository } from './modules/refunds/refund.repository';
import { RefundService } from './modules/refunds/refund.service';
import { SubscriptionRepository } from './modules/subscriptions/subscription.repository';
import { SubscriptionService } from './modules/subscriptions/subscription.service';
import { TransactionRepository } from './modules/transactions/transaction.repository';
import { TransactionService } from './modules/transactions/transaction.service';
import { WalletRepository } from './modules/wallets/wallet.repository';
import { WalletService } from './modules/wallets/wallet.service';
import { WebhookController } from './modules/webhooks/webhook.controller';
import { WebhookRepository } from './modules/webhooks/webhook.repository';
import { WebhookService } from './modules/webhooks/webhook.service';

export interface Container {
  auditService: AuditService;
  auditController: AuditController;
  notificationService: NotificationService;
  notificationController: NotificationController;
  webhookService: WebhookService;
  webhookController: WebhookController;
  transactionService: TransactionService;
  walletService: WalletService;
  merchantService: MerchantService;
  authService: AuthService;
  authController: AuthController;
  apiKeyService: ApiKeyService;
  customerService: CustomerService;
  paymentMethodService: PaymentMethodService;
  fraudService: FraudService;
  paymentProcessor: PaymentProcessor;
  paymentIntentService: PaymentIntentService;
  invoiceService: InvoiceService;
  planService: PlanService;
  subscriptionService: SubscriptionService;
  checkoutService: CheckoutService;
  refundService: RefundService;
  disputeService: DisputeService;
  adminService: AdminService;
}

// Composition root. Everything is wired explicitly: constructor injection,
// no reflection, no magic — the dependency graph is this file.
export function buildContainer(bus: MessageBus = messageBus): Container {
  const auditRepository = new AuditRepository(prisma);
  const auditService = new AuditService(auditRepository);
  const auditController = new AuditController(auditService);

  const notificationRepository = new NotificationRepository(prisma);
  const notificationService = new NotificationService(notificationRepository, bus);
  const notificationController = new NotificationController(notificationService);

  const webhookRepository = new WebhookRepository(prisma);
  const webhookService = new WebhookService(webhookRepository, bus);
  const webhookController = new WebhookController(webhookService);

  const transactionRepository = new TransactionRepository(prisma);
  const transactionService = new TransactionService(transactionRepository);

  const walletRepository = new WalletRepository(prisma);
  const walletService = new WalletService(walletRepository, transactionService);

  const merchantRepository = new MerchantRepository(prisma);
  const merchantService = new MerchantService(merchantRepository, walletService, auditService);

  const authRepository = new AuthRepository(prisma);
  const authService = new AuthService(authRepository, bus, auditService);
  const authController = new AuthController(authService);

  const apiKeyRepository = new ApiKeyRepository(prisma);
  const apiKeyService = new ApiKeyService(apiKeyRepository, auditService);

  const customerRepository = new CustomerRepository(prisma);
  const customerService = new CustomerService(customerRepository, webhookService, auditService);

  const paymentMethodRepository = new PaymentMethodRepository(prisma);
  const paymentMethodService = new PaymentMethodService(paymentMethodRepository, customerService);

  const fraudRepository = new FraudRepository(prisma);
  const fraudService = new FraudService(fraudRepository, paymentMethodRepository);

  const paymentIntentRepository = new PaymentIntentRepository(prisma);
  const invoiceRepository = new InvoiceRepository(prisma);
  const subscriptionRepository = new SubscriptionRepository(prisma);

  const paymentProcessor = new PaymentProcessor(
    paymentIntentRepository,
    invoiceRepository,
    subscriptionRepository,
    walletService,
    transactionService,
    webhookService,
    notificationService,
    bus,
  );

  const paymentIntentService = new PaymentIntentService(
    paymentIntentRepository,
    merchantService,
    customerService,
    paymentMethodService,
    fraudService,
    webhookService,
    auditService,
    bus,
  );

  const invoiceService = new InvoiceService(
    invoiceRepository,
    merchantService,
    customerService,
    paymentMethodRepository,
    paymentIntentRepository,
    paymentProcessor,
    webhookService,
    bus,
  );

  const planRepository = new PlanRepository(prisma);
  const planService = new PlanService(planRepository, merchantService);

  const subscriptionService = new SubscriptionService(
    subscriptionRepository,
    merchantService,
    customerService,
    planService,
    paymentMethodService,
    paymentMethodRepository,
    invoiceService,
    webhookService,
    auditService,
    bus,
  );

  const checkoutRepository = new CheckoutRepository(prisma);
  const checkoutService = new CheckoutService(
    checkoutRepository,
    merchantService,
    customerService,
    paymentMethodService,
    paymentIntentRepository,
    fraudService,
    webhookService,
    bus,
  );

  const refundRepository = new RefundRepository(prisma);
  const refundService = new RefundService(
    refundRepository,
    paymentIntentRepository,
    walletService,
    walletRepository,
    transactionService,
    webhookService,
    notificationService,
    auditService,
    bus,
  );

  const disputeRepository = new DisputeRepository(prisma);
  const disputeService = new DisputeService(
    disputeRepository,
    paymentIntentRepository,
    walletService,
    walletRepository,
    transactionService,
    webhookService,
    notificationService,
    auditService,
  );

  const adminRepository = new AdminRepository(prisma);
  const adminService = new AdminService(
    adminRepository,
    authService,
    notificationService,
    auditService,
  );

  return {
    auditService,
    auditController,
    notificationService,
    notificationController,
    webhookService,
    webhookController,
    transactionService,
    walletService,
    merchantService,
    authService,
    authController,
    apiKeyService,
    customerService,
    paymentMethodService,
    fraudService,
    paymentProcessor,
    paymentIntentService,
    invoiceService,
    planService,
    subscriptionService,
    checkoutService,
    refundService,
    disputeService,
    adminService,
  };
}

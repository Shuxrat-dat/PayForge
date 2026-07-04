import { type WebhookDeliveryStatus } from '@prisma/client';
import { type Request, type Response } from 'express';

import { asyncHandler } from '@/shared/async-handler';
import { type PageParams } from '@/shared/pagination';

import { type CreateEndpointBody, type UpdateEndpointBody } from './webhook.schemas';
import { type WebhookService } from './webhook.service';

export class WebhookController {
  constructor(private readonly service: WebhookService) {}

  createEndpoint = asyncHandler(async (req: Request, res: Response) => {
    const endpoint = await this.service.createEndpoint(
      req.merchantId!,
      req.body as CreateEndpointBody,
    );
    res.status(201).json({ data: endpoint });
  });

  listEndpoints = asyncHandler(async (req: Request, res: Response) => {
    const endpoints = await this.service.listEndpoints(req.merchantId!);
    res.json({ data: endpoints });
  });

  getEndpoint = asyncHandler(async (req: Request, res: Response) => {
    const endpoint = await this.service.getEndpoint(req.params.id as string, req.merchantId!);
    res.json({ data: endpoint });
  });

  updateEndpoint = asyncHandler(async (req: Request, res: Response) => {
    const endpoint = await this.service.updateEndpoint(
      req.params.id as string,
      req.merchantId!,
      req.body as UpdateEndpointBody,
    );
    res.json({ data: endpoint });
  });

  deleteEndpoint = asyncHandler(async (req: Request, res: Response) => {
    await this.service.deleteEndpoint(req.params.id as string, req.merchantId!);
    res.status(204).send();
  });

  listEvents = asyncHandler(async (req: Request, res: Response) => {
    const { page, pageSize, type } = req.query as unknown as PageParams & { type?: string };
    const result = await this.service.listEvents(req.merchantId!, type, { page, pageSize });
    res.json(result);
  });

  listDeliveries = asyncHandler(async (req: Request, res: Response) => {
    const { page, pageSize, endpointId, status } = req.query as unknown as PageParams & {
      endpointId?: string;
      status?: WebhookDeliveryStatus;
    };
    const result = await this.service.listDeliveries(
      req.merchantId!,
      { endpointId, status },
      { page, pageSize },
    );
    res.json(result);
  });

  retryDelivery = asyncHandler(async (req: Request, res: Response) => {
    await this.service.retryDelivery(req.params.id as string, req.merchantId!);
    res.status(202).json({ data: { status: 'queued' } });
  });
}

import express, { Router, Request, Response, NextFunction } from 'express';
import { paymentsService, APP_RETURN_URL } from './payments.service.js';
import { sendSuccess } from '../../middleware/response-envelope.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

/**
 * Gateway-facing endpoints (no user login: authenticity comes from signatures).
 * The webhook needs the exact raw body, so this router is mounted BEFORE express.json().
 */
export const paymentsGatewayRouter = Router();

paymentsGatewayRouter.post(
  '/razorpay/webhook',
  express.raw({ type: '*/*', limit: '256kb' }),
  wrap(async (req, res) => {
    const result = await paymentsService.handleRazorpayWebhook(req.body as Buffer, req.get('x-razorpay-signature') || undefined, req.requestId);
    sendSuccess(req, res, result);
  })
);

const returnPage = (status: 'paid' | 'failed') => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Payment ${status === 'paid' ? 'successful' : 'not completed'}</title>
<meta http-equiv="refresh" content="0;url=${APP_RETURN_URL}?status=${status}"></head>
<body style="font-family:system-ui;padding:32px;text-align:center">
<h1 style="font-size:20px">${status === 'paid' ? 'Payment successful' : 'Payment not completed'}</h1>
<p><a href="${APP_RETURN_URL}?status=${status}">Return to the app</a></p></body></html>`;

paymentsGatewayRouter.get('/razorpay/callback', wrap(async (req, res) => {
  const status = await paymentsService.handleRazorpayCallback(req.query as Record<string, string>, req.requestId).catch(() => 'failed' as const);
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.type('html').send(returnPage(status));
}));

// Development/test only (404 otherwise): simulates paying the link.
paymentsGatewayRouter.get('/mock/:linkId', wrap(async (req, res) => {
  await paymentsService.mockPay(req.params.linkId, req.requestId);
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.type('html').send(returnPage('paid'));
}));

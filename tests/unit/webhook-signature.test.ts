import { signPayload, verifySignature } from '@/modules/webhooks/webhook-signature';

const SECRET = 'whsec_test_secret';
const PAYLOAD = JSON.stringify({ id: 'evt_123', type: 'payment_intent.succeeded' });

describe('webhook signatures', () => {
  it('produces a header the reference verifier accepts', () => {
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(SECRET, PAYLOAD, now);
    expect(header).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
    expect(verifySignature(SECRET, PAYLOAD, header, now)).toBe(true);
  });

  it('rejects a tampered payload', () => {
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(SECRET, PAYLOAD, now);
    expect(verifySignature(SECRET, `${PAYLOAD} `, header, now)).toBe(false);
  });

  it('rejects the wrong secret', () => {
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(SECRET, PAYLOAD, now);
    expect(verifySignature('whsec_other', PAYLOAD, header, now)).toBe(false);
  });

  it('rejects stale timestamps outside the tolerance window', () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    const header = signPayload(SECRET, PAYLOAD, past);
    expect(verifySignature(SECRET, PAYLOAD, header)).toBe(false);
  });

  it('rejects malformed headers', () => {
    expect(verifySignature(SECRET, PAYLOAD, '')).toBe(false);
    expect(verifySignature(SECRET, PAYLOAD, 't=abc,v1=def')).toBe(false);
    expect(verifySignature(SECRET, PAYLOAD, 'v1=deadbeef')).toBe(false);
  });
});

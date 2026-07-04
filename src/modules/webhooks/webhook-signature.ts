import { hmacSha256, safeEqual } from '@/shared/crypto';

export const SIGNATURE_HEADER = 'payforge-signature';
const TOLERANCE_SECONDS = 300;

export function signPayload(secret: string, payload: string, timestamp: number): string {
  const signature = hmacSha256(secret, `${timestamp}.${payload}`);
  return `t=${timestamp},v1=${signature}`;
}

// Reference implementation for consumers; also exercised by the test suite to
// guarantee the header we send stays verifiable.
export function verifySignature(
  secret: string,
  payload: string,
  header: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const parts = new Map(
    header.split(',').map((part) => {
      const [key, ...rest] = part.split('=');
      return [key ?? '', rest.join('=')] as const;
    }),
  );
  const timestamp = Number(parts.get('t'));
  const signature = parts.get('v1');
  if (!Number.isInteger(timestamp) || !signature) {
    return false;
  }
  if (Math.abs(nowSeconds - timestamp) > TOLERANCE_SECONDS) {
    return false;
  }
  const expected = hmacSha256(secret, `${timestamp}.${payload}`);
  return safeEqual(expected, signature);
}

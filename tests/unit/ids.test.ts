import { generateClientSecret, generateId, ID_PREFIX, randomAlphanumeric } from '@/shared/ids';

describe('randomAlphanumeric', () => {
  it('produces the requested length', () => {
    expect(randomAlphanumeric(24)).toHaveLength(24);
    expect(randomAlphanumeric(1)).toHaveLength(1);
  });

  it('only contains alphanumeric characters', () => {
    expect(randomAlphanumeric(200)).toMatch(/^[A-Za-z0-9]+$/);
  });

  it('does not repeat across calls', () => {
    const seen = new Set(Array.from({ length: 100 }, () => randomAlphanumeric(24)));
    expect(seen.size).toBe(100);
  });
});

describe('generateId', () => {
  it('prefixes with the resource tag', () => {
    expect(generateId(ID_PREFIX.paymentIntent)).toMatch(/^pi_[A-Za-z0-9]{24}$/);
    expect(generateId(ID_PREFIX.customer)).toMatch(/^cus_[A-Za-z0-9]{24}$/);
  });
});

describe('generateClientSecret', () => {
  it('embeds the public id', () => {
    const id = generateId(ID_PREFIX.paymentIntent);
    expect(generateClientSecret(id)).toMatch(new RegExp(`^${id}_secret_[A-Za-z0-9]{24}$`));
  });
});

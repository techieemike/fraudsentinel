import { createHash } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { IngestTransactionDto } from './transaction-event';
import {
  canonicalTransaction,
  transactionPayloadHash,
} from './transaction-payload';

describe('Transaction country contract', () => {
  const input = {
    eventId: '0c29286a-8747-484c-81eb-adc7771482c3',
    merchantId: 'merchant-a',
    transactionRef: 'payment-one',
    amount: '100.00',
    currency: 'NGN',
    timestamp: '2026-11-14T09:00:00Z',
  };

  function validate(countryInput: object) {
    return validateSync(
      plainToInstance(IngestTransactionDto, countryInput),
      {
        whitelist: true,
        forbidNonWhitelisted: true,
      },
    );
  }

  it('accepts an explicit Nigerian country code', () => {
    expect(validate({ ...input, country: 'NG' })).toEqual([]);
  });

  it('accepts a supplied foreign country independently of currency', () => {
    expect(validate({ ...input, country: 'GB' })).toEqual([]);
  });

  it('accepts historical transactions without country', () => {
    expect(validate(input)).toEqual([]);
  });

  it.each(['Nigeria', 'ng', '', 'NGA', '12', null, 123])(
    'rejects malformed country %p',
    (country) => {
      expect(
        validate({ ...input, country }).some(
          (error) => error.property === 'country',
        ),
      ).toBe(true);
    },
  );

  it('preserves country and channel in the canonical payload', () => {
    expect(
      canonicalTransaction({
        ...input,
        country: 'NG',
        paymentChannel: 'USSD',
      }),
    ).toEqual(
      expect.objectContaining({
        country: 'NG',
        paymentChannel: 'USSD',
      }),
    );
  });

  it('preserves historical hashes when country is absent', () => {
    const historicalPayload = {
      amount: '100.00',
      currency: 'NGN',
      eventId: input.eventId,
      merchantId: input.merchantId,
      synthetic: false,
      timestamp: '2026-11-14T09:00:00.000Z',
      transactionRef: input.transactionRef,
    };

    const historicalHash = createHash('sha256')
      .update(JSON.stringify(historicalPayload))
      .digest('hex');

    expect(transactionPayloadHash(input)).toBe(historicalHash);

    expect(
      transactionPayloadHash({ ...input, country: undefined }),
    ).toBe(historicalHash);
  });

  it('includes supplied country in payload identity', () => {
    expect(
      transactionPayloadHash({ ...input, country: 'NG' }),
    ).not.toBe(
      transactionPayloadHash({ ...input, country: 'GB' }),
    );

    expect(
      transactionPayloadHash({ ...input, country: 'NG' }),
    ).not.toBe(transactionPayloadHash(input));
  });
});
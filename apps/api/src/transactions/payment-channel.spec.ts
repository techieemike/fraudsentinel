import {
  canonicalPaymentChannel,
  displayPaymentChannel,
  paymentChannelFilterValues,
} from './payment-channel';

describe('payment channel normalisation', () => {
  it.each([
    ['momo', 'Mobile Money'],
    ['mobile_money', 'Mobile Money'],
    ['Mobile Money', 'Mobile Money'],
    ['debit card', 'Card'],
    ['wire', 'Bank Transfer'],
    ['wire transfer', 'Bank Transfer'],
    ['USSD', 'USSD'],
    ['crypto', 'Crypto'],
  ])('maps %s to %s', (input, expected) => {
    expect(canonicalPaymentChannel(input)).toBe(expected);
  });

  it('keeps unknown values explicit and unclassified', () => {
    expect(canonicalPaymentChannel('  ')).toBeUndefined();
    expect(displayPaymentChannel(null)).toBe('Unknown / unclassified');
    expect(displayPaymentChannel('UNKNOWN')).toBe('Unknown / unclassified');
  });

  it('filters canonical and legacy values for one logical channel', () => {
    expect(paymentChannelFilterValues('Bank Transfer')).toEqual(
      expect.arrayContaining(['banktransfer', 'wire', 'wiretransfer']),
    );
    expect(paymentChannelFilterValues('momo')).toEqual(
      expect.arrayContaining(['mobilemoney']),
    );
  });
});

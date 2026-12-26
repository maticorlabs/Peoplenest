export * from '../../public/js/lib/money.js';

/** amount * numerator / denominator, rounded half away from zero, without floating point. */
export function mulDiv(amount, numerator, denominator) {
  if (denominator === 0) throw new RangeError('division by zero');
  let product = BigInt(amount) * BigInt(numerator);
  let divisor = BigInt(denominator);
  if (divisor < 0n) {
    product = -product;
    divisor = -divisor;
  }
  const negative = product < 0n;
  if (negative) product = -product;
  const result = Number((product * 2n + divisor) / (divisor * 2n));
  if (!Number.isSafeInteger(result)) throw new RangeError('amount too large');
  return negative && result !== 0 ? -result : result;
}

/** Percentages are stored as hundredths of a percent: 1250 = 12.5 % */
export const percentOf = (amount, rate) => mulDiv(amount, rate, 10_000);

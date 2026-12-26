// Money as whole minor units. Shared by server and browser.
const digitsCache = new Map();

export function currencyDigits(currency) {
  if (!digitsCache.has(currency)) {
    digitsCache.set(currency, new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits);
  }
  return digitsCache.get(currency);
}

export function isCurrency(code) {
  if (typeof code !== 'string' || !/^[A-Z]{3}$/.test(code)) return false;
  return typeof Intl.supportedValuesOf !== 'function' || Intl.supportedValuesOf('currency').includes(code);
}

/** 123456 with INR -> "1,234.56" (without the code) */
export function formatAmount(minor, currency) {
  const digits = currencyDigits(currency);
  const sign = minor < 0 ? '-' : '';
  const text = String(Math.abs(minor)).padStart(digits + 1, '0');
  const whole = (digits ? text.slice(0, -digits) : text).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return sign + whole + (digits ? `.${text.slice(-digits)}` : '');
}

export const formatMoney = (minor, currency) => `${currency} ${formatAmount(minor, currency)}`;

/**
 * Reads what people type: 1234.5, 1,234.50, 1.234,50, 12,5.
 * Returns whole minor units or null when the text is not a clear amount.
 */
export function parseMoney(input, currency) {
  const digits = currencyDigits(currency);
  let text = String(input ?? '').trim().replace(/[\s'\u00a0\u202f]/g, '');
  if (!/^\d[\d.,]*$/.test(text) || text.length > 20) return null;
  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  let decimal = '';
  if (lastDot >= 0 && lastComma >= 0) decimal = lastDot > lastComma ? '.' : ',';
  else if (lastDot >= 0 || lastComma >= 0) {
    const mark = lastDot >= 0 ? '.' : ',';
    const parts = text.split(mark);
    const grouped = parts.length > 2 || (parts[1].length === 3 && digits !== 3 && parts[0] !== '0');
    if (!grouped) decimal = mark;
  }
  const at = decimal ? text.lastIndexOf(decimal) : text.length;
  const whole = text.slice(0, at);
  const fraction = decimal ? text.slice(at + 1) : '';
  if (decimal && (whole.includes(decimal) || fraction === '')) return null;
  if (!/^\d+$/.test(whole) && !/^\d{1,3}([.,]\d{2,3})*[.,]\d{3}$/.test(whole)) return null;
  if (!/^\d*$/.test(fraction) || fraction.length > digits) return null;
  const value = Number(whole.replace(/[.,]/g, '') + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(value) && value <= 1e13 ? value : null;
}

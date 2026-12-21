/** Known payment currencies and the decimal places their atomic units use. */
export const ASSET_DECIMALS: Readonly<Record<string, number>> = {
  USD: 6,
  USDC: 6,
  USDT: 6,
  DAI: 6,
  EUR: 2,
  GBP: 2,
  BTC: 8,
  ETH: 18,
  NEAR: 24,
};

export function assetDecimals(currency: string): number | undefined {
  return ASSET_DECIMALS[currency];
}

export class AmountConversionError extends Error {
  readonly code: "invalid_decimal" | "too_many_decimals" | "unknown_currency";

  constructor(code: AmountConversionError["code"], message: string) {
    super(message);
    this.code = code;
    this.name = "AmountConversionError";
  }
}

/**
 * Convert a human decimal string to an atomic integer string using exact string math.
 * `$50` on a 6-decimal asset becomes `"50000000"`. No floating-point value is used.
 */
export function decimalToAtomicString(amount: string, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 24) {
    throw new AmountConversionError("invalid_decimal", "decimals must be an integer from 0 to 24");
  }
  if (!/^\d+(\.\d+)?$/.test(amount)) {
    throw new AmountConversionError("invalid_decimal", "amount must be a non-negative decimal string");
  }
  const [wholeRaw, fraction = ""] = amount.split(".");
  const whole = (wholeRaw ?? "0").replace(/^0+(?=\d)/, "") || "0";
  if (fraction.length > decimals) {
    throw new AmountConversionError(
      "too_many_decimals",
      `amount has more than ${decimals} decimal places`,
    );
  }
  const padded = fraction.padEnd(decimals, "0");
  const digits = `${whole}${padded}`.replace(/^0+(?=\d)/, "") || "0";
  return digits;
}

export function decimalToAtomicForCurrency(amount: string, currency: string): string {
  const decimals = assetDecimals(currency);
  if (decimals === undefined) {
    throw new AmountConversionError("unknown_currency", `no decimal table entry for ${currency}`);
  }
  return decimalToAtomicString(amount, decimals);
}

const MICRO_CENTS_IN_CENT = 1_000_000n;

export function formatUsd(value: bigint): string {
  const isNegative = value < 0n;
  const absValue = isNegative ? -value : value;

  const roundedCents = (absValue + MICRO_CENTS_IN_CENT / 2n) / MICRO_CENTS_IN_CENT;
  const dollars = roundedCents / 100n;
  const cents = roundedCents % 100n;

  const dollarsText = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(dollars);

  const centsText = cents.toString().padStart(2, "0");
  const sign = isNegative ? "-" : "";

  return `${sign}$${dollarsText}.${centsText}`;
}

export function formatRatio(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

import type { QuoteResponse } from "../relay-api.js";

/**
 * Slim fee breakdown for tool output. totalUsd is the net USD the user pays in Relay fees:
 * costs are negative and sponsorship positive, so it negates their sum. Origin gas is separate.
 */
export function summarizeQuoteFees({ fees, originGas }: QuoteResponse) {
  const components = { execution: fees.execution, swap: fees.swap, platform: fees.platform, app: fees.app, sponsored: fees.sponsored };
  const total = Object.values(components).reduce((sum, c) => sum + (parseFloat(c.usd ?? "0") || 0), 0);
  return {
    totalUsd: (total === 0 ? 0 : -total).toFixed(4),
    currency: fees.currency.symbol,
    ...Object.fromEntries(
      Object.entries(components).map(([name, c]) => [name, { formatted: c.amountFormatted, usd: c.usd }])
    ),
    ...(originGas
      ? { originGas: { formatted: originGas.amountFormatted, symbol: originGas.currency.symbol, usd: originGas.amountUsd } }
      : {}),
  };
}

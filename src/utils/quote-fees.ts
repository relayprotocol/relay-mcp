import type { QuoteResponse } from "../relay-api.js";

/**
 * Slim fee breakdown for tool output. totalUsd is the net USD the user pays in Relay fees:
 * costs are negative and sponsorship positive, so it negates their sum. Origin gas is separate.
 * totalUsd is null when any component has no USD price.
 */
export function summarizeQuoteFees({ fees, originGas }: QuoteResponse) {
  const components = { execution: fees.execution, swap: fees.swap, platform: fees.platform, app: fees.app, sponsored: fees.sponsored };
  const priced = Object.values(components).every((c) => c.usd !== null);
  const total = Object.values(components).reduce((sum, c) => sum + (parseFloat(c.usd ?? "0") || 0), 0);
  return {
    totalUsd: priced ? (total === 0 ? 0 : -total).toFixed(4) : null,
    currency: fees.currency.symbol,
    ...Object.fromEntries(
      Object.entries(components).map(([name, c]) => [name, { formatted: c.amountFormatted, usd: c.usd }])
    ),
    ...(originGas
      ? { originGas: { formatted: originGas.amountFormatted, symbol: originGas.currency.symbol, usd: originGas.amountUsd } }
      : {}),
  };
}

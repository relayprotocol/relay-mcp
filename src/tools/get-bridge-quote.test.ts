import { describe, it, expect, vi, beforeEach } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// Only the Relay API is mocked: chain resolution, token resolution and the
// deep link run for real against fixture data shaped like the live API.
vi.mock("../relay-api.js", () => ({
  getChains: vi.fn(),
  getCurrencies: vi.fn(),
  getQuote: vi.fn(),
}));

import { getChains, getCurrencies, getQuote, type CurrencyEntry } from "../relay-api.js";
import { register } from "./get-bridge-quote.js";

const SENDER = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const NATIVE_EVM = "0x0000000000000000000000000000000000000000";
const NATIVE_SVM = "11111111111111111111111111111111";
const USDC_ETHEREUM = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const USDC_SOLANA = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const CHAINS = [
  { id: 1, name: "ethereum", displayName: "Ethereum", vmType: "evm" },
  { id: 8453, name: "base", displayName: "Base", vmType: "evm" },
  { id: 56, name: "bsc", displayName: "BNB Smart Chain", vmType: "evm" },
  { id: 999, name: "hyperevm", displayName: "HyperEVM", vmType: "evm" },
  { id: 792703809, name: "solana", displayName: "Solana", vmType: "svm" },
];

// Symbols, addresses and search order as returned by POST /currencies/v2.
const CURRENCIES = [
  [1, "ETH", NATIVE_EVM],
  [1, "USDC", USDC_ETHEREUM.toLowerCase()],
  [8453, "ETH", NATIVE_EVM],
  [8453, "USDC", USDC_BASE.toLowerCase()],
  [8453, "axlUSDC", "0xeb466342c4d449bc9f53a865d5cb90586f405215"],
  [8453, "HYPE", "0x50e755613c167098335c6ed25aa05a0da22ad308"],
  [56, "BNB", NATIVE_EVM],
  [56, "ETHM", "0x0b33542240d6fa323c796749f6d6869fdb7f13ca"],
  [56, "WETH", "0x2170ed0880ac9a755fd29b2688956bd959f933f8"],
  [999, "HYPE", NATIVE_EVM],
  [792703809, "SOL", NATIVE_SVM],
  [792703809, "USDC", USDC_SOLANA],
].map(([chainId, symbol, address]) => ({
  chainId,
  symbol,
  address,
  name: symbol,
  decimals: 18,
  vmType: chainId === 792703809 ? "svm" : "evm",
})) as CurrencyEntry[];

function listed(chainId: number, address: string) {
  return CURRENCIES.find(
    (c) => c.chainId === chainId && c.address.toLowerCase() === address.toLowerCase()
  );
}

type Handler = (args: Record<string, unknown>) => Promise<any>;
let handler: Handler;
register({
  tool: (_name: string, _desc: string, _schema: unknown, h: Handler) => {
    handler = h;
  },
} as unknown as McpServer);

function bridge(currency: string, originChainId: number, destinationChainId: number) {
  return handler({
    originChainId,
    destinationChainId,
    currency,
    amount: "1000000",
    sender: SENDER,
    tradeType: "EXACT_INPUT",
  });
}

function quotedCurrencies() {
  const { originCurrency, destinationCurrency } = vi.mocked(getQuote).mock.calls[0][0];
  return { originCurrency, destinationCurrency };
}

function deepLinkCurrencies(result: any) {
  const link = result.content.find((c: any) => c.type === "resource_link");
  const url = new URL(link.uri);
  return { from: url.searchParams.get("fromCurrency"), to: url.searchParams.get("toCurrency") };
}

beforeEach(() => {
  vi.mocked(getChains).mockReset().mockResolvedValue({ chains: CHAINS } as any);
  vi.mocked(getCurrencies).mockReset().mockImplementation(async ({ chainIds, term, address }) =>
    CURRENCIES.filter(
      (c) =>
        (!chainIds || chainIds.includes(c.chainId)) &&
        (!address || c.address.toLowerCase() === address.toLowerCase()) &&
        (!term || c.symbol.toLowerCase().includes(term.toLowerCase()))
    )
  );
  vi.mocked(getQuote).mockReset().mockImplementation(async (req) => {
    const amount = { amount: "1", amountFormatted: "1.0", amountUsd: "1.00" };
    const fee = { usd: "0", amount: "0", amountFormatted: "0" };
    return {
      requestId: "0xabc",
      steps: [],
      details: {
        currencyIn: { currency: listed(req.originChainId, req.originCurrency), ...amount },
        currencyOut: { currency: listed(req.destinationChainId, req.destinationCurrency), ...amount },
        timeEstimate: 10,
      },
      fees: { execution: fee, swap: fee, platform: fee, app: fee, sponsored: fee, currency: { symbol: "ETH" } },
    } as any;
  });
});

describe("get_bridge_quote resolves the destination currency on the destination chain", () => {
  it("bridges a USDC symbol to the destination chain's own USDC in the quote and the deep link", async () => {
    const result = await bridge("USDC", 1, 8453);

    expect(result.isError).toBeUndefined();
    expect(quotedCurrencies()).toEqual({ originCurrency: USDC_ETHEREUM, destinationCurrency: USDC_BASE });
    expect(deepLinkCurrencies(result)).toEqual({ from: USDC_ETHEREUM, to: USDC_BASE });
    expect(result.content[0].text).toContain("USDC (chain 1) → 1.0 USDC (chain 8453)");
  });

  it("maps an explicit origin token address to the same token on the destination chain", async () => {
    const result = await bridge(USDC_ETHEREUM, 1, 8453);

    expect(result.isError).toBeUndefined();
    expect(quotedCurrencies()).toEqual({ originCurrency: USDC_ETHEREUM, destinationCurrency: USDC_BASE });
    expect(deepLinkCurrencies(result).to).toBe(USDC_BASE);
  });

  it("maps an explicit address across VMs, from Ethereum USDC to Solana USDC", async () => {
    const result = await bridge(USDC_ETHEREUM, 1, 792703809);

    expect(result.isError).toBeUndefined();
    expect(quotedCurrencies().destinationCurrency).toBe(USDC_SOLANA);
  });

  it("bridges native ETH to native ETH on a chain whose native is also ETH", async () => {
    for (const currency of ["ETH", NATIVE_EVM, "native"]) {
      vi.mocked(getQuote).mockClear();
      const result = await bridge(currency, 1, 8453);

      expect(result.isError).toBeUndefined();
      expect(quotedCurrencies()).toEqual({ originCurrency: NATIVE_EVM, destinationCurrency: NATIVE_EVM });
    }
  });

  it("refuses to turn the native sentinel into BNB when bridging ETH to BSC", async () => {
    const result = await bridge(NATIVE_EVM, 1, 56);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Cannot bridge ETH from chain 1 to chain 56");
    expect(result.content[0].text).toContain("get_swap_quote");
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("refuses when the destination native has a different symbol than the origin token", async () => {
    // HyperEVM's native is HYPE, but it is not in the resolver's native-symbol
    // overrides, so "ETH" resolves to its native sentinel. Currency metadata
    // catches the mismatch.
    const result = await bridge("ETH", 1, 999);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("resolves to HYPE");
    expect(getQuote).not.toHaveBeenCalled();
  });
});

describe("get_bridge_quote fails closed on currencies it cannot match exactly", () => {
  it("rejects a symbol that resolves to a different token on the origin chain", async () => {
    // "ETH" maps to HyperEVM's native sentinel, which is HYPE, and Base lists a
    // HYPE token, so without an origin check this quotes a HYPE transfer.
    const result = await bridge("ETH", 999, 8453);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(`Token "ETH" resolves to HYPE (${NATIVE_EVM}) on chain 999`);
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("rejects a symbol with no listing at all", async () => {
    const result = await bridge("FOO", 1, 8453);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Token "FOO" not found on chain 1');
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("rejects an origin symbol that only partially matches instead of picking the first hit", async () => {
    const result = await bridge("USD", 1, 8453);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Token "USD" not found on chain 1');
    expect(result.content[0].text).toContain(`USDC (${USDC_ETHEREUM.toLowerCase()})`);
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("rejects a destination with only near matches instead of picking the first hit", async () => {
    // Live search for "ETH" on BSC returns ETHM before WETH, and no "ETH".
    const result = await bridge("ETH", 8453, 56);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Cannot bridge ETH from chain 8453 to chain 56");
    expect(result.content[0].text).toContain("Closest matches: ETHM");
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("rejects an explicit address that Relay does not list on the origin chain", async () => {
    const result = await bridge("0x1111111111111111111111111111111111111111", 1, 8453);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("is not a Relay-listed currency on chain 1");
    expect(getQuote).not.toHaveBeenCalled();
  });
});

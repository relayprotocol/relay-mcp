import { describe, it, expect, vi, beforeEach } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// Only the Relay API is mocked: chain resolution, token resolution and the
// deep link run for real against fixtures copied from live GET /chains and
// POST /currencies/v2 responses.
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
const NATIVE_BTC = "bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8";
const USDC_ETHEREUM = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const USDC_SOLANA = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDT0_HYPEREVM = "0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb";
const CBBTC_BASE = "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf";
const SOL_BASE = "0x311935cd80b76769bf2ecc9d8ab7635b2139cf82";

// Lookalikes: verified or not, listed under a real asset's ticker, but not
// that asset. A ticker match routed bridges into each of these.
const PUMP_ETH_SOLANA = "5qpQm1W8g7S5oQGpYfbY3QRcFDyy1P9WLrMtAc1apump";
const BNB_CTO_SOLANA = "9Dgbbpw1jL9BWKXNk5S5GezHgSd1QzGwDmZz66Dppump";
const BNB_LOOKALIKE_BASE = "0x78b6091ce014a322e808b6b1fee6aa61d161bc21";
const HYPE_LOOKALIKE_BASE = "0x50e755613c167098335c6ed25aa05a0da22ad308";
const HYPE_UNVERIFIED_BASE = "0x01a1c61fd493ca2652a97cccf767056359493674";
const HYPE_LOOKALIKE_ETHEREUM = "0x24d86df61479982c90d2977f4ba839496895559d";
const BTC_LOOKALIKE_ETHEREUM = "0xc0bc84e95864bdfdcd1ccfb8a3aa522e79ca1410";
const AVAX_UNVERIFIED_ETHEREUM = "0xed04c130cd487e6c559cf3f102a63d6750807926";
const DAI_LOOKALIKE_SOLANA = "DAh14DmSy4DWJmwHByXzHUUts5ozwXQJTrhgAZYApNc1";
const USDT_NONCANONICAL_HYPEREVM = "0xbf2d3b1a37d54ce86d0e1455884da875a97c87a8";

type Currency = [id: string, symbol: string, address: string];

function chain(id: number, name: string, vmType: string, native: Currency, erc20: Currency[] = []) {
  const currency = ([cid, symbol, address]: Currency) => ({ id: cid, symbol, name: symbol, address, decimals: 18 });
  return { id, name, displayName: name, vmType, currency: currency(native), erc20Currencies: erc20.map(currency) };
}

const CHAINS = [
  chain(1, "ethereum", "evm", ["eth", "ETH", NATIVE_EVM], [
    ["weth", "WETH", "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"],
    ["usdc", "USDC", USDC_ETHEREUM.toLowerCase()],
    ["usdt", "USDT", "0xdac17f958d2ee523a2206206994597c13d831ec7"],
    ["dai", "DAI", "0x6b175474e89094c44da98b954eedeac495271d0f"],
  ]),
  chain(10, "optimism", "evm", ["eth", "ETH", NATIVE_EVM], [
    ["usdc", "USDC", "0x0b2c639c533813f4aa9d7837caf62653d097ff85"],
  ]),
  chain(8453, "base", "evm", ["eth", "ETH", NATIVE_EVM], [
    ["btc", "cbBTC", CBBTC_BASE],
    ["usdc", "USDC", USDC_BASE],
    ["sol", "SOL", SOL_BASE],
  ]),
  chain(56, "bsc", "evm", ["bnb", "BNB", NATIVE_EVM], [
    ["usdt", "USDT", "0x55d398326f99059ff775485246999027b3197955"],
  ]),
  chain(999, "hyperevm", "evm", ["hype", "HYPE", NATIVE_EVM], [
    ["usdt", "USD₮0", USDT0_HYPEREVM],
    ["usdc", "USDC", "0xb88339cb7199b77e23db6e890353e22632ba630f"],
  ]),
  chain(99901, "elysium", "evm", ["hype", "HYPE", NATIVE_EVM]),
  chain(43114, "avalanche", "evm", ["avax", "AVAX", NATIVE_EVM]),
  chain(8253038, "bitcoin", "bvm", ["btc", "BTC", NATIVE_BTC]),
  chain(792703809, "solana", "svm", ["sol", "SOL", NATIVE_SVM], [["usdc", "USDC", USDC_SOLANA]]),
];

const CURRENCIES = [
  ...CHAINS.flatMap((c) =>
    [c.currency, ...c.erc20Currencies].map((cur) => ({ ...cur, chainId: c.id, verified: true }))
  ),
  { chainId: 792703809, symbol: "ETH", address: PUMP_ETH_SOLANA, verified: true },
  { chainId: 792703809, symbol: "BNB", address: BNB_CTO_SOLANA, verified: true },
  { chainId: 792703809, symbol: "DAI", address: DAI_LOOKALIKE_SOLANA, verified: true },
  { chainId: 8453, symbol: "BNB", address: BNB_LOOKALIKE_BASE, verified: true },
  { chainId: 8453, symbol: "HYPE", address: HYPE_LOOKALIKE_BASE, verified: true },
  { chainId: 8453, symbol: "HYPE", address: HYPE_UNVERIFIED_BASE, verified: false },
  { chainId: 1, symbol: "HYPE", address: HYPE_LOOKALIKE_ETHEREUM, verified: true },
  { chainId: 1, symbol: "btc", address: BTC_LOOKALIKE_ETHEREUM, verified: true },
  { chainId: 1, symbol: "AVAX", address: AVAX_UNVERIFIED_ETHEREUM, verified: false },
  { chainId: 999, symbol: "USDT", address: USDT_NONCANONICAL_HYPEREVM, verified: true },
].map(({ chainId, symbol, address, verified }) => ({
  chainId,
  symbol,
  address,
  name: symbol,
  decimals: 18,
  vmType: CHAINS.find((c) => c.id === chainId)!.vmType,
  metadata: { verified },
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
  vi.mocked(getCurrencies).mockReset().mockImplementation(async ({ chainIds, term, address, verified }) =>
    CURRENCIES.filter(
      (c) =>
        (!chainIds || chainIds.includes(c.chainId)) &&
        (!address || c.address.toLowerCase() === address.toLowerCase()) &&
        (!term || c.symbol.toLowerCase().includes(term.toLowerCase())) &&
        (!verified || c.metadata?.verified)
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

describe("get_bridge_quote bridges into Relay's matching currency on the destination chain", () => {
  it("bridges USDC to the destination chain's own USDC in the quote and the deep link", async () => {
    const result = await bridge("USDC", 1, 8453);

    expect(result.isError).toBeUndefined();
    expect(quotedCurrencies()).toEqual({ originCurrency: USDC_ETHEREUM.toLowerCase(), destinationCurrency: USDC_BASE });
    expect(deepLinkCurrencies(result)).toEqual({ from: USDC_ETHEREUM.toLowerCase(), to: USDC_BASE });
    expect(result.content[0].text).toContain("USDC (chain 1) → 1.0 USDC (chain 8453)");
  });

  it("maps an explicit checksummed origin address to the same currency on the destination chain", async () => {
    const result = await bridge(USDC_ETHEREUM, 1, 8453);

    expect(result.isError).toBeUndefined();
    expect(quotedCurrencies().destinationCurrency).toBe(USDC_BASE);
    expect(deepLinkCurrencies(result).to).toBe(USDC_BASE);
  });

  it("maps an explicit address across VMs, from Ethereum USDC to Solana USDC", async () => {
    const result = await bridge(USDC_ETHEREUM, 1, 792703809);

    expect(result.isError).toBeUndefined();
    expect(quotedCurrencies().destinationCurrency).toBe(USDC_SOLANA);
  });

  it.each(["ETH", NATIVE_EVM, "NATIVE", "gas"])("keeps %s native between two ETH-native chains", async (currency) => {
    const result = await bridge(currency, 1, 8453);

    expect(result.isError).toBeUndefined();
    expect(quotedCurrencies()).toEqual({ originCurrency: NATIVE_EVM, destinationCurrency: NATIVE_EVM });
  });

  it.each([
    ["USDT, Ethereum → HyperEVM, into USD₮0 rather than the other USDT listing", "USDT", 1, 999, USDT0_HYPEREVM],
    ["BTC, Bitcoin → Base, into cbBTC", "BTC", 8253038, 8453, CBBTC_BASE],
    ["SOL, Solana → Base, into Relay's SOL on Base", "SOL", 792703809, 8453, SOL_BASE],
  ])("follows Relay's currency id when symbols differ: %s", async (_label, currency, origin, destination, expected) => {
    const result = await bridge(currency, origin, destination);

    expect(result.isError).toBeUndefined();
    expect(quotedCurrencies().destinationCurrency).toBe(expected);
  });
});

// Routes from Security's and QA's live probes of 5fc82db. Each one quoted a
// token that only shared a ticker with the input, or swapped into the
// destination's native token. Every one must fail before a quote is requested.
describe("get_bridge_quote fails closed when Relay has no matching currency on both chains", () => {
  it.each([
    ["ETH, Ethereum → Solana (pump.fun ETH)", "ETH", 1, 792703809],
    ["NATIVE, Ethereum → Solana", "NATIVE", 1, 792703809],
    ["GAS, Ethereum → Solana", "GAS", 1, 792703809],
    ["zero address, Ethereum → Solana", NATIVE_EVM, 1, 792703809],
    ["ETH, Optimism → Solana", "ETH", 10, 792703809],
    ["zero address, Base → Solana", NATIVE_EVM, 8453, 792703809],
    ["ETH, Ethereum → BSC (the DX-2051 native swap)", NATIVE_EVM, 1, 56],
    ["ETH, Base → BSC", "ETH", 8453, 56],
    ["BNB, BSC → Solana (BNB CTO)", "BNB", 56, 792703809],
    ["BNB, BSC → Base (lookalike BNB)", "BNB", 56, 8453],
    ["NATIVE, BSC → Ethereum", "NATIVE", 56, 1],
    ["HYPE, HyperEVM → Ethereum (HypeToken.vip)", "HYPE", 999, 1],
    ["NATIVE, HyperEVM → Ethereum", "NATIVE", 999, 1],
    ["HYPE, HyperEVM → Base (lookalike HYPE)", "HYPE", 999, 8453],
    ["zero address, HyperEVM → Base", NATIVE_EVM, 999, 8453],
    ["HYPE, HyperEVM → Solana", "HYPE", 999, 792703809],
    ["ETH, HyperEVM → Elysium (ETH is not HyperEVM's native)", "ETH", 999, 99901],
    ["AVAX, Avalanche → Ethereum (unverified AVAX)", "AVAX", 43114, 1],
    ["AVAX, Avalanche → Solana", "AVAX", 43114, 792703809],
    ["DAI, Ethereum → Solana (lookalike DAI)", "DAI", 1, 792703809],
    ["BTC, Bitcoin → Ethereum (lowercase btc token)", "BTC", 8253038, 1],
    ["SOL, Solana → Ethereum", "SOL", 792703809, 1],
    ["pump.fun ETH mint, Solana → Ethereum", PUMP_ETH_SOLANA, 792703809, 1],
    ["lookalike HYPE address, Base → HyperEVM", HYPE_LOOKALIKE_BASE, 8453, 999],
    ["unverified HYPE address, Base → HyperEVM", HYPE_UNVERIFIED_BASE, 8453, 999],
    ["non-canonical USDT address, HyperEVM → Ethereum", USDT_NONCANONICAL_HYPEREVM, 999, 1],
  ])("%s", async (_label, currency, origin, destination) => {
    const result = await bridge(currency, origin, destination);

    expect(result.isError).toBe(true);
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("names the missing currency and points to get_swap_quote", async () => {
    const result = await bridge("ETH", 1, 792703809);

    expect(result.content[0].text).toContain(
      "Cannot bridge ETH from chain 1 to chain 792703809: Relay lists no ETH currency on chain 792703809"
    );
    expect(result.content[0].text).toContain("get_swap_quote");
  });

  it("lists the bridgeable currencies when the origin token is not one of them", async () => {
    const result = await bridge(PUMP_ETH_SOLANA, 792703809, 1);

    expect(result.content[0].text).toContain(`Token ${PUMP_ETH_SOLANA} is not a bridgeable Relay currency on chain 792703809`);
    expect(result.content[0].text).toContain(`SOL (${NATIVE_SVM}), USDC (${USDC_SOLANA})`);
  });
});

describe("get_bridge_quote fails closed on symbols it cannot match exactly", () => {
  it.each([
    ["a symbol with no listing", "FOO"],
    ["a partial match", "USD"],
  ])("rejects %s", async (_label, currency) => {
    const result = await bridge(currency, 1, 8453);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(`Token "${currency}" not found on chain 1`);
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("rejects an explicit address that Relay does not list on the origin chain", async () => {
    const result = await bridge("0x1111111111111111111111111111111111111111", 1, 8453);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("is not a bridgeable Relay currency on chain 1");
    expect(getQuote).not.toHaveBeenCalled();
  });
});

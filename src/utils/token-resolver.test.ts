import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the Relay API so resolution is deterministic and offline. Fixtures are
// copied from live GET /chains and POST /currencies/v2 responses.
vi.mock("../relay-api.js", () => ({
  getChains: vi.fn(),
  getCurrencies: vi.fn(),
}));

import { resolveTokenAddress } from "./token-resolver.js";
import { getChains, getCurrencies, type CurrencyEntry } from "../relay-api.js";

const mockGetCurrencies = vi.mocked(getCurrencies);

const NATIVE_EVM = "0x0000000000000000000000000000000000000000";
const USDC_ETHEREUM = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const USDT_BSC = "0x55d398326f99059ff775485246999027b3197955";
const USDC_SOLANA = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDC_PERPS_HYPERLIQUID = "0x00000000000000000000000000000000";
const WETH_BSC = "0x2170ed0880ac9a755fd29b2688956bd959f933f8";

type Currency = [id: string, symbol: string, address: string];
function chain(id: number, native: Currency, erc20: Currency[] = []) {
  const currency = ([cid, symbol, address]: Currency) => ({ id: cid, symbol, name: symbol, address, decimals: 18 });
  return { id, currency: currency(native), erc20Currencies: erc20.map(currency) };
}

const CHAINS = [
  chain(1, ["eth", "ETH", NATIVE_EVM], [["usdc", "USDC", USDC_ETHEREUM]]),
  chain(56, ["bnb", "BNB", NATIVE_EVM], [["usdt", "USDT", USDT_BSC]]),
  chain(999, ["hype", "HYPE", NATIVE_EVM]),
  chain(1337, ["usdc", "USDC", USDC_PERPS_HYPERLIQUID]),
  chain(33003, ["usdt", "USDT", "1"], [["usdt", "USDT", "1"]]),
  chain(728126428, ["trx", "TRX", "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb"]),
  chain(792703809, ["sol", "SOL", "11111111111111111111111111111111"], [["usdc", "USDC", USDC_SOLANA]]),
];

function listing(chainId: number, symbol: string, name: string, address: string, verified = true) {
  return { chainId, symbol, name, address, decimals: 18, vmType: "evm", metadata: { verified } } as CurrencyEntry;
}

/** Serve these /currencies/v2 search results, honoring the verified filter. */
function search(...entries: CurrencyEntry[]) {
  mockGetCurrencies.mockImplementation(async ({ verified }) =>
    entries.filter((e) => !verified || e.metadata?.verified)
  );
}

beforeEach(() => {
  vi.mocked(getChains).mockResolvedValue({ chains: CHAINS } as any);
  mockGetCurrencies.mockReset().mockResolvedValue([]);
});

describe("resolveTokenAddress — addresses and native aliases", () => {
  it("passes a full 40-hex EVM address through unchanged", async () => {
    const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
    await expect(resolveTokenAddress(usdc, 1)).resolves.toBe(usdc);
    expect(mockGetCurrencies).not.toHaveBeenCalled();
  });

  it("does not pass through a 0x value longer than 64 hex chars", async () => {
    await expect(resolveTokenAddress("0x" + "a".repeat(70), 1)).rejects.toThrow("not found on chain 1");
  });

  it("resolves NATIVE to the chain's native address from /chains, on any VM", async () => {
    await expect(resolveTokenAddress("NATIVE", 728126428)).resolves.toBe("T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb");
    await expect(resolveTokenAddress("gas", 1337)).resolves.toBe(USDC_PERPS_HYPERLIQUID);
  });

  it("rejects a chain Relay does not list", async () => {
    await expect(resolveTokenAddress("ETH", 123456)).rejects.toThrow("Chain 123456 is not supported by Relay");
  });
});

describe("resolveTokenAddress — the chain's own currencies from /chains win", () => {
  it("resolves the native symbol only on the chain whose native it is", async () => {
    await expect(resolveTokenAddress("ETH", 1)).resolves.toBe(NATIVE_EVM);
    await expect(resolveTokenAddress("BNB", 56)).resolves.toBe(NATIVE_EVM);
    await expect(resolveTokenAddress("HYPE", 999)).resolves.toBe(NATIVE_EVM);
  });

  it("does not resolve ETH to HyperEVM's native HYPE", async () => {
    await expect(resolveTokenAddress("ETH", 999)).rejects.toThrow('Token "ETH" not found on chain 999');
  });

  it.each([
    ["USDC on Hyperliquid, over three verified USDC listings", "USDC", 1337, USDC_PERPS_HYPERLIQUID, [
      listing(1337, "USDC", "USDC (xyz)", "0x6d1e7cde53ba9467b783cb7c530ce05478797a"),
      listing(1337, "USDC", "USDC (Perps)", USDC_PERPS_HYPERLIQUID),
      listing(1337, "USDC", "USDC (Spot)", "0x6d1e7cde53ba9467b783cb7c530ce054"),
    ]],
    ["USDT on BSC, over the BNBCOIN USDT", "USDT", 56, USDT_BSC, [
      listing(56, "USDT", "BNBCOIN", "0x87ca3a15b1b2e9b4aa1cf2e8b2d0a5c1e3e1c3d1"),
      listing(56, "USDT", "Tether USD", USDT_BSC),
    ]],
    ["USDC on Solana, over Wormhole USDC and USD C", "usdc", 792703809, USDC_SOLANA, [
      listing(792703809, "USDC", "USD Coin (Wormhole)", "A9mUU4qviSctJVPJdBJWkb28deg915LYJKrzQ19ji3FM"),
      listing(792703809, "USDC", "USD C", "JAmWYLiv3pGnNz63UTSKSEmJG4pdvvTLCZUcmpSLJA4Q"),
    ]],
    ["USDT on Atlas, listed twice at one address", "USDT", 33003, "1", []],
  ])("resolves %s", async (_label, input, chainId, expected, entries) => {
    search(...(entries as CurrencyEntry[]));
    await expect(resolveTokenAddress(input as string, chainId as number)).resolves.toBe(expected);
    expect(mockGetCurrencies).not.toHaveBeenCalled();
  });
});

describe("resolveTokenAddress — search falls back to verified listings on this chain only", () => {
  it("asks for verified listings and resolves the single exact match", async () => {
    search(listing(56, "WETH", "Wrapped Ether", WETH_BSC));
    await expect(resolveTokenAddress("WETH", 56)).resolves.toBe(WETH_BSC);
    expect(mockGetCurrencies).toHaveBeenCalledWith(expect.objectContaining({ chainIds: [56], verified: true }));
  });

  it("ignores unverified listings even when they are the only exact match (AVAX on Ethereum)", async () => {
    search(
      listing(1, "AVAX", "HagridBidenWaluigiSaylor69Inu", "0xed04c130cd487e6c559cf3f102a63d6750807926", false),
      listing(1, "WAVAX", "Wrapped AVAX (Wormhole)", "0x85f138bfee4ef8e540890cfb48f620571d67eda3")
    );
    await expect(resolveTokenAddress("AVAX", 1)).rejects.toThrow(
      'Token "AVAX" not found on chain 1. Closest matches: WAVAX (0x85f138bfee4ef8e540890cfb48f620571d67eda3)'
    );
  });

  it("ignores listings from other chains", async () => {
    search(listing(8453, "WETH", "Wrapped Ether", "0x4200000000000000000000000000000000000006"));
    await expect(resolveTokenAddress("WETH", 56)).rejects.toThrow('Token "WETH" not found on chain 56');
  });

  it("fails with every candidate when several verified tokens share the symbol (PEPE on Ethereum)", async () => {
    search(
      listing(1, "PEPE", "Pepe", "0x6982508145454ce325ddbe47a25d4ec3d2311933"),
      listing(1, "PEPE", "Pepe by Jason Furie", "0xd663ce0c9f55968b42837954348eafeb5b9e5d82"),
      listing(1, "PEPE2.0", "Pepe 2.0", "0x0305f515fa978cf87226cf8a9776d25bcfb2cc0b")
    );
    await expect(resolveTokenAddress("PEPE", 1)).rejects.toThrow(
      'Token "PEPE" is ambiguous on chain 1: Pepe (PEPE, 0x6982508145454ce325ddbe47a25d4ec3d2311933); Pepe by Jason Furie (PEPE, 0xd663ce0c9f55968b42837954348eafeb5b9e5d82). Provide the contract address'
    );
  });

  it("fails with the candidates instead of returning the first partial match (ETH on BSC)", async () => {
    search(
      listing(56, "ETHM", "Ethereum Meta", "0x0b33542240d6fa323c796749f6d6869fdb7f13ca"),
      listing(56, "WETH", "Wrapped Ether", WETH_BSC)
    );
    await expect(resolveTokenAddress("ETH", 56)).rejects.toThrow(
      `Token "ETH" not found on chain 56. Closest matches: ETHM (0x0b33542240d6fa323c796749f6d6869fdb7f13ca), WETH (${WETH_BSC})`
    );
  });
});

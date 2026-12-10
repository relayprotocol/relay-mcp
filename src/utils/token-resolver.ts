/**
 * Token symbol → address resolver.
 * Accepts either a token address (passed through) or a symbol like "USDC"/"ETH".
 * Uses a hardcoded map for common tokens, falls back to /currencies/v2 API search.
 */

import { getCurrencies, type CurrencyEntry } from "../relay-api.js";

/** Well-known native token addresses per VM type. */
const NATIVE_ADDRESSES: Record<string, string> = {
  evm: "0x0000000000000000000000000000000000000000",
  svm: "11111111111111111111111111111111",
  bvm: "bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8",
  hypevm: "0x00000000000000000000000000000000",
  lvm: "0",
};

/** Chain-specific native token symbol overrides. */
const CHAIN_NATIVE_SYMBOL: Record<number, string> = {
  56: "BNB",
  137: "MATIC",
  43114: "AVAX",
  792703809: "SOL",
  8253038: "BTC",
};

/** Hardcoded USDC addresses per chain (major EVM chains). */
const USDC: Record<number, string> = {
  1: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  10: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
  137: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
  8453: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  42161: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  43114: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
};

/** Hardcoded USDT addresses per chain. */
const USDT: Record<number, string> = {
  1: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
  10: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58",
  137: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F",
  8453: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2",
  42161: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
};

/** Hardcoded WETH addresses per chain. */
const WETH: Record<number, string> = {
  1: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
  10: "0x4200000000000000000000000000000000000006",
  8453: "0x4200000000000000000000000000000000000006",
  42161: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
};

/**
 * Returns true if the input looks like a token address rather than a symbol.
 * Addresses are hex (0x...), base58 (Solana), or bech32 (Bitcoin).
 */
function looksLikeAddress(input: string): boolean {
  // EVM / HypeVM hex address. Bounded at 1–64 hex chars to match
  // validators.validateAddress; an unbounded {8,} would treat any over-long
  // 0x string as a routable address.
  if (/^0x[0-9a-fA-F]{1,64}$/.test(input)) return true;
  // Solana base58 (32-44 chars, no 0x prefix)
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input)) return true;
  // Bitcoin bech32
  if (/^(bc1|tb1)/i.test(input)) return true;
  // Tron base58check (starts with T)
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(input)) return true;
  // Lighter numeric token ID
  if (/^\d+$/.test(input) && input.length <= 5) return false; // short numbers are ambiguous, treat as not-address
  return false;
}

/**
 * Resolve a token input to a contract address on a specific chain.
 *
 * Accepts:
 * - Token address (0x..., base58, bech32) → passed through as-is
 * - Token symbol ("ETH", "USDC", "WETH") → resolved to address on the given chain
 *
 * Resolution order:
 * 1. If input looks like an address, return it
 * 2. Check hardcoded native/USDC/USDT/WETH maps
 * 3. Fall back to /currencies/v2 API search
 *
 * Throws if the symbol can't be resolved on the given chain.
 */
export async function resolveTokenAddress(
  input: string,
  chainId: number,
  vmType?: string
): Promise<string> {
  // Pass through addresses
  if (looksLikeAddress(input)) return input;

  const upper = input.toUpperCase();

  // Native gas token. "NATIVE"/"GAS" are generic aliases on any chain, but a
  // concrete symbol is only native on the chain whose native it actually is:
  // "ETH" is native on Ethereum, yet a bridged ERC-20 on BSC (native BNB),
  // Polygon (MATIC), Avalanche (AVAX), etc. CHAIN_NATIVE_SYMBOL overrides the
  // default of "ETH" for those chains.
  const chainNative = CHAIN_NATIVE_SYMBOL[chainId] ?? "ETH";
  if (upper === "NATIVE" || upper === "GAS" || upper === chainNative) {
    const nativeAddr = vmType
      ? NATIVE_ADDRESSES[vmType.toLowerCase()]
      : NATIVE_ADDRESSES["evm"]; // default EVM
    if (nativeAddr) return nativeAddr;
  }

  // Hardcoded stablecoins / wrapped tokens
  if (upper === "USDC" && USDC[chainId]) return USDC[chainId];
  if (upper === "USDT" && USDT[chainId]) return USDT[chainId];
  if (upper === "WETH" && WETH[chainId]) return WETH[chainId];

  // Fall back to API search
  try {
    const entries = await getCurrencies({
      chainIds: [chainId],
      term: input,
      limit: 5,
    });

    if (entries.length === 0) {
      throw new Error(
        `Token "${input}" not found on chain ${chainId}. Use get_supported_tokens to search, or provide the contract address directly.`
      );
    }

    const exactMatch = entries.find(
      (e) => e.symbol.toUpperCase() === upper
    );
    if (exactMatch) return exactMatch.address;

    const candidates = entries.map((e) => `${e.symbol} (${e.address})`).join(", ");
    throw new Error(
      `Token "${input}" not found on chain ${chainId}. Closest matches: ${candidates}. Provide the contract address of the token you mean.`
    );
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Token")) throw err;
    throw new Error(
      `Could not resolve token "${input}" on chain ${chainId}. Use get_supported_tokens to search, or provide the contract address directly.`
    );
  }
}

async function getListedCurrency(
  address: string,
  chainId: number
): Promise<CurrencyEntry> {
  const entries = await getCurrencies({ chainIds: [chainId], address });
  const entry = entries.find(
    (e) => e.chainId === chainId && e.address.toLowerCase() === address.toLowerCase()
  );
  if (!entry) {
    throw new Error(
      `Token ${address} is not a Relay-listed currency on chain ${chainId}. Use get_supported_tokens to find it.`
    );
  }
  return entry;
}

/**
 * Resolve a same-token bridge's currency on both chains.
 *
 * The input resolves on the origin chain. The destination currency is the token
 * with the origin token's symbol on the destination chain, resolved there, so an
 * address or native sentinel never carries over between chains. Throws unless
 * Relay lists both sides under the same symbol.
 */
export async function resolveBridgeCurrencies(
  input: string,
  origin: { chainId: number; vmType?: string },
  destination: { chainId: number; vmType?: string }
): Promise<{ originCurrency: string; destinationCurrency: string }> {
  const originCurrency = await resolveTokenAddress(input, origin.chainId, origin.vmType);
  const { symbol } = await getListedCurrency(originCurrency, origin.chainId);
  const requested = input.toUpperCase();
  if (
    !looksLikeAddress(input) &&
    requested !== "NATIVE" &&
    requested !== "GAS" &&
    requested !== symbol.toUpperCase()
  ) {
    throw new Error(
      `Token "${input}" resolves to ${symbol} (${originCurrency}) on chain ${origin.chainId}, a different token. Provide the contract address of the token you mean.`
    );
  }
  const cannotBridge = `Cannot bridge ${symbol} from chain ${origin.chainId} to chain ${destination.chainId}`;

  let destinationCurrency: string;
  try {
    destinationCurrency = await resolveTokenAddress(symbol, destination.chainId, destination.vmType);
  } catch (err) {
    throw new Error(
      `${cannotBridge}: ${err instanceof Error ? err.message : String(err)} To receive a different token, use get_swap_quote.`
    );
  }

  const destinationEntry = await getListedCurrency(destinationCurrency, destination.chainId);
  if (destinationEntry.symbol.toUpperCase() !== symbol.toUpperCase()) {
    throw new Error(
      `${cannotBridge}: it resolves to ${destinationEntry.symbol} (${destinationCurrency}) there, a different token. To receive ${destinationEntry.symbol}, use get_swap_quote.`
    );
  }

  return { originCurrency, destinationCurrency };
}

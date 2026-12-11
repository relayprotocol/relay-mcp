/**
 * Token symbol → address resolver.
 * Accepts either a token address (passed through) or a symbol like "USDC"/"ETH".
 * Resolves symbols from the chain's own currencies in /chains, then from verified
 * /currencies/v2 listings on that chain, and fails on anything ambiguous.
 */

import { getChains, getCurrencies, type Chain, type ChainCurrency } from "../relay-api.js";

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
 * Resolve a token input to an address on a specific chain.
 *
 * - An address passes through as-is.
 * - "NATIVE" or "GAS" resolves to the chain's native currency.
 * - A symbol resolves to the chain's native currency or a Relay-listed ERC-20
 *   in /chains with that exact symbol, else to the one verified /currencies/v2
 *   listing on this chain with that exact symbol.
 *
 * Throws when nothing matches exactly or more than one token does.
 */
export async function resolveTokenAddress(
  input: string,
  chainId: number
): Promise<string> {
  if (looksLikeAddress(input)) return input;

  const upper = input.toUpperCase();
  const chain = await getChain(chainId);
  if (upper === "NATIVE" || upper === "GAS") return chain.currency.address;

  const canonical = exactMatches(chainCurrencies(chain), upper);
  if (canonical.length === 1) return canonical[0].address;
  if (canonical.length > 1) throw ambiguous(input, chainId, canonical);

  let entries;
  try {
    entries = await getCurrencies({ chainIds: [chainId], term: input, verified: true, limit: 20 });
  } catch {
    throw new Error(
      `Could not resolve token "${input}" on chain ${chainId}. Use get_supported_tokens to search, or provide the contract address directly.`
    );
  }
  const verified = entries.filter((e) => e.chainId === chainId && e.metadata?.verified === true);
  const matches = exactMatches(verified, upper);
  if (matches.length === 1) return matches[0].address;
  if (matches.length > 1) throw ambiguous(input, chainId, matches);
  if (verified.length === 0) {
    throw new Error(
      `Token "${input}" not found on chain ${chainId}. Use get_supported_tokens to search, or provide the contract address directly.`
    );
  }
  throw new Error(
    `Token "${input}" not found on chain ${chainId}. Closest matches: ${listCurrencies(verified)}. Provide the contract address of the token you mean.`
  );
}

type Listing = { symbol: string; name: string; address: string };

/** Listings whose symbol is exactly `upper`, one per address. */
function exactMatches<T extends Listing>(listings: T[], upper: string): T[] {
  const matches = listings.filter((l) => l.symbol.toUpperCase() === upper);
  return [...new Map(matches.map((l) => [l.address, l])).values()];
}

function ambiguous(input: string, chainId: number, matches: Listing[]): Error {
  return new Error(
    `Token "${input}" is ambiguous on chain ${chainId}: ${matches.map((m) => `${m.name} (${m.symbol}, ${m.address})`).join("; ")}. Provide the contract address of the token you mean.`
  );
}

async function getChain(chainId: number): Promise<Chain> {
  const { chains } = await getChains();
  const chain = chains.find((c) => c.id === chainId);
  if (!chain) {
    throw new Error(
      `Chain ${chainId} is not supported by Relay. Use get_supported_chains to find valid chain IDs.`
    );
  }
  return chain;
}

/** The chain's native currency and the ERC-20s Relay lists for it in /chains. */
function chainCurrencies(chain: Chain): ChainCurrency[] {
  return [chain.currency, ...(chain.erc20Currencies ?? [])];
}

/** Hex addresses are case-insensitive; base58 and other formats are not. */
function sameAddress(a: string, b: string): boolean {
  return a.startsWith("0x") ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function listCurrencies(currencies: Listing[]): string {
  return currencies.map((c) => `${c.symbol} (${c.address})`).join(", ");
}

/**
 * Resolve a same-token bridge's currency on both chains.
 *
 * Both sides must be currencies Relay lists for their chain in /chains with the
 * same currency id (e.g. "usdc"), so a ticker match alone never counts as the
 * same asset. Throws otherwise.
 */
export async function resolveBridgeCurrencies(
  input: string,
  originChainId: number,
  destinationChainId: number
): Promise<{ originCurrency: string; destinationCurrency: string }> {
  const [originChain, destinationChain] = await Promise.all([
    getChain(originChainId),
    getChain(destinationChainId),
  ]);
  const resolved = await resolveTokenAddress(input, originChainId);
  const originCurrencies = chainCurrencies(originChain);
  const asset = originCurrencies.find((c) => sameAddress(c.address, resolved));
  if (!asset) {
    throw new Error(
      `Token ${resolved} is not a bridgeable Relay currency on chain ${originChainId}. Bridgeable there: ${listCurrencies(originCurrencies)}. To move another token, use get_swap_quote with explicit addresses on both chains.`
    );
  }

  const destination = chainCurrencies(destinationChain).find((c) => c.id === asset.id);
  if (!destination) {
    throw new Error(
      `Cannot bridge ${asset.symbol} from chain ${originChainId} to chain ${destinationChainId}: Relay lists no ${asset.symbol} currency on chain ${destinationChainId}. To receive another token, use get_swap_quote with explicit addresses on both chains.`
    );
  }

  return { originCurrency: asset.address, destinationCurrency: destination.address };
}

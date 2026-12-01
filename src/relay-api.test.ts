import { describe, it, expect, vi, afterEach } from "vitest";
import { getCurrencies, getQuote } from "./relay-api.js";

describe("getCurrencies", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs the request to /currencies/v2 and returns the flat list", async () => {
    const entries = [
      { chainId: 1, address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", symbol: "USDC", name: "USD Coin", decimals: 6, vmType: "evm" },
    ];
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(entries), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await getCurrencies({ chainIds: [1], term: "USDC", limit: 5 });

    expect(result).toEqual(entries);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/currencies\/v2$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ chainIds: [1], term: "USDC", limit: 5 });
  });
});

describe("getQuote", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("POSTs to /quote/v3 with the API key and a default trade type", async () => {
    vi.stubEnv("RELAY_API_KEY", "test-key");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ requestId: "0x1", steps: [] }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    await getQuote({
      user: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      originChainId: 1,
      destinationChainId: 8453,
      originCurrency: "0x0000000000000000000000000000000000000000",
      destinationCurrency: "0x0000000000000000000000000000000000000000",
      amount: "10000000000000000",
      indicativeQuote: true,
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/quote\/v3$/);
    expect(init.method).toBe("POST");
    expect(init.headers["x-api-key"]).toBe("test-key");
    expect(JSON.parse(init.body)).toMatchObject({ tradeType: "EXACT_INPUT", indicativeQuote: true });
  });
});

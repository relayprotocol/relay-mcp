import { describe, it, expect, vi, beforeEach, afterEach, assert } from "vitest";
import { getCurrencies, getOpenApiSpec, getQuote, relayApi } from "./relay-api.js";
import { categorizeError } from "./utils/errors.js";

describe("relayApi response timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // fetch resolves at headers. Keep the body open until the request is aborted.
  function stalledResponse(status: number, headers?: HeadersInit, abortError?: Error) {
    return (_url: string, { signal }: { signal: AbortSignal }) =>
      new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener("abort", () => controller.error(abortError ?? signal.reason), { once: true });
        },
      }), { status, headers });
  }

  it("retries a stalled GET body using the original attempt deadline", async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(async (url, init) => {
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        return stalledResponse(200)(url, init);
      })
      .mockResolvedValueOnce(Response.json({ chains: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = relayApi("/chains");
    await vi.advanceTimersByTimeAsync(29_999);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(501); // deadline + first backoff
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(result).resolves.toEqual({ chains: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [200, "POST", "Relay API POST /example returned 200, but its body did not finish within 30s"],
    [300, "POST", "Relay API POST /example failed (300): Response body timed out after 30s"],
    [404, "GET", "Relay API GET /example failed (404): Response body timed out after 30s"],
  ] as const)("does not replay a %i %s when its body stalls", async (status, method, message) => {
    const fetchMock = vi.fn(stalledResponse(status));
    vi.stubGlobal("fetch", fetchMock);

    const result = relayApi("/example", { method }).catch((err) => err);
    await vi.advanceTimersByTimeAsync(30_500);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const error = await result;
    assert(error instanceof Error);
    expect(error.message).toBe(message);
    expect(categorizeError(error).retryable).toBe(false);
    if (status >= 300) expect(categorizeError(error).httpCode).toBe(status);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("honors Retry-After even when the 429 body stalls", async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(stalledResponse(429, { "Retry-After": "2" }))
      .mockResolvedValueOnce(Response.json({ chains: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = relayApi("/chains");
    await vi.advanceTimersByTimeAsync(32_499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(result).resolves.toEqual({ chains: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([[400, 1], [502, 3]])("keeps status %i when an error body disconnects", async (status, attempts) => {
    const fetchMock = vi.fn(() => {
      const broken = new ReadableStream({ start(c) { c.error(new TypeError("terminated")); } });
      return new Response(broken, { status });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = relayApi("/chains").catch((err) => err);
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledTimes(attempts);
    expect(await result).toEqual(new Error(`Relay API GET /chains failed (${status}): Could not read response body`));
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [200, "network", undefined],
    [503, "server", 503],
  ] as const)("bounds retries for stalled %i responses", async (status, category, code) => {
    const fetchMock = vi.fn(stalledResponse(status));
    vi.stubGlobal("fetch", fetchMock);

    const result = relayApi("/chains").catch((err) => err);
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const error = await result;
    assert(error instanceof Error);
    const details = categorizeError(error);
    expect(details.category).toBe(category);
    expect(details.httpCode).toBe(code);
    expect(details.retryable).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still retries when fetch times out before headers", async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce((_url, { signal }) => new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }))
      .mockResolvedValueOnce(Response.json({ chains: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = relayApi("/chains");
    await vi.advanceTimersByTimeAsync(30_500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(result).resolves.toEqual({ chains: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([undefined, new TypeError("terminated")])("clears a stalled OpenAPI request (abort error: %s)", async (err) => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(stalledResponse(200, undefined, err))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const first = getOpenApiSpec();
    expect(getOpenApiSpec()).toBe(first);
    const failure = first.catch((err) => err);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(await failure).toEqual(new Error("OpenAPI spec fetch timed out after 30s"));
    // A fresh HTTP failure must retain its status and leave the cache empty.
    await expect(getOpenApiSpec()).rejects.toThrow("Failed to fetch OpenAPI spec (503)");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not retry invalid JSON from a successful response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(relayApi("/chains")).rejects.toThrow(SyntaxError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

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

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseAccessTokens } from "./auth.js";
import { createHttpApp } from "./http.js";

// v0.2.0 tools
import { register as registerGetSupportedChains } from "./tools/get-supported-chains.js";
import { register as registerGetSupportedTokens } from "./tools/get-supported-tokens.js";
import { register as registerGetBridgeQuote } from "./tools/get-bridge-quote.js";
import { register as registerGetSwapQuote } from "./tools/get-swap-quote.js";
import { register as registerEstimateFees } from "./tools/estimate-fees.js";
import { register as registerGetTransactionStatus } from "./tools/get-transaction-status.js";
import { register as registerGetTransactionHistory } from "./tools/get-transaction-history.js";
import { register as registerGetRelayAppUrl } from "./tools/get-relay-app-url.js";
import { register as registerGetApiSchema } from "./tools/get-api-schema.js";

// v0.3.0 tools
import { register as registerCheckChainStatus } from "./tools/check-chain-status.js";
import { register as registerGetTokenPrice } from "./tools/get-token-price.js";
import { register as registerGetTokenDetails } from "./tools/get-token-details.js";
import { register as registerGetTrendingTokens } from "./tools/get-trending-tokens.js";
import { register as registerGetSwapSources } from "./tools/get-swap-sources.js";
import { register as registerGetAppFees } from "./tools/get-app-fees.js";
import { register as registerIndexTransaction } from "./tools/index-transaction.js";
import { register as registerGetMultiInputQuote } from "./tools/get-multi-input-quote.js";
import { register as registerConvertAmount } from "./tools/convert-amount.js";
import { register as registerGetUserBalance } from "./tools/get-user-balance.js";
import { register as registerExecuteApiCall } from "./tools/execute-api-call.js";

function createServer() {
  const server = new McpServer({
    name: "relay-mcp",
    version: "0.4.0",
    icons: [
      {
        src: "https://docs.relay.link/favicon.png",
        mimeType: "image/png",
        sizes: ["32x32"],
        theme: "dark",
      },
      {
        src: "https://docs.relay.link/logo/relay-black.svg",
        mimeType: "image/svg+xml",
        sizes: ["any"],
        theme: "light",
      },
      {
        src: "https://docs.relay.link/logo/relay-white.svg",
        mimeType: "image/svg+xml",
        sizes: ["any"],
        theme: "dark",
      },
    ],
  });

  // Resources
  server.resource("relay-docs", "relay://docs/llms.txt", {
    description:
      "Relay Protocol documentation overview — API endpoints, chain support, and quick-start integration guide. Use this first for general context.",
    mimeType: "text/plain",
  }, async () => {
    const res = await fetch("https://docs.relay.link/llms.txt");
    if (!res.ok) throw new Error(`Failed to fetch llms.txt (${res.status})`);
    const text = await res.text();
    return { contents: [{ uri: "relay://docs/llms.txt", mimeType: "text/plain", text }] };
  });

  server.resource("relay-docs-full", "relay://docs/llms-full.txt", {
    description:
      "Comprehensive Relay Protocol documentation (~30K words) — deep coverage of deposit addresses, gasless execution, app fees, fee sponsorship, gas top-up, error handling, rate limits, and contract compatibility. Use when you need detailed feature docs beyond the overview.",
    mimeType: "text/plain",
  }, async () => {
    const res = await fetch("https://docs.relay.link/llms-full.txt");
    if (!res.ok) throw new Error(`Failed to fetch llms-full.txt (${res.status})`);
    const text = await res.text();
    return { contents: [{ uri: "relay://docs/llms-full.txt", mimeType: "text/plain", text }] };
  });

  // Core tools (v0.2.0)
  registerGetSupportedChains(server);
  registerGetSupportedTokens(server);
  registerGetBridgeQuote(server);
  registerGetSwapQuote(server);
  registerEstimateFees(server);
  registerGetTransactionStatus(server);
  registerGetTransactionHistory(server);
  registerGetRelayAppUrl(server);
  registerGetApiSchema(server);

  // v0.3.0 tools
  registerCheckChainStatus(server);
  registerGetTokenPrice(server);
  registerGetTokenDetails(server);
  registerGetTrendingTokens(server);
  registerGetSwapSources(server);
  registerGetAppFees(server);
  registerIndexTransaction(server);
  registerGetMultiInputQuote(server);
  registerConvertAmount(server);
  registerGetUserBalance(server);

  // Code Mode lite: raw API access (pairs with get_api_schema for discovery)
  registerExecuteApiCall(server);

  return server;
}

// Smithery sandbox export for tool scanning
export function createSandboxServer() {
  return createServer();
}

async function main() {
  const mode = process.env.MCP_TRANSPORT || "stdio";

  if (mode === "http") {
    const port = parseInt(process.env.PORT || "3000", 10);
    const host = process.env.MCP_BIND_HOST || "127.0.0.1";
    const allowedHosts = process.env.BASE_URL
      ? [new URL(process.env.BASE_URL).hostname]
      : ["localhost", "127.0.0.1", "[::1]"];
    const app = createHttpApp({
      createServer,
      tokens: parseAccessTokens(process.env.MCP_ACCESS_TOKENS),
      allowedHosts,
    });

    app.listen(port, host, () => {
      console.log(`Relay MCP server running on http://${host}:${port}/mcp`);
    });
  } else {
    // Default: stdio mode for local use
    const server = createServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
  }
}

main();

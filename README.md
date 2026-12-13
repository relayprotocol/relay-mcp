# Relay MCP Server

A [Model Context Protocol](https://modelcontextprotocol.io) server for [Relay Protocol](https://relay.link) — cross-chain bridge and swap tools for AI agents.

[![Install with Cursor](https://img.shields.io/badge/Cursor-Install%20MCP-blue?style=flat&logo=cursor)](cursor://anysphere.cursor-deeplink/mcp/install?name=relay&type=command&command=npx&args=-y%20%40relayprotocol%2Frelay-mcp)

## Tools (20)

### Quoting & Routing

| Tool | Description |
|------|-------------|
| `get_bridge_quote` | Quote for bridging same token across chains |
| `get_swap_quote` | Quote for swapping between different tokens (same-chain or cross-chain) |
| `get_multi_input_quote` | Quote for consolidating a token from multiple origin chains into one destination |
| `estimate_fees` | Fee breakdown for a bridge or swap route |
| `get_user_balance` | A user's token balance on a route and the max amount they can bridge/swap |

### Token & Chain Discovery

| Tool | Description |
|------|-------------|
| `get_supported_chains` | List supported blockchain networks (slim response) |
| `get_supported_tokens` | Search for tokens across chains |
| `get_trending_tokens` | Currently trending tokens across Relay-supported chains |
| `get_token_price` | Current USD price of a token |
| `get_token_details` | Full token fundamentals: price, market cap, volume, liquidity, optional price chart |
| `get_swap_sources` | List DEX aggregators and AMMs that Relay routes through |

### Chain Health

| Tool | Description |
|------|-------------|
| `check_chain_status` | Chain health, solver liquidity, and route configuration (3 API calls in 1 tool) |

### Transaction Tracking

| Tool | Description |
|------|-------------|
| `get_transaction_status` | Check status by request ID or on-chain tx hash |
| `get_transaction_history` | Past transactions for a wallet |
| `index_transaction` | Tell Relay to index a transaction it may have missed |

### Integrator Tools

| Tool | Description |
|------|-------------|
| `get_app_fees` | Claimable app fee balances and claim history (2 API calls in 1 tool) |
| `get_relay_app_url` | Deep link to the Relay web app with pre-filled parameters |
| `get_api_schema` | Discover Relay API endpoints and inspect their schemas |
| `execute_api_call` | Call any public Relay API endpoint directly and get the raw response |

### Utilities

| Tool | Description |
|------|-------------|
| `convert_amount` | Convert token amounts between human-readable and smallest-unit (wei/lamports/satoshis) |

## Usage

### Claude Desktop / Claude Code

Add to your `claude_desktop_config.json` or `.claude.json`:

```json
{
  "mcpServers": {
    "relay": {
      "command": "npx",
      "args": ["-y", "@relayprotocol/relay-mcp"]
    }
  }
}
```

### Cursor

Add to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "relay": {
      "command": "npx",
      "args": ["-y", "@relayprotocol/relay-mcp"]
    }
  }
}
```

### Run from source

```bash
npm install
npm run build
npm start
```

### Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `RELAY_API_URL` | `https://api.relay.link` | Relay API base URL |
| `RELAY_API_KEY` | — | API key. Required by `get_bridge_quote`, `get_swap_quote` and `estimate_fees` (`POST /quote/v3`), `execute_api_call` on `/quote/v3`, and `get_transaction_history` (`GET /requests/v3`); optional elsewhere for higher rate limits |
| `MCP_TRANSPORT` | `stdio` | Set to `http` to serve Streamable HTTP on `/mcp` |
| `MCP_ACCESS_TOKENS` | — | HTTP mode only, required. Comma-separated bearer tokens, at least 32 characters each (`openssl rand -hex 32`). Give each person their own; remove one and restart to revoke it |
| `MCP_BIND_HOST` | `127.0.0.1` | HTTP mode only. Set to `0.0.0.0` to accept connections from other machines |
| `BASE_URL` | — | HTTP mode only. Public URL of the server; `/mcp` accepts only its hostname in the `Host` header. Without it, only `localhost`, `127.0.0.1` and `[::1]` are accepted |

### HTTP mode

HTTP mode is for a private, team-operated instance, not a public service. Every request to `/mcp` needs `Authorization: Bearer <token>` with a token from `MCP_ACCESS_TOKENS`; the server issues no tokens and has no OAuth registration. Clients that support custom headers connect with:

```json
{
  "mcpServers": {
    "relay": {
      "type": "http",
      "url": "https://<your-host>/mcp",
      "headers": { "Authorization": "Bearer <your-token>" }
    }
  }
}
```

## Features

- **Chain name resolution** — Pass `"base"`, `"ethereum"`, `"arb"` instead of numeric chain IDs. Supports aliases and fuzzy matching.
- **Input validation** — Addresses, amounts, and chain IDs are validated before hitting the API, with clear error messages.
- **Bundled tools** — `check_chain_status` and `get_app_fees` combine multiple API calls into single tools with parallel fetching.
- **Decision-tree descriptions** — Tool descriptions guide agents to pick the right tool ("For just the price, use `get_token_price`. For full fundamentals, use `get_token_details`.").
- **Slim responses** — Responses are trimmed to essential fields. Chart data is downsampled from ~21KB to ~3KB.
- **API schema discovery** — `get_api_schema` lets agents explore available endpoints on demand (progressive disclosure pattern).
- **Tx hash lookup** — `get_transaction_status` accepts either a request ID or an on-chain transaction hash.
- **Structured errors** — Errors are categorized (validation, api, network, rate_limit, server, auth) with retryability hints.

## Architecture

- **Transport:** Stdio (MCP spec)
- **Runtime:** Node.js >=20
- **API:** Direct HTTP calls to `api.relay.link` (no SDK dependency)
- **Read-only:** Returns quotes, fees, and status. Does not sign or broadcast transactions.

## Agent flow examples

```
User: "Bridge 0.1 ETH from Ethereum to Base"

1. Agent calls get_bridge_quote(originChainId="ethereum", destinationChainId="base", ...)
   → chain names resolved automatically, quote returned with fees and ETA
2. Agent shows user the quote and a link to execute on relay.link
```

```
User: "What tokens are trending on Base?"

1. Agent calls get_trending_tokens(chainId="base")
   → returns token identities (no prices)
2. Agent calls get_token_price for each interesting token
   → returns current USD prices
```

## License

MIT

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createHttpApp, httpConfigFromEnv } from "./http.js";
import { parseAccessTokens } from "./auth.js";

const ALICE = "a".repeat(64);
const BOB = "b".repeat(64);
const HOST = "mcp.example.com";

const INIT = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } },
});

let server: Server;
let port: number;

function send(method: string, path: string, headers: Record<string, string>, body?: string) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, method, path, headers: { Host: HOST, ...headers } },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode!, body: data }));
      }
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function initialize(headers: Record<string, string>) {
  return send(
    "POST",
    "/mcp",
    { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    INIT
  );
}

beforeAll(async () => {
  const app = createHttpApp({
    createServer: () => new McpServer({ name: "test", version: "0" }),
    tokens: [ALICE, BOB],
    allowedHosts: [HOST],
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise((r) => server.close(r)));

describe("HTTP transport auth", () => {
  it("accepts every configured token", async () => {
    for (const token of [ALICE, BOB]) {
      const res = await initialize({ Authorization: `Bearer ${token}` });
      expect(res.status).toBe(200);
      expect(res.body).toContain('"serverInfo"');
    }
  });

  it("rejects missing, unknown, and near-miss tokens", async () => {
    for (const headers of [
      {} as Record<string, string>,
      { Authorization: "Bearer junk" },
      { Authorization: `Bearer ${ALICE.slice(0, -1)}b` },
      { Authorization: `Bearer ${ALICE}a` },
    ]) {
      expect((await initialize(headers)).status).toBe(401);
    }
  });

  it("does not expose OAuth registration or token issuance", async () => {
    for (const [method, path] of [
      ["POST", "/register"],
      ["GET", "/authorize"],
      ["POST", "/token"],
      ["GET", "/.well-known/oauth-authorization-server"],
    ]) {
      const body = method === "POST" ? "{}" : undefined;
      const res = await send(method, path, { "Content-Type": "application/json" }, body);
      expect([method, path, res.status]).toEqual([method, path, 404]);
    }
  });

  it("rejects a foreign Host even with a valid token", async () => {
    const res = await initialize({ Authorization: `Bearer ${ALICE}`, Host: "attacker.example" });
    expect(res.status).toBe(403);
  });

  it("keeps the health check open", async () => {
    expect((await send("GET", "/health", { Host: "healthcheck.railway.app" })).status).toBe(200);
  });
});

describe("parseAccessTokens", () => {
  it("fails closed without tokens", () => {
    expect(() => parseAccessTokens(undefined)).toThrow();
    expect(() => parseAccessTokens(" , ")).toThrow();
  });

  it("rejects short tokens", () => {
    expect(() => parseAccessTokens(`${ALICE},short`)).toThrow();
  });

  it("splits and trims the list", () => {
    expect(parseAccessTokens(` ${ALICE} , ${BOB} `)).toEqual([ALICE, BOB]);
  });
});

describe("httpConfigFromEnv", () => {
  it("binds loopback and allows only localhost names by default", () => {
    const config = httpConfigFromEnv({ MCP_ACCESS_TOKENS: ALICE });
    expect(config.host).toBe("127.0.0.1");
    expect(config.allowedHosts).toEqual(["localhost", "127.0.0.1", "[::1]"]);
  });

  it("allows only BASE_URL's hostname when it is set", () => {
    const config = httpConfigFromEnv({
      MCP_ACCESS_TOKENS: ALICE,
      MCP_BIND_HOST: "0.0.0.0",
      BASE_URL: "https://relay-mcp.example.com:8443/base",
    });
    expect(config.host).toBe("0.0.0.0");
    expect(config.allowedHosts).toEqual(["relay-mcp.example.com"]);
  });

  it("refuses to start without tokens", () => {
    expect(() => httpConfigFromEnv({ MCP_BIND_HOST: "0.0.0.0" })).toThrow();
  });
});

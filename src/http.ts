import { randomUUID } from "node:crypto";
import express from "express";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { hostHeaderValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { parseAccessTokens, staticTokenVerifier } from "./auth.js";

export function httpConfigFromEnv(env: NodeJS.ProcessEnv) {
  return {
    port: parseInt(env.PORT || "3000", 10),
    host: env.MCP_BIND_HOST || "127.0.0.1",
    allowedHosts: env.BASE_URL
      ? [new URL(env.BASE_URL).hostname]
      : ["localhost", "127.0.0.1", "[::1]"],
    tokens: parseAccessTokens(env.MCP_ACCESS_TOKENS),
  };
}

export interface HttpAppOptions {
  createServer: () => McpServer;
  tokens: string[];
  allowedHosts: string[];
}

export function createHttpApp({ createServer, tokens, allowedHosts }: HttpAppOptions) {
  const app = express();
  app.use(express.json());

  const transports = new Map<string, StreamableHTTPServerTransport>();

  app.use(
    "/mcp",
    hostHeaderValidation(allowedHosts),
    requireBearerAuth({ verifier: staticTokenVerifier(tokens) })
  );

  app.post("/mcp", async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;

    if (sessionId && transports.has(sessionId)) {
      await transports.get(sessionId)!.handleRequest(req, res, req.body);
    } else {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
      });
      transport.onclose = () => {
        if (transport.sessionId) transports.delete(transport.sessionId);
      };
      const server = createServer();
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      if (transport.sessionId) transports.set(transport.sessionId, transport);
    }
  });

  app.get("/mcp", async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (sessionId && transports.has(sessionId)) {
      await transports.get(sessionId)!.handleRequest(req, res);
    } else {
      res.status(400).json({ error: "No valid session. Send a POST to /mcp first." });
    }
  });

  app.delete("/mcp", async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (sessionId && transports.has(sessionId)) {
      await transports.get(sessionId)!.close();
      transports.delete(sessionId);
      res.status(200).json({ message: "Session closed" });
    } else {
      res.status(404).json({ error: "Session not found" });
    }
  });

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", tools: 20, version: "0.4.0", sessions: transports.size });
  });

  return app;
}

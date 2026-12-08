import { timingSafeEqual } from "node:crypto";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";

export const MIN_TOKEN_LENGTH = 32;

export function parseAccessTokens(raw: string | undefined): string[] {
  const tokens = (raw ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) {
    throw new Error("MCP_ACCESS_TOKENS must list at least one token in HTTP mode");
  }
  if (tokens.some((t) => t.length < MIN_TOKEN_LENGTH)) {
    throw new Error(`Every MCP_ACCESS_TOKENS entry must be at least ${MIN_TOKEN_LENGTH} characters`);
  }
  return tokens;
}

export function staticTokenVerifier(tokens: string[]): OAuthTokenVerifier {
  const allowed = tokens.map((t) => Buffer.from(t));
  return {
    async verifyAccessToken(token: string) {
      const given = Buffer.from(token);
      const ok = allowed.some((t) => t.length === given.length && timingSafeEqual(t, given));
      if (!ok) throw new InvalidTokenError("Invalid access token");
      return { token, clientId: "relay-mcp", scopes: [], expiresAt: Infinity };
    },
  };
}

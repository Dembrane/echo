import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";

/**
 * A stand-in for Microsoft Entra ID: each known tenant's discovery document, signing keys
 * and token endpoint, and the discovery document of an email domain. `authorize` plays the
 * person at Microsoft's page and returns the code the browser would bring back.
 */
export interface Grant {
  /** Claims laid over the ones a good sign-in carries; undefined removes one. */
  readonly claims?: Record<string, unknown>;
  /** The token endpoint answers this error instead of a token. */
  readonly error?: { error: string; error_description: string };
  /** The token endpoint answers this status with no JSON. */
  readonly status?: number;
  /** Signed with a key the tenant does not publish. */
  readonly forged?: boolean;
  readonly expired?: boolean;
}

export async function fakeEntra(tenants: readonly string[]) {
  /** Paths that answer 503 while listed: "keys", "discovery", "token". */
  const down = new Set<"keys" | "discovery" | "token">();
  /** Email domains and the tenant Microsoft names for each; "hang" never answers. */
  const domains = new Map<string, string>();
  /** The tenants an app is registered in; one not listed here is in every tenant. */
  const homes = new Map<string, readonly string[]>();
  const expired = new Set<string>();
  const published = await generateKeyPair("RS256", { extractable: true });
  const other = await generateKeyPair("RS256", { extractable: true });
  const jwk = { ...(await exportJWK(published.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const secrets = new Map<string, string>();
  const grants = new Map<
    string,
    Grant & { challenge: string; nonce: string; client: string; maxAge: string | null }
  >();
  const requests: URLSearchParams[] = [];

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const [, tenant = "", ...rest] = url.pathname.split("/");
      const path = rest.join("/");
      const refuse = (error: string, error_description: string, status = 400) =>
        Response.json({ error, error_description }, { status });
      const unavailable =
        (path.startsWith("v2.0/.well-known") && down.has("discovery")) ||
        (path === "discovery/v2.0/keys" && down.has("keys")) ||
        (path === "oauth2/v2.0/token" && down.has("token"));
      if (unavailable) return new Response("unavailable", { status: 503 });
      if (!tenants.includes(tenant)) {
        const named = domains.get(tenant);
        if (named === "hang") await Bun.sleep(30_000);
        else if (named && path === "v2.0/.well-known/openid-configuration")
          return Response.json({ issuer: `${url.origin}/${named}/v2.0` });
        return refuse("invalid_tenant", "AADSTS90002: Tenant not found.");
      }
      const issuer = `${url.origin}/${tenant}/v2.0`;
      if (path === "v2.0/.well-known/openid-configuration") return Response.json({ issuer });
      if (path === "discovery/v2.0/keys") return Response.json({ keys: [jwk] });
      if (path !== "oauth2/v2.0/token") return new Response("not found", { status: 404 });
      const body = new URLSearchParams(await req.text());
      requests.push(body);
      if (body.get("grant_type") === "client_credentials") {
        const client = body.get("client_id") ?? "";
        const home = homes.get(client);
        if (!secrets.has(client) || (home && !home.includes(tenant)))
          return refuse("unauthorized_client", "AADSTS700016: Application not found.");
        if (body.get("client_secret") !== secrets.get(client))
          return refuse("invalid_client", "AADSTS7000215: Invalid client secret provided.", 401);
        if (expired.has(client))
          return refuse("invalid_client", "AADSTS7000222: The client secret has expired.", 401);
        return Response.json({ access_token: "never-kept", token_type: "Bearer" });
      }
      const grant = grants.get(body.get("code") ?? "");
      if (!grant) return refuse("invalid_grant", "AADSTS70008: The code has expired.");
      grants.delete(body.get("code") as string);
      if (grant.status) return new Response("unavailable", { status: grant.status });
      if (grant.error) return Response.json(grant.error, { status: 401 });
      if (body.get("client_secret") !== secrets.get(grant.client))
        return refuse("invalid_client", "AADSTS7000215: Invalid client secret provided.", 401);
      const challenge = new Bun.CryptoHasher("sha256")
        .update(body.get("code_verifier") ?? "")
        .digest("base64url");
      if (challenge !== grant.challenge) return refuse("invalid_grant", "PKCE verification failed");
      const now = Math.floor(Date.now() / 1000);
      const claims: JWTPayload = {
        iss: issuer,
        aud: grant.client,
        tid: tenant,
        nonce: grant.nonce,
        iat: grant.expired ? now - 7200 : now,
        exp: grant.expired ? now - 3600 : now + 3600,
        // Asked for a max_age, the person has just signed in and the token says when.
        ...(grant.maxAge !== null && { auth_time: now }),
        ...grant.claims,
      };
      const id_token = await new SignJWT(claims)
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .sign(grant.forged ? other.privateKey : published.privateKey);
      return Response.json({ id_token, access_token: "never-kept", refresh_token: "never-kept" });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    /** The token request bodies, oldest first. */
    requests,
    down,
    domains,
    expired,
    register(clientId: string, secret: string, only?: readonly string[]) {
      secrets.set(clientId, secret);
      if (only) homes.set(clientId, only);
    },
    /** What the browser is sent back with after the person signs in at the authorize URL. */
    authorize(authorizeUrl: string, grant: Grant = {}) {
      const at = new URL(authorizeUrl);
      const code = crypto.randomUUID();
      grants.set(code, {
        ...grant,
        challenge: at.searchParams.get("code_challenge") as string,
        nonce: at.searchParams.get("nonce") as string,
        client: at.searchParams.get("client_id") as string,
        maxAge: at.searchParams.get("max_age"),
      });
      return { code, state: at.searchParams.get("state") as string };
    },
    stop: () => server.stop(true),
  };
}

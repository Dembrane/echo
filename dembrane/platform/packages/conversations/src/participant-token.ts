import { createCipheriv, createDecipheriv, createHmac, timingSafeEqual } from "node:crypto";
import { ForbiddenError, UnauthenticatedError } from "@dembrane/core";

/**
 * The portal's credential for one conversation (CTO decision Q7): an HMAC over the
 * conversation and project ids, issued by initiate and sent back on every call that
 * touches the conversation. It replaces the conversation UUID as the capability; while
 * the portal and the iOS app move over, a call without a token still works unless
 * PARTICIPANT_TOKEN_REQUIRED is on, and a call with a wrong token is always refused.
 */
export const PARTICIPANT_TOKEN_HEADER = "x-participant-token";
const VERSION = "p1";
const SHARE_VERSION = "r1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ParticipantClaims {
  readonly conversationId: string;
  readonly projectId: string;
}

export class ParticipantTokens {
  private readonly key: Buffer;
  private readonly shareKey: Buffer;
  private readonly shareIvKey: Buffer;

  constructor(
    secret: string,
    private readonly required: boolean,
  ) {
    // A derived key: the auth secret signs sessions, this signs portal capabilities.
    this.key = createHmac("sha256", secret).update("echo participant token v1").digest();
    this.shareKey = createHmac("sha256", secret).update("echo receipt share v1").digest();
    this.shareIvKey = createHmac("sha256", secret).update("echo receipt share iv v1").digest();
  }

  /**
   * An opaque, read-only credential for one conversation's checked receipt. The same token
   * every time: the IV is derived from the id, so it repeats only for the same plaintext.
   */
  issueShare(conversationId: string): string {
    if (!UUID.test(conversationId)) throw new Error("issueShare needs a conversation UUID");
    const plain = Buffer.from(conversationId.replace(/-/g, ""), "hex");
    const iv = createHmac("sha256", this.shareIvKey).update(plain).digest().subarray(0, 12);
    const cipher = createCipheriv("aes-256-gcm", this.shareKey, iv);
    const sealed = Buffer.concat([cipher.update(plain), cipher.final()]);
    const token = Buffer.concat([iv, sealed, cipher.getAuthTag()]).toString("base64url");
    return `${SHARE_VERSION}.${token}`;
  }

  /** The conversation id of a share token this server issued; null otherwise. */
  readShare(token: string): string | null {
    const [v, body, extra] = token.split(".");
    if (v !== SHARE_VERSION || !body || extra !== undefined) return null;
    const raw = Buffer.from(body, "base64url");
    if (raw.length !== 44 || raw.toString("base64url") !== body) return null;
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.shareKey, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(28));
      const hex = Buffer.concat([decipher.update(raw.subarray(12, 28)), decipher.final()]).toString(
        "hex",
      );
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    } catch {
      return null;
    }
  }

  issue(c: ParticipantClaims): string {
    const body = Buffer.from(`${c.conversationId}.${c.projectId}`).toString("base64url");
    return `${VERSION}.${body}.${this.sign(body)}`;
  }

  /** The claims of a well-formed, correctly signed token; null otherwise. */
  read(token: string): ParticipantClaims | null {
    const [v, body, sig] = token.split(".");
    if (v !== VERSION || !body || !sig) return null;
    const want = Buffer.from(this.sign(body));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    const [conversationId, projectId] = Buffer.from(body, "base64url").toString().split(".");
    return conversationId && projectId ? { conversationId, projectId } : null;
  }

  /**
   * Checks a call on one conversation. With a token, it must name this conversation
   * (and project, when the route has one); without, the call passes unless tokens are
   * required. Returns whether a valid token was presented.
   */
  check(header: string | undefined, conversationId: string, projectId?: string): boolean {
    if (!header) {
      if (this.required) throw new UnauthenticatedError("participant.token_required");
      return false;
    }
    this.verify(header, conversationId, projectId);
    return true;
  }

  /**
   * Strict check for routes that always require a valid participant token regardless
   * of PARTICIPANT_TOKEN_REQUIRED (landscape, handoff, public-intake).
   */
  require(
    header: string | undefined,
    conversationId: string,
    projectId?: string,
  ): ParticipantClaims {
    if (!header) throw new UnauthenticatedError("participant.token_required");
    return this.verify(header, conversationId, projectId);
  }

  private verify(header: string, conversationId: string, projectId?: string): ParticipantClaims {
    const claims = this.read(header);
    if (
      !claims ||
      claims.conversationId !== conversationId ||
      (projectId !== undefined && claims.projectId !== projectId)
    )
      throw new ForbiddenError("participant.token_invalid");
    return claims;
  }

  private sign(body: string): string {
    return createHmac("sha256", this.key).update(body).digest("base64url");
  }
}

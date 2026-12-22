import { withHeldOrgs } from "@dembrane/access";
import { staffKeyClaims } from "@dembrane/accounts";
import { FIELD_KINDS, fieldRefs, paramKind, type Ref, scopeResolver } from "@dembrane/audit";
import { heldOf, passedCode, type SignIn, standings } from "@dembrane/auth";
import { PARTICIPANT_TOKEN_HEADER } from "@dembrane/conversations";
import { ForbiddenError } from "@dembrane/core";
import type { RequestSession } from "@dembrane/http";
import type { Context, MiddlewareHandler } from "hono";
import type { Deps, Env } from "../deps";
import { handlerOf, smallJson } from "./audit";

const PORTAL_CONVERSATION = "^/api/participant/projects/[^/]+/conversations/[^/]+";
/**
 * The portal's routes that answer with what was said in one recording, or remove some of it.
 */
const PORTAL_RECORDING: Readonly<Record<string, RegExp>> = {
  GET: new RegExp(`${PORTAL_CONVERSATION}(/chunks|/replies)?$`),
  DELETE: new RegExp(`${PORTAL_CONVERSATION}/chunks/[^/]+$`),
};

/**
 * What a member who still has to set two-step up keeps: their account, the list of their
 * organisations, help, and everything about two-step itself. Sign-in's own routes answer
 * before this, and a participant's routes carry no dashboard account.
 */
const OPEN: readonly RegExp[] = [
  /^\/api\/participant\//,
  /^\/api\/v2\/me\/?$/,
  /^\/api\/v2\/me\/(session|two-step|announcements)(\/|$)/,
  /^\/api\/user-settings\/(me|tfa\/[a-z]+)$/,
];

type SignInRow = Pick<
  RequestSession,
  "userId" | "userAgent" | "createdAt" | "secondStepAt" | "providerSecondStep" | "ssoTenantId"
>;

/** An API key is judged by what its owner has set up, not by a sign-in of its own. */
const signInOf = (s: SignInRow): SignIn | null =>
  staffKeyClaims(s.userAgent, s.createdAt)
    ? null
    : {
        secondStepAt: s.secondStepAt,
        providerSecondStep: s.providerSecondStep,
        ssoTenantId: s.ssoTenantId,
      };

/** Whether this sign-in has given a code that still counts. */
const codeGiven = async (db: Deps["db"], session: SignInRow): Promise<boolean> => {
  const signIn = signInOf(session);
  return signIn !== null && (await passedCode(db, session.userId, signIn.secondStepAt));
};

/** The organisations this sign-in is held out of now. */
export async function heldFrom(
  db: Deps["db"],
  session: SignInRow,
  alsoFor: readonly string[],
): Promise<ReadonlySet<string>> {
  // A code accepted for this sign-in meets every organisation's requirement.
  if (await codeGiven(db, session)) return new Set();
  const signIn = signInOf(session);
  const list = await standings(db, {
    userId: session.userId,
    signIn,
    ...(alsoFor.length > 0 && { alsoFor: [...alsoFor] }),
  });
  return heldOf(list, signIn);
}

/** As much of a body as the gate reads for what it names; only held sign-ins pay for it. */
const GATE_CAP = 1024 * 1024;

/** Fields of a query or body that name what is acted on, beside the ones the trail reads. */
const LIST_FIELDS: Readonly<Record<string, string>> = { conversation_ids: "conversation_id" };

/**
 * Holds a member out of the data of an organisation that requires two-step sign-in until
 * they have met it, on every route that names something of the organisation's, and tells
 * the access rules so that what a route lists on its own leaves it out too.
 */
export function twoStepGate(deps: Deps): MiddlewareHandler<Env> {
  const resolve = scopeResolver(deps.db);

  /** The organisations the request names, in its path, query or body. */
  const named = async (c: Context<Env>): Promise<Set<string>> => {
    const refs: Ref[] = [];
    const handler = handlerOf(c);
    for (const [name, id] of handler?.params ?? []) {
      const kind = paramKind(handler?.pattern ?? "", name);
      if (kind) refs.push({ kind, id });
    }
    const fields = Object.keys(FIELD_KINDS);
    const body =
      c.req.method === "GET" ? null : await smallJson(c.req.raw, { cap: GATE_CAP, anyText: true });
    const sent = [c.req.query(), body];
    for (const from of sent) {
      refs.push(...fieldRefs(from, fields));
      for (const [list, field] of Object.entries(LIST_FIELDS)) {
        const ids = (from as Record<string, unknown> | null)?.[list];
        if (ids) refs.push(...fieldRefs({ [field]: ids }, [field]));
      }
    }
    const orgs = new Set<string>();
    for (const ref of refs) {
      const found = await resolve(ref);
      if (Array.isArray(found)) for (const scope of found) orgs.add(scope.orgId);
    }
    return orgs;
  };

  return async (c, next) => {
    const who = c.get("principal");
    const session = c.get("session");
    // Help stays open to a held member and still has to know what they are held out of.
    const help = c.req.path.startsWith("/api/v2/support/");
    // The portal holds a participant token for a recording of its own, which the route
    // checks. Without one a signed-in reader is a member like on any other route.
    const asMember =
      PORTAL_RECORDING[c.req.method]?.test(c.req.path) === true &&
      !c.req.header(PARTICIPANT_TOKEN_HEADER);
    const open = !help && !asMember && OPEN.some((path) => path.test(c.req.path));
    if (!who || !session || open) return next();
    // Nothing is left to ask once this sign-in has given the code.
    if (await codeGiven(deps.db, session)) return next();

    // Staff reach organisations they do not belong to, under those organisations' rules.
    if (help) return withHeldOrgs(await heldFrom(deps.db, session, []), next);

    const staff = who.isStaff || (who.staffPolicies?.length ?? 0) > 0;
    const asked = staff ? await named(c) : null;
    const alsoFor = [...(asked ?? [])];
    const held = await heldFrom(deps.db, session, alsoFor);
    c.set("twoStepAsked", { held, alsoFor });
    if (held.size === 0) return next();
    for (const orgId of asked ?? (await named(c)))
      if (held.has(orgId))
        throw new ForbiddenError("two_step.required", { params: { org_id: orgId } });
    await withHeldOrgs(held, next);
  };
}

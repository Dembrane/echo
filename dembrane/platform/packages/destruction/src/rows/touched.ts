/**
 * What destroying conversations does to the things made from them. The same list drives a
 * destruction, the report mode's counts, the destruction record and the statement, so none
 * of them can claim something the others do not do.
 */
export type DerivedKind = "report" | "chat" | "analysis" | "map" | "popcorn" | "canvas";
export type Effect = "destroyed" | "changed";

/** One thing made from content, as a destruction record lists it. */
export interface Derived {
  readonly type: DerivedKind;
  readonly id: string;
  readonly effect: Effect;
}

/** The same with the conversations it is touched for. */
export interface Touched extends Derived {
  readonly from: readonly string[];
}

/** One list without doubles; something both changed and destroyed counts as destroyed. */
export function mergeDerived(...lists: (readonly Derived[])[]): Derived[] {
  const all = new Map<string, Derived>();
  for (const list of lists)
    for (const { type, id, effect } of list) {
      const key = `${type}:${id}`;
      if (all.get(key)?.effect !== "destroyed") all.set(key, { type, id, effect });
    }
  return [...all.keys()].sort().map((k) => all.get(k) as Derived);
}

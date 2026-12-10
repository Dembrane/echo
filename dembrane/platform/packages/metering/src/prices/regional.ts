import type { UnitPrices } from "./book";

/** Google prices regional (non-global) endpoints 10% above the global list price. */
export const VERTEX_REGIONAL_UPLIFT = 1.1;

/** The factor on Vertex list prices for calls made at LLM_VERTEX_LOCATION. */
export const vertexUplift = (location: string): number =>
  location.trim().toLowerCase() === "global" ? 1 : VERTEX_REGIONAL_UPLIFT;

// Google's page lists a non-global price only for GA Gemini 3 and later; embeddings are global only.
const UPLIFTED_MODEL = /^gemini-(\d+)(?![\d])/;
const upliftedModel = (model: string) => {
  const major = UPLIFTED_MODEL.exec(model)?.[1];
  return major !== undefined && Number(major) >= 3;
};

const scale = (v: number | null, f: number) =>
  v === null ? null : Number((v * f).toPrecision(12));

/**
 * The list prices a call at `location` is billed. The one place the regional uplift is applied,
 * to synced and hand prices alike, so a models.dev sync (global prices) cannot drop it. Token
 * prices only: per audio second and per lookup prices are other providers' or flat.
 */
export function regionalPrices(
  provider: string,
  model: string,
  p: UnitPrices,
  location: string,
): UnitPrices {
  const f = vertexUplift(location);
  if (provider !== "vertex" || f === 1 || !upliftedModel(model)) return p;
  const lc = p.longContext;
  return {
    ...p,
    inputPerM: scale(p.inputPerM, f),
    cachedInputPerM: scale(p.cachedInputPerM, f),
    audioInputPerM: scale(p.audioInputPerM, f),
    outputPerM: scale(p.outputPerM, f),
    longContext: lc
      ? {
          threshold: lc.threshold,
          inputPerM: scale(lc.inputPerM, f) as number,
          cachedInputPerM: scale(lc.cachedInputPerM, f),
          outputPerM: scale(lc.outputPerM, f) as number,
        }
      : null,
  };
}

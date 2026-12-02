import { isIP } from "node:net";

/** An IPv6 address in its one shortest spelling. */
const canonical = (v6: string) => new URL(`http://[${v6}]`).hostname.slice(1, -1);

/**
 * A participant's address as the trail keeps it: IPv4 with the last part set to 0, IPv6 cut
 * to its first 48 bits, so it places a network and not a device. An IPv4-mapped IPv6 address
 * counts as IPv4. Anything else that arrives in its place is dropped.
 */
export function shortAddress(address: string | null | undefined): string | null {
  const [text = ""] = (address ?? "").trim().split("%");
  if (isIP(text) === 4) return `${text.slice(0, text.lastIndexOf("."))}.0`;
  if (isIP(text) !== 6) return null;
  const [head = "", tail = ""] = canonical(text).split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const zeros = Array<string>(8 - front.length - back.length).fill("0");
  const groups = [...front, ...zeros, ...back];
  if (groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff") {
    const [high = 0, low = 0] = groups.slice(6).map((g) => Number.parseInt(g, 16));
    return [high >> 8, high & 255, low >> 8, 0].join(".");
  }
  return canonical(`${groups.slice(0, 3).join(":")}::`);
}

/** How many link steps each organisation is from `focus`, up to `maxHops`; farther ones are left out. */
export function hopsFrom(
	neighbours: ReadonlyMap<string, readonly string[]>,
	focus: string,
	maxHops: number,
): Map<string, number> {
	const hops = new Map([[focus, 0]]);
	let ring = [focus];
	for (let d = 1; d <= maxHops && ring.length > 0; d++) {
		const next: string[] = [];
		for (const k of ring)
			for (const nb of neighbours.get(k) ?? [])
				if (!hops.has(nb)) {
					hops.set(nb, d);
					next.push(nb);
				}
		ring = next;
	}
	return hops;
}

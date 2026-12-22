/**
 * Names a sidebar link by where it goes: "/w/<id>/projects/<id>/report" is
 * "nav-projects-report". Click tracking reads test ids, so only the fixed words
 * of a route count; ids, languages and query strings never end up in the name.
 */
export const navTestId = (to: string): string => {
	const words = to
		.split(/[?#]/)[0]
		.split("/")
		.filter((part) => /^[a-z][a-z-]+$/.test(part));
	return ["nav", ...words.slice(-2)].join("-");
};

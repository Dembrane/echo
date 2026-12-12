/** Guard dictionary lookups on the ES2020 browser target, even for JSON keys. */
export function hasOwn(record: object, key: PropertyKey): boolean {
	return Object.getOwnPropertyDescriptor(record, key) !== undefined;
}

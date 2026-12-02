import { expect, test } from "bun:test";
import { shortAddress } from "../src/address";

test("an IPv4 address loses its last part", () => {
  expect(shortAddress("198.51.100.23")).toBe("198.51.100.0");
  expect(shortAddress(" 203.0.113.255 ")).toBe("203.0.113.0");
});

test("an IPv6 address keeps its first 48 bits, however it is spelled", () => {
  expect(shortAddress("2001:db8:abcd:12:3456:789a:bcde:f012")).toBe("2001:db8:abcd::");
  expect(shortAddress("2001:0DB8:ABCD:0012:0000:0000:0000:0001")).toBe("2001:db8:abcd::");
  expect(shortAddress("2001:db8::1")).toBe("2001:db8::");
  expect(shortAddress("fe80::1ff:fe23:4567:890a%eth0")).toBe("fe80::");
  expect(shortAddress("64:ff9b::198.51.100.23")).toBe("64:ff9b::");
  expect(shortAddress("::1")).toBe("::");
});

test("an IPv4 address written as IPv6 counts as IPv4", () => {
  expect(shortAddress("::ffff:198.51.100.23")).toBe("198.51.100.0");
  expect(shortAddress("::ffff:c633:6417")).toBe("198.51.100.0");
});

test("what is not an address is not kept", () => {
  for (const text of ["unknown", "198.51.100.23:443", "[2001:db8::1]:443", "999.1.1.1", "", null])
    expect(shortAddress(text)).toBeNull();
});

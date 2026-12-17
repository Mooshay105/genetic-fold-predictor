import { expect, test } from "bun:test";
import { readCookie } from "./cookies";

test("readCookie finds a cookie by exact name and decodes it", () => {
	expect(readCookie("a=1; font=roboto; analytics_consent=granted", "font")).toBe("roboto");
	expect(readCookie("myfont=comic; font=legible", "font")).toBe("legible");
	expect(readCookie("x=a%20b", "x")).toBe("a b");
	expect(readCookie("font=", "font")).toBe("");
	expect(readCookie("", "font")).toBeUndefined();
	expect(readCookie("novalue; other=1", "novalue")).toBeUndefined();
	expect(readCookie("bad=%E0%A4%A", "bad")).toBeUndefined();
});

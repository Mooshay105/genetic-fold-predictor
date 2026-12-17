import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUDIT_FILE, AuditEntry, AuditLog } from "./audit";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-audit-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const entry = (at: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({ at, kind: "fold", outcome: "refused", ...extra });

test("records only metadata fields, newest first, in a private file", () => {
	const log = new AuditLog(dir);
	expect(log.list()).toEqual([]);
	log.record({ ...entry("2026-12-01T00:00:00.000Z", { provider: "commec", requester: "user_1", scope: "clerk:org_1" }), sequence: "MKTAYIAK", name: "secret" } as AuditEntry);
	log.record(entry("2026-12-02T00:00:00.000Z", { outcome: "unavailable", jobId: "abc", provider: "" }));
	expect(log.list()).toEqual([
		{ at: "2026-12-02T00:00:00.000Z", kind: "fold", outcome: "unavailable", jobId: "abc" },
		{ at: "2026-12-01T00:00:00.000Z", kind: "fold", outcome: "refused", provider: "commec", requester: "user_1", scope: "clerk:org_1" },
	]);
	expect(log.list(1)).toHaveLength(1);
	const text = readFileSync(join(dir, AUDIT_FILE), "utf8");
	expect(text).not.toContain("MKTAYIAK");
	expect(text).not.toContain("secret");
	expect(statSync(join(dir, AUDIT_FILE)).mode & 0o777).toBe(0o600);
});

test("records nothing while turned off and reports each toggle", () => {
	const toggles: boolean[] = [];
	const log = new AuditLog(dir, { enabled: false, retentionDays: 7, onToggle: (enabled) => toggles.push(enabled) });
	log.record(entry("2026-12-01T00:00:00.000Z"));
	expect(existsSync(join(dir, AUDIT_FILE))).toBe(false);
	expect(log.summary()).toEqual({ enabled: false, retentionDays: 7, entries: [] });
	log.setEnabled(true);
	log.record(entry("2026-12-01T00:00:00.000Z"));
	expect(log.enabled).toBe(true);
	expect(log.summary().entries).toHaveLength(1);
	log.setEnabled(false);
	expect(toggles).toEqual([true, false]);
	expect(log.list()).toHaveLength(1);
});

test("skips unreadable lines and purges them with expired entries", () => {
	const log = new AuditLog(dir, { retentionDays: 1 });
	expect(log.purgeExpired()).toBe(0);
	const now = Date.parse("2026-12-10T00:00:00.000Z");
	log.record(entry("2026-12-08T00:00:00.000Z"));
	log.record(entry("2026-12-09T00:00:00.000Z"));
	appendFileSync(join(dir, AUDIT_FILE), "not json\n{\"at\":1}\n");
	expect(log.list()).toHaveLength(2);
	expect(log.purgeExpired(now)).toBe(3);
	expect(log.list()).toEqual([entry("2026-12-09T00:00:00.000Z")]);
	expect(log.purgeExpired(now)).toBe(0);
	expect(existsSync(join(dir, `${AUDIT_FILE}.tmp`))).toBe(false);
});

import { expect, test } from "bun:test";
import { mainService, serviceFromCgroup } from "./restart";

test("reads services from cgroup v1 and v2 files", () => {
	expect(serviceFromCgroup("12:pids:/system.slice/fold-server.service\n1:name=systemd:/system.slice/fold-server.service\n")).toEqual({
		unit: "fold-server.service",
		user: false,
	});
	expect(serviceFromCgroup("")).toBeNull();
	expect(serviceFromCgroup("0::/\n")).toBeNull();
	expect(serviceFromCgroup("0::/user.slice/user-1000.slice/session-2.scope\n")).toBeNull();
});

test("smoke: asking about a PID that is no service's main process returns null without throwing", () => {
	expect(mainService(-1)).toBeNull();
});

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** A systemd service that runs this process. */
export type SystemdService = {
	/** Unit name, such as `fold-server.service`. */
	unit: string;
	/** Whether it is a user service (`systemctl --user`). */
	user: boolean;
};

/** A systemd service whose main process is this one. */
export type MainService = SystemdService & {
	/** Whether systemd starts it again after it exits with an error. */
	restarts: boolean;
};

/** `Restart=` values that start a service again after it exits with a non-zero code. */
const RESTARTS_ON_FAILURE = new Set(["on-failure", "always"]);

/**
 * Finds the systemd service in a `/proc/<pid>/cgroup` file. Scopes (terminals,
 * desktop apps) are not services, so a server started by hand returns null
 * even though it inherits systemd's environment variables.
 * @param cgroup The cgroup file text.
 * @returns The service, or null when the process is not in one.
 */
export function serviceFromCgroup(cgroup: string): SystemdService | null {
	for (const line of cgroup.split("\n")) {
		const path = line.split(":").slice(2).join(":");
		const unit = path.split("/").pop() ?? "";
		if (unit.endsWith(".service") && !/^user@\d+\.service$/.test(unit)) {
			return { unit, user: path.includes("/user@") };
		}
	}
	return null;
}

/**
 * Finds the systemd service this process is the main process of, and whether
 * systemd starts it again after an error exit (`Restart=on-failure` or
 * `Restart=always`).
 * @param pid This process's ID.
 * @returns The service, or null when this process is not a service's main process.
 */
export function mainService(pid: number = process.pid): MainService | null {
	let cgroup: string;
	try {
		cgroup = readFileSync("/proc/self/cgroup", "utf8");
	} catch {
		return null;
	}
	const service = serviceFromCgroup(cgroup);
	if (!service) return null;
	const result = spawnSync(
		"systemctl",
		[...(service.user ? ["--user"] : []), "show", "--property=MainPID", "--property=Restart", service.unit],
		{ encoding: "utf8", timeout: 5_000 },
	);
	if (result.status !== 0) return null;
	const props = Object.fromEntries(
		result.stdout.split("\n").filter(Boolean).map((line) => line.split("=", 2) as [string, string]),
	);
	if (Number(props.MainPID) !== pid) return null;
	return { ...service, restarts: RESTARTS_ON_FAILURE.has(props.Restart) };
}

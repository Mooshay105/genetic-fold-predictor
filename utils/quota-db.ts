import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { z } from "zod";

const settings = z.object({
	url: z.url({ protocol: /^(libsql|https)$/ }),
	authToken: z.string().trim().min(1),
});

let database: LibSQLDatabase | undefined;

/** Returns the server's shared Drizzle connection, reading credentials only on first use. */
export function quotaDatabase() {
	if (!database) {
		const config = settings.safeParse({
			url: process.env.PROTEIN_FOLD_PREDICTOR_TURSO_DATABASE_URL,
			authToken: process.env.PROTEIN_FOLD_PREDICTOR_TURSO_AUTH_TOKEN,
		});
		if (!config.success) throw new Error("Quota storage is not configured.");
		database = drizzle(createClient(config.data));
	}
	return database;
}

// The real Better Auth instance, used by server code inside the Worker.
// (Settings live in auth-options.ts. This file adds the Cloudflare parts.)
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { env } from 'cloudflare:workers';
import { APIError } from 'better-auth/api';
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db';
import * as schema from '../db/schema';
import { authOptions } from './auth-options';
import { hashPassword, needsRehash, verifyPassword } from './password';
import { normalizeUsername } from './username';

const db = getDb();

/** Who retired this username (their user id), or undefined if nobody did. Reads 1 row. */
async function retiredBy(username: string): Promise<string | undefined> {
	const row = await db
		.select({ userId: schema.retiredUsernames.userId })
		.from(schema.retiredUsernames)
		.where(eq(schema.retiredUsernames.username, normalizeUsername(username)))
		.get();
	return row?.userId;
}

/** The same error Better Auth gives for a username in use, so our pages show the same message. */
const usernameTaken = () =>
	new APIError('BAD_REQUEST', {
		code: 'USERNAME_IS_ALREADY_TAKEN',
		message: 'Username is already taken. Please try another.',
	});

export const auth = betterAuth({
	...authOptions,

	emailAndPassword: {
		...authOptions.emailAndPassword,
		// Our own password hashing (native scrypt with lighter settings), see password.ts.
		password: {
			hash: hashPassword,
			verify: async ({ hash, password }) => {
				const ok = await verifyPassword({ hash, password });
				// Correct password, but saved with old settings? Save it again with the
				// current settings, so the next log-in is fast. (Each hash has a random
				// salt, so `password = old hash` matches exactly one account row.)
				if (ok && needsRehash(hash)) {
					try {
						await db
							.update(schema.account)
							.set({ password: await hashPassword(password), updatedAt: new Date() })
							.where(eq(schema.account.password, hash));
					} catch (error) {
						// Not fatal: the log-in still works, we just try again next time.
						console.error('Password re-hash failed', error);
					}
				}
				return ok;
			},
		},
	},

	// Store users, sessions and accounts in D1, through Drizzle.
	database: drizzleAdapter(db, { provider: 'sqlite', schema }),

	// Old usernames are retired, never given to someone else (step 13): a
	// shared /u/<old name> link must show "not found", not another person.
	// These run for every way a user is created or changed (our pages AND
	// Better Auth's own /sign-up and /update-user routes).
	databaseHooks: {
		user: {
			create: {
				before: async (data) => {
					if (typeof data.username === 'string' && (await retiredBy(data.username)) !== undefined) {
						throw usernameTaken();
					}
				},
			},
			update: {
				before: async (data, context) => {
					if (typeof data.username !== 'string') return;
					const next = normalizeUsername(data.username);
					const me = context?.context.session?.user;
					// Someone else's old name: taken. (Your own old name: you may have it back.)
					const owner = await retiredBy(next);
					if (owner !== undefined && owner !== me?.id) throw usernameTaken();
					const current = typeof me?.username === 'string' ? me.username : null;
					if (me && current && current !== next) {
						// Retire the name you're leaving; take yours back off the list if
						// you're returning to it. Both in one batch.
						await db.batch([
							db
								.insert(schema.retiredUsernames)
								.values({ username: current, userId: me.id })
								.onConflictDoUpdate({
									target: schema.retiredUsernames.username,
									set: { userId: me.id, retiredAt: new Date() },
								}),
							db
								.delete(schema.retiredUsernames)
								.where(and(eq(schema.retiredUsernames.username, next), eq(schema.retiredUsernames.userId, me.id))),
						]);
					}
				},
			},
		},
	},

	// Signs session cookies so they can't be forged.
	// Local: from .dev.vars. Production: a Cloudflare secret.
	secret: env.BETTER_AUTH_SECRET,

	// The site's public address. Local: http://localhost:4321 (.dev.vars).
	// Production: https://top4.top4.workers.dev (wrangler.jsonc "vars").
	baseURL: env.BETTER_AUTH_URL,
});

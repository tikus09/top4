// Better Auth settings shared by:
//   - src/lib/auth.ts (the real thing, running inside the Worker)
//   - better-auth.config.ts (only used by the CLI to generate database tables)
//
// Keep this file free of Cloudflare-only imports, so the CLI can read it on your computer.
import type { BetterAuthOptions } from 'better-auth';
import { username } from 'better-auth/plugins';
import { normalizeUsername, USERNAME_MAX, USERNAME_MIN, usernameProblem } from './username';

export const authOptions = {
	appName: 'Top 4',

	// Sign up and log in with email + password.
	// Email verification is off for now (it needs an email-sending service).
	emailAndPassword: {
		enabled: true,
		minPasswordLength: 8,
		maxPasswordLength: 128,
		// After sign-up, the user is logged in right away.
		autoSignIn: true,
	},

	plugins: [
		// Usernames (the address of a public profile, /u/anna). Adds one column,
		// user.username: unique, stored in small letters, empty for accounts made
		// before usernames existed (they choose one at /welcome/username).
		// The rules live in src/lib/username.ts, shared with our own forms.
		username({
			minUsernameLength: USERNAME_MIN,
			maxUsernameLength: USERNAME_MAX,
			usernameNormalization: normalizeUsername,
			// Check the rules on the saved form ("Anna" is checked as "anna").
			validationOrder: { username: 'post-normalization' },
			usernameValidator: (value) => usernameProblem(value) === null,
			// We show the display name, not a separately-capitalised username.
			displayUsername: false,
		}),
	],

	// Log in with email only. The plugin would also add "log in with username";
	// switching that route off keeps one way to log in.
	// /is-username-available is off too: it doesn't know about retired
	// usernames (src/lib/auth.ts), so it could call a retired name "free".
	disabledPaths: ['/sign-in/username', '/is-username-available'],
} satisfies BetterAuthOptions;

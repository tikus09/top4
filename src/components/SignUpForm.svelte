<script lang="ts">
	// Sign-up form. On success, Better Auth logs the new user in (autoSignIn)
	// and sets the session cookie, then we go to the home page.
	import { authClient } from '../lib/auth-client';
	import { normalizeUsername, suggestUsername, USERNAME_MAX, USERNAME_RULES, usernameProblem } from '../lib/username';
	import PasswordField from './PasswordField.svelte';

	interface Props {
		/** Where to go after signing up. Already checked by the server (signup.astro). */
		next?: string;
	}
	let { next = '/' }: Props = $props();

	// Form fields. bind:value (below) keeps them in sync with the inputs.
	let name = $state('');
	let username = $state('');
	let email = $state('');
	let password = $state('');
	// Once the visitor types their own username, stop suggesting one.
	let usernameEdited = $state(false);

	// Leaving the name field: suggest a username from the first name
	// ("Татьяна" → "tatyana"). Whether it's free is checked when the form is sent.
	function suggestFromName() {
		if (!usernameEdited && name.trim()) username = suggestUsername(name);
	}

	let errorMessage = $state<string | null>(null);
	let submitting = $state(false);

	async function handleSubmit(event: SubmitEvent) {
		// Stop the browser's default form submit (a full page reload).
		event.preventDefault();
		errorMessage = null;

		// Same rules as the server (src/lib/username.ts), checked here first so
		// the message is clear and nothing is sent.
		const cleanUsername = normalizeUsername(username);
		const problem = usernameProblem(cleanUsername);
		if (problem) {
			errorMessage = `Username: ${problem}`;
			return;
		}

		submitting = true;
		try {
			// POST /api/auth/sign-up/email
			const { error } = await authClient.signUp.email({ name, email, password, username: cleanUsername });
			if (error) {
				// For example: "User already exists. Use another email."
				errorMessage =
					error.code === 'USERNAME_IS_ALREADY_TAKEN'
						? `The username “${cleanUsername}” is already taken. Please choose another one.`
						: (error.message ?? 'Sign-up failed. Please try again.');
				return;
			}
			// Full page load, so the whole site sees the new session cookie.
			window.location.href = next;
		} catch {
			errorMessage = 'Could not reach the server. Check your connection and try again.';
		} finally {
			submitting = false;
		}
	}
</script>

<form class="stack" onsubmit={handleSubmit}>
	<div class="field">
		<label class="field-label" for="signup-name">Display name</label>
		<input
			class="input"
			id="signup-name"
			name="name"
			type="text"
			bind:value={name}
			onblur={suggestFromName}
			required
			maxlength="50"
			autocomplete="nickname"
			aria-describedby="signup-name-hint"
		/>
		<p class="field-hint" id="signup-name-hint">Shown on your profile. You can use spaces.</p>
	</div>

	<div class="field">
		<label class="field-label" for="signup-username">Username</label>
		<input
			class="input"
			id="signup-username"
			name="username"
			type="text"
			bind:value={username}
			oninput={() => (usernameEdited = true)}
			required
			maxlength={USERNAME_MAX}
			autocomplete="off"
			autocapitalize="none"
			spellcheck="false"
			aria-describedby="signup-username-hint"
		/>
		<p class="field-hint" id="signup-username-hint">
			The address of your public profile. {USERNAME_RULES}
		</p>
	</div>

	<div class="field">
		<label class="field-label" for="signup-email">Email</label>
		<input
			class="input"
			id="signup-email"
			name="email"
			type="email"
			bind:value={email}
			required
			autocomplete="email"
			aria-describedby="signup-email-hint"
		/>
		<p class="field-hint" id="signup-email-hint">Only used to log in. Never shown to anyone.</p>
	</div>

	<!-- autocomplete="new-password" lets password managers suggest a strong one -->
	<PasswordField
		label="Password"
		bind:value={password}
		autocomplete="new-password"
		minlength={8}
		maxlength={128}
		hint="At least 8 characters."
	/>

	{#if errorMessage}
		<!-- role="alert" makes screen readers announce the error straight away -->
		<p class="alert alert-error" role="alert">{errorMessage}</p>
	{/if}

	<!-- aria-busy tells screen readers the form is working on it -->
	<button type="submit" class="btn btn-primary btn-block" disabled={submitting} aria-busy={submitting}>
		{submitting ? 'Creating account…' : 'Create account'}
	</button>
</form>

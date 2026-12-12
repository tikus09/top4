<script lang="ts">
	// Sign-up form. On success, Better Auth logs the new user in (autoSignIn)
	// and sets the session cookie, then we go to the home page.
	import { authClient } from '../lib/auth-client';
	import PasswordField from './PasswordField.svelte';

	// Form fields. bind:value (below) keeps them in sync with the inputs.
	let name = $state('');
	let email = $state('');
	let password = $state('');

	let errorMessage = $state<string | null>(null);
	let submitting = $state(false);

	async function handleSubmit(event: SubmitEvent) {
		// Stop the browser's default form submit (a full page reload).
		event.preventDefault();
		errorMessage = null;
		submitting = true;

		try {
			// POST /api/auth/sign-up/email
			const { error } = await authClient.signUp.email({ name, email, password });
			if (error) {
				// For example: "User already exists. Use another email."
				errorMessage = error.message ?? 'Sign-up failed. Please try again.';
				return;
			}
			// Full page load, so the whole site sees the new session cookie.
			window.location.href = '/';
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
			required
			maxlength="50"
			autocomplete="nickname"
			aria-describedby="signup-name-hint"
		/>
		<p class="field-hint" id="signup-name-hint">Shown on your profile. You can use spaces.</p>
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

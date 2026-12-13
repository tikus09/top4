<script lang="ts">
	// Log-in form. On success, Better Auth sets the session cookie,
	// then we go to `next` (the home page, or the page that sent you here).
	import { authClient } from '../lib/auth-client';
	import PasswordField from './PasswordField.svelte';

	interface Props {
		/** Where to go after logging in. Already checked by the server (login.astro). */
		next?: string;
	}
	let { next = '/' }: Props = $props();

	let email = $state('');
	let password = $state('');

	let errorMessage = $state<string | null>(null);
	let submitting = $state(false);

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		errorMessage = null;
		submitting = true;

		try {
			// POST /api/auth/sign-in/email
			const { error } = await authClient.signIn.email({ email, password });
			if (error) {
				// Better Auth deliberately says "Invalid email or password" for both
				// cases, so attackers can't find out which emails have accounts.
				errorMessage = error.message ?? 'Log-in failed. Please try again.';
				return;
			}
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
		<label class="field-label" for="login-email">Email</label>
		<!-- autocomplete="username": the email is what you log in with, and this
		     is the value password managers look for on log-in forms. -->
		<input
			class="input"
			id="login-email"
			name="email"
			type="email"
			bind:value={email}
			required
			autocomplete="username"
		/>
	</div>

	<!-- autocomplete="current-password" lets password managers fill it in -->
	<PasswordField label="Password" bind:value={password} autocomplete="current-password" />

	{#if errorMessage}
		<!-- role="alert" makes screen readers announce the error straight away -->
		<p class="alert alert-error" role="alert">{errorMessage}</p>
	{/if}

	<!-- aria-busy tells screen readers the form is working on it -->
	<button
		type="submit"
		class="btn btn-primary btn-block"
		disabled={submitting}
		aria-busy={submitting}
	>
		{submitting ? 'Logging in…' : 'Log in'}
	</button>
</form>

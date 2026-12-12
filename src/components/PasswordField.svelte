<script lang="ts">
	// Password input with a "Show" button, so people can check what they typed
	// (hard to get right on a phone keyboard). Used by the log-in and sign-up forms.
	//
	//   <PasswordField label="Password" bind:value={password} autocomplete="current-password" />

	interface Props {
		label: string;
		/** bindable: the parent form reads the typed password through bind:value. */
		value: string;
		/** "current-password" for log-in, "new-password" for sign-up
		 *  (tells password managers whether to fill in or suggest a password). */
		autocomplete: 'current-password' | 'new-password';
		name?: string;
		hint?: string;
		minlength?: number;
		maxlength?: number;
	}

	let {
		label,
		value = $bindable(),
		autocomplete,
		name = 'password',
		hint,
		minlength,
		maxlength,
	}: Props = $props();

	// A unique id for this component, so the label and hint can point to the input.
	const id = $props.id();
	const hintId = `${id}-hint`;

	let visible = $state(false);
</script>

<div class="field">
	<label class="field-label" for={id}>{label}</label>
	<div class="password-wrap">
		<input
			class="input"
			{id}
			{name}
			type={visible ? 'text' : 'password'}
			bind:value
			required
			{minlength}
			{maxlength}
			{autocomplete}
			autocapitalize="off"
			spellcheck="false"
			aria-describedby={hint ? hintId : undefined}
		/>
		<!-- type="button" so clicking it doesn't submit the form.
		     aria-pressed tells screen readers whether the password is showing. -->
		<button
			type="button"
			class="btn btn-ghost toggle"
			aria-pressed={visible}
			aria-controls={id}
			onclick={() => (visible = !visible)}
		>
			{visible ? 'Hide' : 'Show'}<span class="visually-hidden"> password</span>
		</button>
	</div>
	{#if hint}
		<p class="field-hint" id={hintId}>{hint}</p>
	{/if}
</div>

<style>
	.password-wrap {
		position: relative;
	}
	/* Room on the right for the Show button. */
	.password-wrap .input {
		padding-right: 5rem;
	}
	.toggle {
		position: absolute;
		top: 2px;
		right: 2px;
		bottom: 2px;
		min-height: 0;
		padding: 0 var(--space-3);
		font-size: var(--text-sm);
	}
</style>

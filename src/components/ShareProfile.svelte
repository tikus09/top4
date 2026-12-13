<script lang="ts">
	// "Share" / "Copy link" for a profile address.
	// - The link is always shown in a read-only field, so it can be copied by
	//   hand even without JavaScript.
	// - "Copy link" copies it (Clipboard API).
	// - "Share…" opens the phone's own share sheet (Web Share API), only on
	//   devices that have one (most phones).
	// The result is announced to screen readers (role="status").

	interface Props {
		/** The full profile address, e.g. https://top4.top4.workers.dev/u/anna */
		url: string;
		/** Name for the share sheet, e.g. "Anna's Top 4". */
		title: string;
		/** Label above the link: "Your profile link" for your own, "Link to this profile" otherwise. */
		label?: string;
	}
	let { url, title, label = 'Link to this profile' }: Props = $props();

	// Only known after the page has loaded in the browser.
	let canShare = $state(false);
	let canCopy = $state(false);
	$effect(() => {
		canShare = typeof navigator.share === 'function';
		canCopy = typeof navigator.clipboard?.writeText === 'function';
	});

	let status = $state('');
	let field: HTMLInputElement | undefined = $state();

	async function copy() {
		try {
			await navigator.clipboard.writeText(url);
			status = 'Link copied. Paste it in a message to share it.';
		} catch {
			// Some browsers block copying: select the text so it's easy to copy by hand.
			field?.select();
			status = 'Couldn’t copy automatically. The link is selected: copy it with your keyboard or long-press.';
		}
	}
	async function share() {
		try {
			await navigator.share({ title, url });
			status = '';
		} catch (error) {
			// Closing the share sheet isn't an error worth reporting.
			if (error instanceof DOMException && error.name === 'AbortError') return;
			status = 'Sharing didn’t work. Use "Copy link" instead.';
		}
	}
</script>

<div class="share">
	<label class="field-label" for="profile-link">{label}</label>
	<div class="share-row">
		<input
			class="input"
			id="profile-link"
			type="text"
			readonly
			value={url}
			bind:this={field}
			onfocus={(event) => event.currentTarget.select()}
		/>
		{#if canCopy}
			<button type="button" class="btn btn-secondary" onclick={copy}>Copy link</button>
		{/if}
		{#if canShare}
			<button type="button" class="btn btn-primary" onclick={share}>Share…</button>
		{/if}
	</div>
	<p class="muted status" role="status">{status}</p>
</div>

<style>
	.share {
		display: grid;
		gap: var(--space-1);
	}
	/* Phones: the link on its own line, buttons below. Wider: one row. */
	.share-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.share-row .input {
		flex: 1 1 16rem;
		min-width: 0;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
	}
	.status {
		min-height: 1.5em;
		margin: 0;
		font-size: var(--text-sm);
	}
</style>

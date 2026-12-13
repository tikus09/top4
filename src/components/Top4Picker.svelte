<script lang="ts">
	// The Top 4 picker on /me. You change a DRAFT here (add, replace, remove,
	// move left/right), then press "Save" to store it on the server, all at
	// once (POST /api/top4, see src/lib/top4.ts).
	//
	// - Every action is a real button, so it works with a keyboard, a screen
	//   reader and on a phone. Dragging a card onto another slot (mouse) is an
	//   extra shortcut, never the only way.
	// - After each action, keyboard focus goes somewhere sensible (the same set
	//   in its new place, the next set, or back to where you were).
	// - Search inside the picker uses GET /api/search (the same search as
	//   /search). It only runs when you press Search, to keep database reads low.
	// - While there are unsaved changes, leaving the page asks you first.
	import { tick, untrack } from 'svelte';
	import { formatSetNumber, setPath } from '../lib/sets';

	type Pick = { setNum: string; name: string; year: number; imgUrl: string | null; removed?: boolean };
	type Result = { setNum: string; name: string; year: number; imgUrl: string | null };
	type SearchAnswer = { results: Result[]; total: number; page: number; pageCount: number };
	type SaveAnswer = { picks?: Pick[]; error?: string };

	interface Props {
		/** Your saved Top 4, from the server, in order. */
		initial: Pick[];
	}
	let { initial }: Props = $props();

	const SIZE = 4;

	// What's saved on the server, and the draft you're editing. Both START from
	// the saved picks the page was given (untrack: read once, on purpose).
	let saved = $state<Pick[]>(untrack(() => [...initial]));
	let draft = $state<Pick[]>(untrack(() => [...initial]));
	const order = (list: Pick[]) => list.map((pick) => pick.setNum).join('\n');
	const dirty = $derived(order(draft) !== order(saved));

	// Message after saving (or an error). "polite" messages are read out when
	// the screen reader is free; errors use role="alert" and interrupt.
	let message = $state<{ kind: 'success' | 'error'; text: string; logIn?: boolean } | null>(null);
	let saving = $state(false);

	// The search panel: which slot it's choosing for (0–3), or null when closed.
	let choosingFor = $state<number | null>(null);
	let query = $state('');
	let results = $state<Result[]>([]);
	let total = $state(0);
	let page = $state(1);
	let pageCount = $state(1);
	let searched = $state(false);
	let searching = $state(false);
	let searchError = $state<string | null>(null);

	// Move keyboard focus to an element by id, once the page has updated.
	async function focusId(...ids: string[]) {
		await tick();
		for (const id of ids) {
			const element = document.getElementById(id) as HTMLButtonElement | null;
			if (element && !element.disabled) {
				element.focus();
				return;
			}
		}
	}

	function changed() {
		message = null;
	}

	// ----- Moving, removing ------------------------------------------------
	function move(from: number, to: number) {
		if (to < 0 || to >= draft.length || from === to) return;
		const next = [...draft];
		const [pick] = next.splice(from, 1);
		next.splice(to, 0, pick);
		draft = next;
		changed();
	}
	function moveBy(index: number, step: -1 | 1) {
		move(index, index + step);
		// Keep focus on the same set, now in its new slot: on the same arrow,
		// or on the other one if it reached the end of the row.
		const at = index + step;
		focusId(`pick-${at}-${step < 0 ? 'left' : 'right'}`, `pick-${at}-${step < 0 ? 'right' : 'left'}`);
	}
	function remove(index: number) {
		draft = draft.filter((_, i) => i !== index);
		changed();
		// The sets after it move up one place; focus the set now in this slot,
		// or the "Add a set" button if there's none.
		focusId(`pick-${index}-remove`, `pick-${index - 1}-remove`, 'add-set');
	}
	function undo() {
		draft = [...saved];
		message = null;
		closeChooser(false);
	}

	// ----- Choosing a set (add or replace) -----------------------------------
	async function openChooser(index: number) {
		choosingFor = index;
		message = null;
		await tick();
		const input = document.getElementById('picker-q') as HTMLInputElement | null;
		input?.focus();
		input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
	}
	function closeChooser(returnFocus = true) {
		const index = choosingFor;
		choosingFor = null;
		if (returnFocus && index !== null) focusId(`pick-${index}-replace`, 'add-set');
	}
	function choose(set: Result) {
		if (choosingFor === null) return;
		const index = choosingFor;
		const pick: Pick = { ...set, removed: false };
		draft = index < draft.length ? draft.map((p, i) => (i === index ? pick : p)) : [...draft, pick];
		changed();
		choosingFor = null;
		focusId(`pick-${Math.min(index, draft.length - 1)}-replace`);
	}
	/** Already in the draft (except the set being replaced, which may be chosen again). */
	function alreadyPicked(setNum: string): boolean {
		return draft.some((pick, i) => pick.setNum === setNum && i !== choosingFor);
	}

	async function search(toPage = 1) {
		const q = query.trim();
		if (!q) return;
		searching = true;
		searchError = null;
		try {
			const response = await fetch(`/api/search?${new URLSearchParams({ q, page: String(toPage) })}`);
			if (!response.ok) throw new Error(String(response.status));
			const data = (await response.json()) as SearchAnswer;
			results = data.results;
			total = data.total;
			page = data.page;
			pageCount = data.pageCount;
			searched = true;
		} catch {
			searchError = 'The search didn’t work. Check your connection and try again.';
		} finally {
			searching = false;
		}
	}

	// ----- Saving --------------------------------------------------------------
	async function save() {
		saving = true;
		message = null;
		try {
			const response = await fetch('/api/top4', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ sets: draft.map((pick) => pick.setNum) }),
			});
			const data = (await response.json().catch(() => ({}))) as SaveAnswer;
			if (response.ok && data.picks) {
				saved = data.picks;
				draft = [...data.picks];
				message = { kind: 'success', text: 'Saved! Your Top 4 is up to date.' };
			} else if (response.status === 401) {
				message = {
					kind: 'error',
					text: 'You’re logged out, so your changes weren’t saved. They’re still here: log in again in a new tab, then press Save.',
					logIn: true,
				};
			} else {
				message = { kind: 'error', text: data.error ?? 'Your Top 4 couldn’t be saved. Please try again.' };
			}
		} catch {
			message = {
				kind: 'error',
				text: 'Couldn’t reach the server, so your changes weren’t saved. Check your connection and press Save again.',
			};
		} finally {
			saving = false;
		}
	}

	// Ask before leaving the page (closing the tab, following a link) with unsaved changes.
	$effect(() => {
		if (!dirty) return;
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = ''; // older browsers need this to show the question
		};
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	});

	// ----- Drag and drop (mouse only; the buttons do the same) -----------------
	let dragFrom = $state<number | null>(null);
	function dropOn(index: number) {
		if (dragFrom === null) return;
		move(dragFrom, Math.min(index, draft.length - 1));
		dragFrom = null;
	}

	// Escape closes the search panel while focus is inside it.
	let chooserElement = $state<HTMLElement | null>(null);
	function onWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && chooserElement?.contains(document.activeElement)) closeChooser();
	}

	const slots = $derived(Array.from({ length: SIZE }, (_, i) => draft[i] ?? null));
</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="picker">
	<div class="top4">
		<ol class="top4-row brick-cycle" aria-label="Your Top 4">
			{#each slots as pick, i (pick ? pick.setNum : `empty-${i}`)}
				{#if pick}
					<li
						class="set-card studs slot"
						class:dragging={dragFrom === i}
						draggable="true"
						ondragstart={(event) => {
							dragFrom = i;
							event.dataTransfer?.setData('text/plain', String(i));
						}}
						ondragend={() => (dragFrom = null)}
						ondragover={(event) => dragFrom !== null && event.preventDefault()}
						ondrop={(event) => {
							event.preventDefault();
							dropOn(i);
						}}
					>
						<span class="set-card-rank" aria-hidden="true">{i + 1}</span>
						{#if pick.imgUrl}
							<div class="set-card-image">
								<img src={pick.imgUrl} width="400" height="300" alt="" loading="lazy" decoding="async" draggable="false" />
							</div>
						{:else}
							<div class="set-card-image set-card-image-empty" aria-hidden="true">
								<span>{formatSetNumber(pick.setNum)}</span>
							</div>
						{/if}
						<div class="set-card-body">
							<h3 class="set-card-title">
								<span class="visually-hidden">Number {i + 1}: </span>
								<a href={setPath(pick.setNum)}>{pick.name}</a>
							</h3>
							<p class="set-card-meta">{formatSetNumber(pick.setNum)} · {pick.year}</p>
							{#if pick.removed}
								<p class="set-card-meta">No longer in the catalogue</p>
							{/if}
						</div>
						<div class="tools" role="group" aria-label={`Number ${i + 1}: ${pick.name}`}>
							<button
								type="button"
								class="tool"
								id={`pick-${i}-left`}
								disabled={i === 0}
								onclick={() => moveBy(i, -1)}
								aria-label={`Move ${pick.name} left${i > 0 ? `, to number ${i}` : ''}`}
								title="Move left"><span aria-hidden="true">←</span></button
							>
							<button
								type="button"
								class="tool"
								id={`pick-${i}-right`}
								disabled={i === draft.length - 1}
								onclick={() => moveBy(i, 1)}
								aria-label={`Move ${pick.name} right${i < draft.length - 1 ? `, to number ${i + 2}` : ''}`}
								title="Move right"><span aria-hidden="true">→</span></button
							>
							<button
								type="button"
								class="tool tool-text"
								id={`pick-${i}-replace`}
								onclick={() => openChooser(i)}
								aria-label={`Replace ${pick.name}`}
								aria-expanded={choosingFor === i}>Replace</button
							>
							<button
								type="button"
								class="tool tool-text"
								id={`pick-${i}-remove`}
								onclick={() => remove(i)}
								aria-label={`Remove ${pick.name}`}>Remove</button
							>
						</div>
					</li>
				{:else}
					<li
						class="set-card set-card-empty slot-empty"
						ondragover={(event) => dragFrom !== null && event.preventDefault()}
						ondrop={(event) => {
							event.preventDefault();
							dropOn(i);
						}}
					>
						{#if i === draft.length}
							<button
								type="button"
								class="btn btn-secondary"
								id="add-set"
								onclick={() => openChooser(i)}
								aria-expanded={choosingFor === i}
							>
								Add a set <span class="visually-hidden">as number {i + 1}</span>
							</button>
						{:else}
							<span><span class="visually-hidden">Number {i + 1}: </span>Empty slot</span>
						{/if}
					</li>
				{/if}
			{/each}
		</ol>
	</div>

	{#if choosingFor !== null}
		<section class="chooser" aria-labelledby="chooser-heading" bind:this={chooserElement}>
			<h3 id="chooser-heading">
				{#if choosingFor < draft.length}
					Replace number {choosingFor + 1}: {draft[choosingFor].name}
				{:else}
					Add a set as number {choosingFor + 1}
				{/if}
			</h3>
			<form
				class="chooser-search"
				role="search"
				onsubmit={(event) => {
					event.preventDefault();
					search(1);
				}}
			>
				<label class="field-label" for="picker-q">Set name or number</label>
				<div class="search-row">
					<input
						class="input"
						id="picker-q"
						type="search"
						bind:value={query}
						maxlength="100"
						placeholder="For example: Millennium Falcon, or 75192"
						autocomplete="off"
						enterkeyhint="search"
					/>
					<button type="submit" class="btn btn-primary" disabled={searching}>Search</button>
				</div>
			</form>

			<p class="muted chooser-status" role="status">
				{#if searching}
					Searching…
				{:else if searchError}
					{searchError}
				{:else if searched}
					{total === 0 ? 'No sets found. Try other words or the set number.' : `${total.toLocaleString('en-GB')} ${total === 1 ? 'set' : 'sets'} found${pageCount > 1 ? `, page ${page} of ${pageCount}` : ''}.`}
				{/if}
			</p>

			{#if results.length > 0}
				<ul class="results">
					{#each results as set (set.setNum)}
						<li class="result">
							{#if set.imgUrl}
								<img src={set.imgUrl} width="80" height="60" alt="" loading="lazy" decoding="async" />
							{:else}
								<span class="result-noimg" aria-hidden="true"></span>
							{/if}
							<span class="result-text">
								<span class="result-name">{set.name}</span>
								<span class="muted result-meta">{formatSetNumber(set.setNum)} · {set.year}</span>
							</span>
							{#if alreadyPicked(set.setNum)}
								<span class="muted result-picked">In your Top 4</span>
							{:else}
								<button type="button" class="btn btn-secondary" onclick={() => choose(set)}>
									Choose <span class="visually-hidden">{set.name}</span>
								</button>
							{/if}
						</li>
					{/each}
				</ul>
				{#if pageCount > 1}
					<div class="chooser-pager">
						<button type="button" class="btn btn-ghost" disabled={page <= 1 || searching} onclick={() => search(page - 1)}
							>← Previous <span class="visually-hidden">results</span></button
						>
						<button
							type="button"
							class="btn btn-ghost"
							disabled={page >= pageCount || searching}
							onclick={() => search(page + 1)}>Next <span class="visually-hidden">results</span> →</button
						>
					</div>
				{/if}
			{/if}

			<button type="button" class="btn btn-ghost" onclick={() => closeChooser()}>Cancel</button>
		</section>
	{/if}

	<div class="savebar" class:dirty>
		<div class="savebar-text">
			{#if message}
				<p class={`alert alert-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
					{message.text}
					{#if message.logIn}
						<a href="/login" target="_blank" rel="noopener">Log in (opens a new tab)</a>
					{/if}
				</p>
			{:else if dirty}
				<p class="unsaved" role="status">You have unsaved changes.</p>
			{:else}
				<p class="muted" role="status">
					{draft.length === 0 ? 'Your Top 4 is empty. Add a set to start.' : 'Everything is saved.'}
				</p>
			{/if}
		</div>
		<div class="savebar-actions">
			<button type="button" class="btn btn-primary" disabled={!dirty || saving} aria-busy={saving} onclick={save}>
				{saving ? 'Saving…' : 'Save Top 4'}
			</button>
			{#if dirty}
				<button type="button" class="btn btn-ghost" disabled={saving} onclick={undo}>Undo changes</button>
			{/if}
		</div>
	</div>
</div>

<style>
	.picker {
		display: grid;
		gap: var(--space-5);
	}

	/* ---------- Slots ---------- */
	.slot {
		/* Leave room at the bottom of each card for the buttons. */
		padding-bottom: var(--space-1);
	}
	.slot.dragging {
		opacity: 0.5;
	}
	.slot :global(.set-card-title a) {
		color: inherit;
	}
	.tools {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-1);
		padding: 0 var(--space-2) var(--space-2);
		margin-top: auto;
	}
	.tool {
		min-height: var(--tap-target);
		padding: 0 var(--space-2);
		border: 2px solid var(--color-line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-text);
		font: inherit;
		font-weight: var(--weight-semibold);
		cursor: pointer;
	}
	.tool-text {
		font-size: var(--text-sm);
	}
	.tool:hover:not(:disabled) {
		border-color: var(--brick-amber);
	}
	.tool:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}
	.slot-empty {
		gap: var(--space-2);
	}

	/* ---------- Search panel ---------- */
	.chooser {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-4);
		border: 2px solid var(--color-line-strong);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		scroll-margin-top: var(--space-5);
	}
	.chooser h3 {
		margin: 0;
		font-size: var(--text-lg);
		overflow-wrap: anywhere;
	}
	.chooser-search {
		display: grid;
		gap: var(--space-1);
	}
	.search-row {
		display: flex;
		gap: var(--space-2);
	}
	.search-row .input {
		flex: 1;
		min-width: 0;
	}
	.chooser-status {
		margin: 0;
		font-size: var(--text-sm);
	}
	.results {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.result {
		display: grid;
		grid-template-columns: 4rem 1fr auto;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2);
		border-radius: var(--radius-md);
		background: var(--color-surface-raised);
	}
	.result img,
	.result-noimg {
		width: 4rem;
		height: 3rem;
		border-radius: var(--radius-sm);
		background: var(--color-paper);
		object-fit: contain;
	}
	.result-text {
		display: grid;
		min-width: 0;
	}
	.result-name {
		font-weight: var(--weight-semibold);
		overflow-wrap: anywhere;
	}
	.result-meta,
	.result-picked {
		font-size: var(--text-sm);
	}
	.chooser-pager {
		display: flex;
		justify-content: space-between;
		gap: var(--space-2);
	}

	/* ---------- Save bar ---------- */
	.savebar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3) var(--space-4);
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	/* Unsaved changes: an amber edge, and the bar stays in view at the bottom
	   of the screen while you scroll, so Save is always one tap away. */
	.savebar.dirty {
		position: sticky;
		bottom: var(--space-3);
		z-index: 2;
		border-left: 4px solid var(--brick-amber);
		box-shadow: var(--shadow-card);
	}
	.savebar-text {
		flex: 1 1 16rem;
	}
	.savebar-text p {
		margin: 0;
	}
	.unsaved {
		font-weight: var(--weight-semibold);
	}
	.savebar-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>

#!/usr/bin/env node
// Zero-dependency ESM renderer for Blunt Rotation john-book.json -> john-book.html.
// Usage: node render-john-book.mjs <john-book.json> [out.html]

import fs from 'node:fs';
import path from 'node:path';

const VALID_BAR_STATUSES = new Set(['shame', 'grinding', 'proud']);
const VALID_ENTRY_KINDS = new Set([
	'john',
	'john-of-all-johns',
	'idea',
	'note',
	'dispatch',
]);

function escapeHtml(value) {
	if (value === null || value === undefined) return '';
	return String(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function normalizeBarStatus(status) {
	const s = String(status || 'grinding').toLowerCase().trim();
	return VALID_BAR_STATUSES.has(s) ? s : 'grinding';
}

function normalizeEntryKind(kind) {
	const k = String(kind || 'note').toLowerCase().trim();
	return VALID_ENTRY_KINDS.has(k) ? k : 'note';
}

function normalizeBuilderStatus(status) {
	const s = String(status || 'working').toLowerCase().trim();
	if (s === 'done' || s === 'complete' || s === 'completed' || s === 'landed') {
		return 'done';
	}
	if (s === 'failed' || s === 'error' || s === 'killed' || s === 'blocked') {
		return 'failed';
	}
	if (s === 'waiting' || s === 'queued' || s === 'idle') {
		return 'waiting';
	}
	return 'working';
}

function kindLabel(kind) {
	switch (kind) {
		case 'john-of-all-johns':
			return 'JOHN OF ALL JOHNS';
		case 'john':
			return 'JOHN';
		case 'idea':
			return 'IDEA';
		case 'dispatch':
			return 'DISPATCH';
		default:
			return 'NOTE';
	}
}

function barStatusCopy(status) {
	switch (status) {
		case 'proud':
			return {
				badge: 'PROUD // BAR CLEARED',
				note: 'Target bar cleared with receipts. Keep pushing the ceiling.',
			};
		case 'shame':
			return {
				badge: 'SHAME // BELOW BAR',
				note: 'Below target bar. Reject sluggish workarounds and fake myths.',
			};
		default:
			return {
				badge: 'GRINDING // CLOSING GAP',
				note: 'Active chase toward the target bar. Demand real telemetry and exact symbols.',
			};
	}
}

function renderTargetBar(targetBar) {
	const bar = targetBar && typeof targetBar === 'object' ? targetBar : {};
	const label = escapeHtml(bar.label || 'Target Metric');
	const current = escapeHtml(bar.current || 'Unmeasured');
	const target = escapeHtml(bar.target || 'Not set');
	const status = normalizeBarStatus(bar.status);
	const copy = barStatusCopy(status);

	const shameActive = status === 'shame' ? ' is-active' : '';
	const grindingActive = status === 'grinding' ? ' is-active' : '';
	const proudActive = status === 'proud' ? ' is-active' : '';

	return `
		<section class="panel target-bar status-${status}" aria-label="Target Bar">
			<div class="panel-head">
				<div>
					<div class="eyebrow">HYPERFOCUS TARGET BAR</div>
					<h2>${label}</h2>
				</div>
				<span class="status-pill status-${status}">${escapeHtml(copy.badge)}</span>
			</div>
			<div class="bar-metrics">
				<div class="metric-box">
					<span class="metric-label">CURRENT BASELINE</span>
					<span class="metric-value">${current}</span>
				</div>
				<div class="metric-arrow" aria-hidden="true">-&gt;</div>
				<div class="metric-box metric-target">
					<span class="metric-label">HARD TARGET BAR</span>
					<span class="metric-value">${target}</span>
				</div>
			</div>
			<div class="meter-track" role="img" aria-label="Status meter: ${status}">
				<div class="meter-seg seg-shame${shameActive}">SHAME</div>
				<div class="meter-seg seg-grinding${grindingActive}">GRINDING</div>
				<div class="meter-seg seg-proud${proudActive}">PROUD</div>
			</div>
			<p class="bar-note">${escapeHtml(copy.note)}</p>
		</section>`;
}

function renderRotationRing(seats, activeHolder, round) {
	const safeSeats = Array.isArray(seats) ? seats : [];
	const activeLower = String(activeHolder || '').toLowerCase();
	const roundNum = Number.isFinite(Number(round)) ? Number(round) : 1;

	const seatCards = safeSeats.length
		? safeSeats
				.map((seat, idx) => {
					const name = String(seat?.name || `seat-${idx + 1}`);
					const role = String(seat?.role || 'Circle Seat');
					const iconRaw = String(seat?.icon || name.slice(0, 1).toUpperCase());
					const isActive = name.toLowerCase() === activeLower;
					const activeClass = isActive ? ' is-holder' : '';
					const activeTag = isActive
						? '<span class="holder-tag">HOLDING BLUNT</span>'
						: `<span class="seat-order">#${idx + 1}</span>`;
					const arrow =
						idx < safeSeats.length - 1
							? '<div class="ring-arrow" aria-hidden="true">-&gt;</div>'
							: '<div class="ring-arrow ring-wrap" aria-hidden="true">-&gt; loop</div>';
					return `
						<div class="seat-node${activeClass}">
							<div class="seat-top">
								<span class="seat-icon">${escapeHtml(iconRaw)}</span>
								${activeTag}
							</div>
							<div class="seat-name">@${escapeHtml(name)}</div>
							<div class="seat-role">${escapeHtml(role)}</div>
						</div>${arrow}`;
				})
				.join('')
		: '<div class="empty-state">No seats recorded in john-book.json yet.</div>';

	return `
		<section class="panel rotation-panel" aria-label="Rotation Ring">
			<div class="panel-head">
				<div>
					<div class="eyebrow">ROTATION RING</div>
					<h2>Round ${escapeHtml(roundNum)}</h2>
				</div>
				<div class="holder-summary">
					Active holder: <strong>@${escapeHtml(activeHolder || 'none')}</strong>
				</div>
			</div>
			<div class="ring-track">${seatCards}</div>
		</section>`;
}

function renderSpotlight(entries) {
	const crowned = entries.filter(
		(e) => normalizeEntryKind(e?.kind) === 'john-of-all-johns'
	);

	const cards = crowned.length
		? crowned
				.map((entry) => {
					const title = entry.title || 'Crowned Breakthrough';
					const seat = entry.seat || 'unknown';
					const round = entry.round ?? '?';
					const ts = entry.timestamp || '';
					const text = entry.text || '';
					return `
						<article class="crown-card">
							<div class="crown-head">
								<span class="crown-badge">[JOHN OF ALL JOHNS]</span>
								<span class="meta-text">@${escapeHtml(seat)} | Round ${escapeHtml(round)}${ts ? ` | ${escapeHtml(ts)}` : ''}</span>
							</div>
							<h3>${escapeHtml(title)}</h3>
							<p class="entry-text">${escapeHtml(text)}</p>
						</article>`;
				})
				.join('')
		: '<div class="empty-state">No John of all Johns crowned yet. Push past safe takes until a real breakthrough lands.</div>';

	return `
		<section class="panel spotlight-panel" aria-label="John of all Johns Spotlight">
			<div class="panel-head">
				<div>
					<div class="eyebrow">CROWNED BREAKTHROUGHS</div>
					<h2>John of all Johns Spotlight</h2>
				</div>
				<span class="count-pill gold">${crowned.length} crowned</span>
			</div>
			<div class="spotlight-grid">${cards}</div>
		</section>`;
}

function renderFeed(entries) {
	const counts = {
		all: entries.length,
		'john-of-all-johns': 0,
		john: 0,
		idea: 0,
		dispatch: 0,
		note: 0,
	};

	for (const entry of entries) {
		const k = normalizeEntryKind(entry?.kind);
		counts[k] = (counts[k] || 0) + 1;
	}

	const filters = [
		{ id: 'all', label: 'All', count: counts.all },
		{
			id: 'john-of-all-johns',
			label: 'John of all Johns',
			count: counts['john-of-all-johns'],
		},
		{ id: 'john', label: 'Johns', count: counts.john },
		{ id: 'idea', label: 'Ideas', count: counts.idea },
		{ id: 'dispatch', label: 'Dispatches', count: counts.dispatch },
		{ id: 'note', label: 'Notes', count: counts.note },
	];

	const filterButtons = filters
		.map(
			(f, idx) =>
				`<button type="button" class="filter-btn${idx === 0 ? ' is-active' : ''}" data-filter="${escapeHtml(f.id)}">${escapeHtml(f.label)} <span class="btn-count">${f.count}</span></button>`
		)
		.join('');

	const entryCards = entries.length
		? entries
				.map((entry, idx) => {
					const kind = normalizeEntryKind(entry?.kind);
					const id = entry?.id || `e-${idx + 1}`;
					const seat = entry?.seat || 'unknown';
					const round = entry?.round ?? '?';
					const title = entry?.title || '';
					const ts = entry?.timestamp || '';
					const text = entry?.text || '';

					return `
						<article class="entry-card kind-${kind}" data-kind="${escapeHtml(kind)}">
							<div class="entry-head">
								<div class="entry-badges">
									<span class="kind-pill kind-${kind}">${escapeHtml(kindLabel(kind))}</span>
									<span class="seat-tag">@${escapeHtml(seat)}</span>
									<span class="round-tag">R${escapeHtml(round)}</span>
								</div>
								<span class="meta-text">${escapeHtml(id)}${ts ? ` | ${escapeHtml(ts)}` : ''}</span>
							</div>
							${title ? `<h3 class="entry-title">${escapeHtml(title)}</h3>` : ''}
							<p class="entry-text">${escapeHtml(text)}</p>
						</article>`;
				})
				.join('')
		: '<div class="empty-state">No entries logged yet. Waiting on dre to capture the first hit.</div>';

	return `
		<section class="panel feed-panel" aria-label="Johns and Notes Feed">
			<div class="panel-head">
				<div>
					<div class="eyebrow">LIVE SESSION LEDGER</div>
					<h2>Johns &amp; Notes</h2>
				</div>
				<div class="search-wrap">
					<input type="search" id="feed-search" class="search-input" placeholder="Filter by seat, title, or keyword..." aria-label="Filter entries">
				</div>
			</div>
			<div class="filter-bar" role="tablist" aria-label="Filter entries by kind">
				${filterButtons}
			</div>
			<div class="feed-list" id="feed-list">
				${entryCards}
			</div>
			<div class="empty-state is-hidden" id="feed-empty-filter">No entries match the current filter.</div>
		</section>`;
}

function renderSpurts(builders) {
	const safeBuilders = Array.isArray(builders) ? builders : [];

	const rows = safeBuilders.length
		? safeBuilders
				.map((b) => {
					const name = b?.name || 'unnamed-builder';
					const johnTitle = b?.johnTitle || 'Untitled john';
					const rawStatus = b?.status || 'working';
					const normStatus = normalizeBuilderStatus(rawStatus);
					const model = b?.model || 'default';
					const ts = b?.timestamp || '';
					return `
						<div class="spurt-card">
							<div class="spurt-top">
								<span class="spurt-name">@${escapeHtml(name)}</span>
								<span class="builder-pill bstatus-${normStatus}">${escapeHtml(String(rawStatus).toUpperCase())}</span>
							</div>
							<div class="spurt-title">${escapeHtml(johnTitle)}</div>
							<div class="spurt-meta">
								<span>Model: <strong>${escapeHtml(model)}</strong></span>
								${ts ? `<span>${escapeHtml(ts)}</span>` : ''}
							</div>
						</div>`;
				})
				.join('')
		: '<div class="empty-state">No Swarm Spurts dispatched yet. When a john is ready to build, dre shoots out builder agents here.</div>';

	return `
		<section class="panel spurts-panel" aria-label="Swarm Spurts Tracker">
			<div class="panel-head">
				<div>
					<div class="eyebrow">DRE SWARM DISPATCHER</div>
					<h2>Swarm Spurts</h2>
				</div>
				<span class="count-pill">${safeBuilders.length} dispatched</span>
			</div>
			<div class="spurts-grid">${rows}</div>
		</section>`;
}

function renderHtml(data) {
	const title = data?.title || 'Blunt Rotation: John Book';
	const topic = data?.topic || 'No topic set';
	const round = Number.isFinite(Number(data?.round)) ? Number(data.round) : 1;
	const activeHolder = data?.activeHolder || 'none';
	const updatedAt = data?.updatedAt || new Date().toISOString();
	const seats = Array.isArray(data?.seats) ? data.seats : [];
	const entries = Array.isArray(data?.entries) ? data.entries : [];
	const builders = Array.isArray(data?.dispatchedBuilders)
		? data.dispatchedBuilders
		: [];

	const johnCount = entries.filter((e) => {
		const k = normalizeEntryKind(e?.kind);
		return k === 'john' || k === 'john-of-all-johns';
	}).length;
	const crownCount = entries.filter(
		(e) => normalizeEntryKind(e?.kind) === 'john-of-all-johns'
	).length;

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
	:root {
		--bg: #0b0d12;
		--surface: #131722;
		--surface-2: #1a2030;
		--border: #273046;
		--text: #e8ecf5;
		--muted: #93a0ba;
		--gold: #f5b942;
		--gold-bg: rgba(245, 185, 66, 0.12);
		--shame: #ef4444;
		--shame-bg: rgba(239, 68, 68, 0.14);
		--grind: #f59e0b;
		--grind-bg: rgba(245, 158, 11, 0.14);
		--proud: #10b981;
		--proud-bg: rgba(16, 185, 129, 0.14);
		--cyan: #38bdf8;
		--cyan-bg: rgba(56, 189, 248, 0.12);
		--purple: #a78bfa;
		--purple-bg: rgba(167, 139, 250, 0.12);
		--mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		--sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
	}
	* { box-sizing: border-box; }
	body {
		margin: 0;
		font-family: var(--sans);
		background: radial-gradient(circle at top right, #182034 0%, var(--bg) 48%);
		color: var(--text);
		line-height: 1.5;
		min-height: 100vh;
	}
	.shell {
		max-width: 1180px;
		margin: 0 auto;
		padding: 28px 20px 60px;
		display: grid;
		gap: 20px;
	}
	.hero {
		background: linear-gradient(135deg, #151b2b 0%, #10141f 100%);
		border: 1px solid var(--border);
		border-radius: 16px;
		padding: 24px 26px;
		display: grid;
		gap: 14px;
	}
	.hero-top {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: flex-start;
		gap: 12px;
	}
	.eyebrow {
		font-family: var(--mono);
		font-size: 11px;
		letter-spacing: 0.12em;
		color: var(--muted);
		text-transform: uppercase;
		margin-bottom: 4px;
	}
	h1 {
		margin: 0;
		font-size: clamp(22px, 3vw, 30px);
		letter-spacing: -0.02em;
	}
	h2 {
		margin: 0;
		font-size: 18px;
		letter-spacing: -0.01em;
	}
	h3 {
		margin: 0;
		font-size: 16px;
	}
	.topic {
		margin: 0;
		color: #c5cde0;
		font-size: 15px;
		max-width: 82ch;
	}
	.hero-stats {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.stat-chip {
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 999px;
		padding: 6px 12px;
		font-family: var(--mono);
		font-size: 12px;
		color: #d6deef;
	}
	.stat-chip strong { color: #ffffff; }
	.stat-chip.gold {
		border-color: rgba(245, 185, 66, 0.5);
		background: var(--gold-bg);
		color: var(--gold);
	}
	.panel {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 16px;
		padding: 20px 22px;
		display: grid;
		gap: 16px;
	}
	.panel-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
	}
	.target-bar.status-shame { border-color: rgba(239, 68, 68, 0.55); }
	.target-bar.status-grinding { border-color: rgba(245, 158, 11, 0.55); }
	.target-bar.status-proud { border-color: rgba(16, 185, 129, 0.55); }
	.status-pill {
		font-family: var(--mono);
		font-size: 12px;
		font-weight: 700;
		padding: 6px 12px;
		border-radius: 999px;
		letter-spacing: 0.06em;
	}
	.status-pill.status-shame { background: var(--shame-bg); color: #fca5a5; border: 1px solid var(--shame); }
	.status-pill.status-grinding { background: var(--grind-bg); color: #fcd34d; border: 1px solid var(--grind); }
	.status-pill.status-proud { background: var(--proud-bg); color: #6ee7b7; border: 1px solid var(--proud); }
	.bar-metrics {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		gap: 14px;
		align-items: center;
	}
	.metric-box {
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 12px;
		padding: 12px 14px;
		display: grid;
		gap: 4px;
	}
	.metric-target {
		border-color: rgba(56, 189, 248, 0.45);
	}
	.metric-label {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
		letter-spacing: 0.08em;
	}
	.metric-value {
		font-family: var(--mono);
		font-size: 16px;
		font-weight: 700;
		color: #ffffff;
	}
	.metric-arrow {
		font-family: var(--mono);
		color: var(--muted);
		font-weight: 700;
	}
	.meter-track {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}
	.meter-seg {
		text-align: center;
		font-family: var(--mono);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.08em;
		padding: 9px 10px;
		border-radius: 10px;
		background: var(--surface-2);
		border: 1px solid var(--border);
		color: var(--muted);
		opacity: 0.55;
	}
	.meter-seg.is-active { opacity: 1; }
	.meter-seg.seg-shame.is-active {
		background: var(--shame-bg);
		border-color: var(--shame);
		color: #fecaca;
		box-shadow: 0 0 18px rgba(239, 68, 68, 0.25);
	}
	.meter-seg.seg-grinding.is-active {
		background: var(--grind-bg);
		border-color: var(--grind);
		color: #fde68a;
		box-shadow: 0 0 18px rgba(245, 158, 11, 0.25);
	}
	.meter-seg.seg-proud.is-active {
		background: var(--proud-bg);
		border-color: var(--proud);
		color: #a7f3d0;
		box-shadow: 0 0 18px rgba(16, 185, 129, 0.25);
	}
	.bar-note {
		margin: 0;
		font-size: 13px;
		color: var(--muted);
	}
	.holder-summary {
		font-family: var(--mono);
		font-size: 13px;
		color: var(--muted);
	}
	.holder-summary strong { color: var(--gold); }
	.ring-track {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	.seat-node {
		flex: 1 1 150px;
		min-width: 150px;
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 12px;
		padding: 12px;
		display: grid;
		gap: 4px;
	}
	.seat-node.is-holder {
		border-color: var(--gold);
		background: linear-gradient(180deg, rgba(245, 185, 66, 0.16) 0%, var(--surface-2) 100%);
		box-shadow: 0 0 20px rgba(245, 185, 66, 0.18);
	}
	.seat-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}
	.seat-icon {
		width: 28px;
		height: 28px;
		border-radius: 8px;
		background: #0f131d;
		border: 1px solid var(--border);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-family: var(--mono);
		font-weight: 700;
		font-size: 13px;
		color: #ffffff;
	}
	.seat-node.is-holder .seat-icon {
		border-color: var(--gold);
		color: var(--gold);
	}
	.holder-tag {
		font-family: var(--mono);
		font-size: 10px;
		font-weight: 700;
		padding: 3px 7px;
		border-radius: 999px;
		background: var(--gold);
		color: #111319;
	}
	.seat-order {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}
	.seat-name {
		font-family: var(--mono);
		font-size: 14px;
		font-weight: 700;
		color: #ffffff;
	}
	.seat-role {
		font-size: 12px;
		color: var(--muted);
	}
	.ring-arrow {
		font-family: var(--mono);
		font-size: 12px;
		color: var(--muted);
	}
	.ring-wrap {
		opacity: 0.7;
	}
	.spotlight-panel {
		border-color: rgba(245, 185, 66, 0.45);
		background: linear-gradient(180deg, rgba(245, 185, 66, 0.06) 0%, var(--surface) 45%);
	}
	.count-pill {
		font-family: var(--mono);
		font-size: 12px;
		padding: 4px 10px;
		border-radius: 999px;
		background: var(--surface-2);
		border: 1px solid var(--border);
		color: var(--muted);
	}
	.count-pill.gold {
		background: var(--gold-bg);
		border-color: rgba(245, 185, 66, 0.5);
		color: var(--gold);
	}
	.spotlight-grid {
		display: grid;
		gap: 12px;
	}
	.crown-card {
		background: #171821;
		border: 1px solid rgba(245, 185, 66, 0.6);
		border-radius: 12px;
		padding: 16px;
		display: grid;
		gap: 8px;
	}
	.crown-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}
	.crown-badge {
		font-family: var(--mono);
		font-size: 11px;
		font-weight: 700;
		color: #111319;
		background: var(--gold);
		padding: 3px 8px;
		border-radius: 6px;
		letter-spacing: 0.05em;
	}
	.two-col {
		display: grid;
		grid-template-columns: 1.65fr 1fr;
		gap: 20px;
		align-items: start;
	}
	.filter-bar {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.filter-btn {
		appearance: none;
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: #cdd5e7;
		border-radius: 999px;
		padding: 6px 12px;
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.filter-btn:hover { border-color: #4d5c82; }
	.filter-btn.is-active {
		background: #e8ecf5;
		color: #0b0d12;
		border-color: #e8ecf5;
	}
	.btn-count {
		font-family: var(--mono);
		font-size: 11px;
		opacity: 0.78;
	}
	.search-input {
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 10px;
		color: var(--text);
		padding: 8px 12px;
		font-size: 13px;
		min-width: 240px;
	}
	.search-input:focus {
		outline: none;
		border-color: var(--cyan);
	}
	.feed-list {
		display: grid;
		gap: 12px;
	}
	.entry-card {
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-left: 4px solid var(--border);
		border-radius: 12px;
		padding: 14px 16px;
		display: grid;
		gap: 8px;
	}
	.entry-card.kind-john-of-all-johns { border-left-color: var(--gold); }
	.entry-card.kind-john { border-left-color: var(--proud); }
	.entry-card.kind-idea { border-left-color: var(--cyan); }
	.entry-card.kind-dispatch { border-left-color: var(--purple); }
	.entry-card.kind-note { border-left-color: var(--muted); }
	.entry-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}
	.entry-badges {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.kind-pill {
		font-family: var(--mono);
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.06em;
		padding: 3px 8px;
		border-radius: 6px;
	}
	.kind-pill.kind-john-of-all-johns { background: var(--gold-bg); color: var(--gold); border: 1px solid rgba(245, 185, 66, 0.5); }
	.kind-pill.kind-john { background: var(--proud-bg); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.45); }
	.kind-pill.kind-idea { background: var(--cyan-bg); color: #7dd3fc; border: 1px solid rgba(56, 189, 248, 0.45); }
	.kind-pill.kind-dispatch { background: var(--purple-bg); color: #ddd6fe; border: 1px solid rgba(167, 139, 250, 0.45); }
	.kind-pill.kind-note { background: rgba(147, 160, 186, 0.14); color: #cbd5e1; border: 1px solid rgba(147, 160, 186, 0.35); }
	.seat-tag, .round-tag {
		font-family: var(--mono);
		font-size: 12px;
		color: #d6deef;
	}
	.round-tag { color: var(--muted); }
	.meta-text {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}
	.entry-title {
		color: #ffffff;
	}
	.entry-text {
		margin: 0;
		color: #d2dae9;
		font-size: 14px;
		white-space: pre-wrap;
		word-break: break-word;
	}
	.spurts-grid {
		display: grid;
		gap: 10px;
	}
	.spurt-card {
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 12px;
		padding: 12px 14px;
		display: grid;
		gap: 6px;
	}
	.spurt-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}
	.spurt-name {
		font-family: var(--mono);
		font-size: 13px;
		font-weight: 700;
		color: var(--purple);
	}
	.builder-pill {
		font-family: var(--mono);
		font-size: 10px;
		font-weight: 700;
		padding: 3px 7px;
		border-radius: 6px;
	}
	.builder-pill.bstatus-working { background: var(--cyan-bg); color: #7dd3fc; }
	.builder-pill.bstatus-done { background: var(--proud-bg); color: #6ee7b7; }
	.builder-pill.bstatus-waiting { background: var(--grind-bg); color: #fcd34d; }
	.builder-pill.bstatus-failed { background: var(--shame-bg); color: #fca5a5; }
	.spurt-title {
		font-size: 14px;
		font-weight: 600;
		color: #ffffff;
	}
	.spurt-meta {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 6px;
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
	}
	.empty-state {
		border: 1px dashed var(--border);
		border-radius: 12px;
		padding: 18px;
		text-align: center;
		font-size: 13px;
		color: var(--muted);
	}
	.is-hidden { display: none !important; }
	.footer {
		text-align: center;
		font-family: var(--mono);
		font-size: 11px;
		color: var(--muted);
		padding-top: 8px;
	}
	@media (max-width: 900px) {
		.two-col { grid-template-columns: 1fr; }
		.bar-metrics { grid-template-columns: 1fr; }
		.metric-arrow { display: none; }
		.search-input { min-width: 100%; }
	}
</style>
</head>
<body>
	<main class="shell">
		<header class="hero">
			<div class="hero-top">
				<div>
					<div class="eyebrow">BLUNT ROTATION // JOHN BOOK</div>
					<h1>${escapeHtml(title)}</h1>
				</div>
				<div class="meta-text">Updated: ${escapeHtml(updatedAt)}</div>
			</div>
			<p class="topic">${escapeHtml(topic)}</p>
			<div class="hero-stats">
				<span class="stat-chip">Round <strong>${escapeHtml(round)}</strong></span>
				<span class="stat-chip">Holder <strong>@${escapeHtml(activeHolder)}</strong></span>
				<span class="stat-chip">Johns <strong>${johnCount}</strong></span>
				<span class="stat-chip gold">John of all Johns <strong>${crownCount}</strong></span>
				<span class="stat-chip">Builders <strong>${builders.length}</strong></span>
			</div>
		</header>

		${renderTargetBar(data?.targetBar)}
		${renderRotationRing(seats, activeHolder, round)}
		${renderSpotlight(entries)}

		<div class="two-col">
			${renderFeed(entries)}
			${renderSpurts(builders)}
		</div>

		<footer class="footer">
			Generated by render-john-book.mjs | Plain ASCII | Self-contained HTML
		</footer>
	</main>

<script>
(function () {
	const buttons = Array.from(document.querySelectorAll('.filter-btn'));
	const cards = Array.from(document.querySelectorAll('.entry-card'));
	const searchInput = document.getElementById('feed-search');
	const emptyBanner = document.getElementById('feed-empty-filter');
	let activeKind = 'all';

	function applyFilter() {
		const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
		let visible = 0;
		for (const card of cards) {
			const kindMatch = activeKind === 'all' || card.dataset.kind === activeKind;
			const textMatch = !q || card.textContent.toLowerCase().includes(q);
			const show = kindMatch && textMatch;
			card.classList.toggle('is-hidden', !show);
			if (show) visible++;
		}
		if (emptyBanner) {
			emptyBanner.classList.toggle('is-hidden', visible > 0 || cards.length === 0);
		}
	}

	for (const btn of buttons) {
		btn.addEventListener('click', function () {
			activeKind = btn.dataset.filter || 'all';
			for (const b of buttons) {
				b.classList.toggle('is-active', b === btn);
			}
			applyFilter();
		});
	}

	if (searchInput) {
		searchInput.addEventListener('input', applyFilter);
	}
})();
</script>
</body>
</html>
`;
}

function main() {
	const args = process.argv.slice(2);
	if (args.length < 1) {
		console.error(
			'Usage: node render-john-book.mjs <john-book.json> [out.html]'
		);
		process.exit(1);
	}

	const inputPath = path.resolve(args[0]);
	const outPath = args[1]
		? path.resolve(args[1])
		: path.join(path.dirname(inputPath), 'john-book.html');

	let raw;
	try {
		raw = fs.readFileSync(inputPath, 'utf8');
	} catch (err) {
		console.error(`Failed to read ${inputPath}: ${err.message}`);
		process.exit(1);
	}

	let data;
	try {
		data = JSON.parse(raw);
	} catch (err) {
		console.error(`Invalid JSON in ${inputPath}: ${err.message}`);
		process.exit(1);
	}

	const html = renderHtml(data);
	fs.mkdirSync(path.dirname(outPath), { recursive: true });
	fs.writeFileSync(outPath, html, 'utf8');
	console.log(`Rendered ${outPath}`);
}

main();

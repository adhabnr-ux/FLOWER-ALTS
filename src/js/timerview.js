// The timers in the sidebar: one speech clock and a prep clock for each side.

import { h, icon, clear } from './dom.js';
import { formatClock, parseClock } from './util.js';

export class TimerView {
	/** opts: { timers: RoundTimers, settings(), onChange(), onTitle(text|null) } */
	constructor(opts) {
		this.opts = opts;
		this.timers = opts.timers;
		this.interval = 0;
		this.audio = null;
		this.warned = new Set();
		this.rows = {};
		this.el = h('div', { class: 'timers', 'aria-label': 'Timers' });
		this.render();
		this.sync();
	}

	setTimers(timers) {
		this.timers = timers;
		this.warned.clear();
		this.render();
		this.sync();
	}

	destroy() {
		clearInterval(this.interval);
		this.interval = 0;
		this.opts.onTitle(null);
		if (this.audio) {
			this.audio.close().catch(() => {});
			this.audio = null;
		}
	}

	render() {
		clear(this.el);
		this.rows = {};
		const timers = this.timers;
		const sides = timers.format.sides;
		if (timers.speeches.length) {
			const select = h(
				'select',
				{
					class: 'timer-select',
					'aria-label': 'Speech',
					title: 'Which speech is being timed',
					on: {
						change: () => {
							timers.selectSpeech(Number(select.value));
							this.changed();
						}
					}
				},
				timers.speeches.map((s, i) => h('option', { value: String(i), text: s.name + ' · ' + formatClock(s.time), selected: i === timers.speechIndex }))
			);
			this.speechSelect = select;
			this.el.appendChild(this.row('speech', select, true));
		}
		if (timers.format.prep > 0) {
			this.el.appendChild(this.row('prepA', h('span', { class: 'timer-name', text: sides[0] + ' prep' })));
			this.el.appendChild(this.row('prepB', h('span', { class: 'timer-name', text: sides[1] + ' prep' })));
		}
	}

	row(which, label, isSpeech) {
		const time = h('button', { class: 'timer-time', type: 'button', title: 'Click to set the time', on: { click: () => this.edit(which) } });
		const toggle = h('button', { class: 'icon-btn timer-toggle', type: 'button', on: { click: () => this.toggle(which) } });
		const reset = h('button', { class: 'icon-btn', type: 'button', title: 'Reset', 'aria-label': 'Reset', on: { click: () => this.reset(which) } }, icon('reset', 14));
		const el = h(
			'div',
			{ class: 'timer timer-' + which + (which === 'prepA' ? ' side-a' : which === 'prepB' ? ' side-b' : '') },
			label,
			h(
				'div',
				{ class: 'timer-controls' },
				time,
				toggle,
				reset,
				isSpeech
					? h('button', { class: 'icon-btn', type: 'button', title: 'Next speech', 'aria-label': 'Next speech', on: { click: () => this.next() } }, icon('arrowRight', 14))
					: null
			)
		);
		this.rows[which] = { el, time, toggle };
		return el;
	}

	toggle(which) {
		const now = Date.now();
		const target = this.timers[which];
		if (!target) return;
		if (!target.running && target.finished(now)) target.reset();
		this.timers.toggle(which, now);
		if (target.running) this.unlockAudio();
		this.warned.delete(which);
		this.changed();
	}

	reset(which) {
		if (which === 'speech') this.timers.selectSpeech(this.timers.speechIndex);
		else this.timers[which].reset(this.timers.format.prep);
		this.warned.delete(which);
		this.changed();
	}

	next() {
		this.timers.nextSpeech();
		this.warned.delete('speech');
		this.changed();
	}

	/** Swap the time for a text box so it can be typed: "3:30", "90", "2m". */
	edit(which) {
		const row = this.rows[which];
		const target = this.timers[which];
		if (!row || row.editing) return;
		row.editing = true;
		const input = h('input', { class: 'timer-edit', type: 'text', value: formatClock(target.remaining(Date.now())), 'aria-label': 'Time (minutes:seconds)', inputmode: 'numeric' });
		const done = (commit) => {
			if (!row.editing) return;
			row.editing = false;
			if (commit) {
				const value = parseClock(input.value);
				if (value !== null) {
					target.setRemaining(value, Date.now());
					this.warned.delete(which);
					this.changed();
				}
			}
			input.replaceWith(row.time);
			this.sync();
		};
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				done(true);
			} else if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				done(false);
			}
		});
		input.addEventListener('blur', () => done(true));
		row.time.replaceWith(input);
		input.focus();
		input.select();
	}

	changed() {
		if (this.speechSelect) this.speechSelect.value = String(this.timers.speechIndex);
		this.sync();
		this.opts.onChange();
	}

	/** Redraw the clocks and keep the ticking interval alive only while something runs. */
	sync() {
		const now = Date.now();
		const done = this.timers.settle(now);
		const settings = this.opts.settings();
		const warnMs = settings.timerWarn * 1000;
		let running = null;
		for (const which of Object.keys(this.rows)) {
			const row = this.rows[which];
			const target = this.timers[which];
			const left = target.remaining(now);
			row.time.textContent = formatClock(left);
			row.el.classList.toggle('running', target.running);
			row.el.classList.toggle('done', left <= 0 && target.total > 0);
			const warn = target.running && warnMs > 0 && left <= warnMs && left > 0;
			row.el.classList.toggle('warn', warn);
			if (warn && !this.warned.has(which)) {
				this.warned.add(which);
				if (settings.timerSound) this.beep(1, 660);
			}
			row.toggle.replaceChildren(icon(target.running ? 'pause' : 'play', 14));
			row.toggle.title = target.running ? 'Pause' : 'Start';
			row.toggle.setAttribute('aria-label', (target.running ? 'Pause ' : 'Start ') + which);
			if (target.running) running = { which, left };
		}
		if (done.length) {
			if (settings.timerSound) this.beep(3, 880);
			this.opts.onChange();
		}
		if (running) {
			const speech = this.timers.currentSpeech;
			const name = running.which === 'speech' ? (speech ? speech.name : 'Speech') : this.timers.format.sides[running.which === 'prepA' ? 0 : 1] + ' prep';
			this.opts.onTitle(formatClock(running.left) + ' ' + name);
			if (!this.interval) this.interval = setInterval(() => this.sync(), 250);
		} else {
			this.opts.onTitle(null);
			clearInterval(this.interval);
			this.interval = 0;
		}
	}

	/** Browsers only allow sound after a click; starting a timer is that click. */
	unlockAudio() {
		if (this.audio || !this.opts.settings().timerSound) return;
		try {
			const Ctx = window.AudioContext || window.webkitAudioContext;
			if (Ctx) this.audio = new Ctx();
		} catch {
			this.audio = null;
		}
	}

	beep(times, frequency) {
		const ctx = this.audio;
		if (!ctx) return;
		try {
			if (ctx.state === 'suspended') ctx.resume();
			for (let i = 0; i < times; i++) {
				const start = ctx.currentTime + i * 0.32;
				const osc = ctx.createOscillator();
				const gain = ctx.createGain();
				osc.type = 'sine';
				osc.frequency.value = frequency;
				gain.gain.setValueAtTime(0.0001, start);
				gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
				gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
				osc.connect(gain);
				gain.connect(ctx.destination);
				osc.start(start);
				osc.stop(start + 0.25);
			}
		} catch {
			// sound is a nicety; never let it break the timer
		}
	}
}

// Speech and prep timers. Pure logic: the clock is always passed in, so this is unit tested
// without waiting for real time, and a running timer survives a reload because it stores the
// moment it ends rather than counting ticks.

import { isObject } from './util.js';
import { getFormat } from './formats.js';

const MAX_MS = 24 * 3600 * 1000;

function ms(value, fallback) {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(Math.round(value), MAX_MS) : fallback;
}

export class Countdown {
	constructor(total = 0) {
		this.total = ms(total, 0);
		this.left = this.total;
		this.endsAt = null;
	}

	get running() {
		return this.endsAt !== null;
	}

	remaining(now) {
		return this.running ? Math.max(0, this.endsAt - now) : this.left;
	}

	finished(now) {
		return this.remaining(now) <= 0;
	}

	start(now) {
		if (this.running || this.left <= 0) return false;
		this.endsAt = now + this.left;
		return true;
	}

	pause(now) {
		if (!this.running) return false;
		this.left = this.remaining(now);
		this.endsAt = null;
		return true;
	}

	toggle(now) {
		return this.running ? this.pause(now) : this.start(now);
	}

	/** Back to the full time (or a new full time), stopped. */
	reset(total = this.total) {
		this.total = ms(total, this.total);
		this.left = this.total;
		this.endsAt = null;
	}

	/** Set the time left without changing whether it is running. */
	setRemaining(value, now) {
		const next = ms(value, this.left);
		if (this.running) this.endsAt = now + next;
		this.left = next;
		if (next > this.total) this.total = next;
	}

	/** Stop at zero once the time is up. Returns true the first time it is called after expiry. */
	settle(now) {
		if (this.running && this.endsAt <= now) {
			this.left = 0;
			this.endsAt = null;
			return true;
		}
		return false;
	}

	toJSON() {
		return { total: this.total, left: this.left, endsAt: this.endsAt };
	}

	static from(raw, fallbackTotal = 0) {
		const c = new Countdown(fallbackTotal);
		if (!isObject(raw)) return c;
		c.total = ms(raw.total, c.total);
		c.left = Math.min(ms(raw.left, c.total), MAX_MS);
		c.endsAt = typeof raw.endsAt === 'number' && Number.isFinite(raw.endsAt) ? raw.endsAt : null;
		return c;
	}
}

/** The three timers of a round: the current speech and each side's prep. */
export class RoundTimers {
	constructor(formatKey) {
		this.formatKey = formatKey;
		const format = getFormat(formatKey);
		this.speechIndex = 0;
		this.speech = new Countdown(format.speeches[0] ? format.speeches[0].time : 0);
		this.prepA = new Countdown(format.prep);
		this.prepB = new Countdown(format.prep);
	}

	get format() {
		return getFormat(this.formatKey);
	}

	get speeches() {
		return this.format.speeches;
	}

	get currentSpeech() {
		return this.speeches[this.speechIndex] || null;
	}

	/** Choose a speech; the speech timer resets to that speech's length. */
	selectSpeech(index) {
		if (!this.speeches.length) return;
		this.speechIndex = ((index % this.speeches.length) + this.speeches.length) % this.speeches.length;
		this.speech.reset(this.speeches[this.speechIndex].time);
	}

	nextSpeech() {
		if (this.speechIndex + 1 < this.speeches.length) this.selectSpeech(this.speechIndex + 1);
	}

	/** Starting one timer pauses the others: only one clock runs in a round at a time. */
	toggle(which, now) {
		const target = this[which];
		if (!target) return false;
		if (!target.running) {
			for (const key of ['speech', 'prepA', 'prepB']) if (key !== which) this[key].pause(now);
		}
		return target.toggle(now);
	}

	anyRunning() {
		return this.speech.running || this.prepA.running || this.prepB.running;
	}

	/** Returns the names of timers that just hit zero. */
	settle(now) {
		return ['speech', 'prepA', 'prepB'].filter((key) => this[key].settle(now));
	}

	toJSON() {
		return { format: this.formatKey, speechIndex: this.speechIndex, speech: this.speech.toJSON(), prepA: this.prepA.toJSON(), prepB: this.prepB.toJSON() };
	}

	/** Restore saved timers; anything that does not fit the format falls back to a fresh set. */
	static from(raw, formatKey) {
		const timers = new RoundTimers(formatKey);
		if (!isObject(raw) || raw.format !== formatKey) return timers;
		const format = timers.format;
		if (Number.isInteger(raw.speechIndex) && raw.speechIndex >= 0 && raw.speechIndex < format.speeches.length) {
			timers.speechIndex = raw.speechIndex;
		}
		const speechTime = format.speeches[timers.speechIndex] ? format.speeches[timers.speechIndex].time : 0;
		timers.speech = Countdown.from(raw.speech, speechTime);
		timers.prepA = Countdown.from(raw.prepA, format.prep);
		timers.prepB = Countdown.from(raw.prepB, format.prep);
		return timers;
	}
}

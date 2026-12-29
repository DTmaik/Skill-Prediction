'use strict';
// a skill shown now but sent later, or kept back until the server takes it
const { getSkillId } = require('./util');

module.exports = (S) => {
	const { dispatch, setTimeout, clearTimeout, predicting, copyEvent, skillLabel, handleStart } = S;
	Object.assign(S, { delayStart, dropDelayedStart, runDelayedStart, holdRequest, exactTimeout, afterEnd });
	const heldRequests = [];

	// skill ends vary by up to ~50 ms on the server. The next skill is asked for at the earliest end and again until after the latest one:
	// too early it is ignored, one too many is refused and hidden. earliest / latest: ms until a request would have to go out for it
	const END_COPIES = [15, 30, 45];
	function afterEnd(earliest, latest) {
		const last = END_COPIES[END_COPIES.length - 1];
		if (!(latest + last > 0)) return null;
		const wait = Math.max(0, earliest + 2, latest + 5 - last);
		return { wait, copies: END_COPIES.filter(ms => wait + ms <= latest + last) };
	}

	// a skill shown at the key press with only its request held runs ahead of the server. For classes that want it (showHeldWhenSent) the
	// previous skill keeps playing and the held one is shown and sent together
	S.delayedStart = null;
	S.delayedRun = false;
	function delayStart(name, version, event, sid, ms) {
		dropDelayedStart();
		S.delayedStart = { name, version, event: copyEvent(event), sid, next: [], timer: setTimeout(runDelayedStart, ms) };
		S.recordPacket('MOD', 'Skill held back (the server would ignore it this early): shown when sent', { skill: skillLabel(sid), delay: Math.round(ms) });
	}
	function dropDelayedStart(reason) {
		if (!S.delayedStart) return;
		clearTimeout(S.delayedStart.timer);
		if (reason) S.recordPacket('MOD', 'Held skill dropped', { skill: skillLabel(S.delayedStart.sid), reason, queued: S.delayedStart.next.length });
		S.delayedStart = null;
	}
	function runDelayedStart() {
		const p = S.delayedStart;
		if (!p) return;
		clearTimeout(p.timer);
		S.delayedStart = null;
		if (!predicting()) return;
		S.recordPacket('MOD->S', `${p.name} [held skill shown + sent]`, { skill: skillLabel(p.sid) });
		S.delayedRun = true;
		try {
			if (handleStart(p.name, p.version, p.event, true) !== false) dispatch.toServer(p.name, p.version, p.event);
		} finally { S.delayedRun = false; }
		for (const n of p.next) {
			if (handleStart(n.name, n.version, n.event, true) !== false) dispatch.toServer(n.name, n.version, n.event);
		}
	}

	// timers only fire every ~15 ms on Windows, for waits of a few ms the last stretch polls instead
	function exactTimeout(fn, ms) {
		const at = Date.now() + ms;
		const poll = () => {
			const left = at - Date.now();
			if (left <= 0) fn(); else if (left > 20) setTimeout(poll, left - 16); else setImmediate(poll);
		};
		poll();
	}

	// Soaria
	// shows the skill now, sends the request later. exact: see exactTimeout
	// copies: asked for again this many ms after it went out
	function holdRequest(name, version, event, delay, exact, copies) {
		const prev = heldRequests.length ? heldRequests[heldRequests.length - 1].sendAt + 10 : 0;
		const h = { name, version, event: copyEvent(event), sendAt: Math.max(Date.now() + delay, prev) };
		heldRequests.push(h);
		S.recordPacket('MOD', 'Request held back (the server would ignore it this early)', { skill: skillLabel(getSkillId(event.skill)), delay: Math.round(h.sendAt - Date.now()) });
		const send = () => {
			const i = heldRequests.indexOf(h);
			if (i >= 0) heldRequests.splice(i, 1);
			dispatch.toServer(h.name, h.version, h.event);
			if (copies && copies.length) S.scheduleRetries(h.name, h.version, h.event, copies);
		};
		if (exact) exactTimeout(send, h.sendAt - Date.now()); else setTimeout(send, Math.max(0, h.sendAt - Date.now()));
	}

	Object.assign(S, { heldRequests });
};

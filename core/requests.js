'use strict';
// requests to the server: ping, copies of lost requests, their hidden answers, refusals
const { getSkillId, RETRY_ECHO_WINDOW, groupOf, baseOf } = require('./util');

module.exports = (S) => {
	const {
		dispatch, RETRY_DELAYS, CLS, setTimeout, serverAckAt, retryEchoes, familyDef, copyEvent, debugChat, skillLabel, sendEnd,
		currentLoc, clearActionTimers
	} = S;
	Object.assign(S, {
		sendRetry, dropStaleEchoes, consumeRetryEcho, serverStartedSince, scheduleRetries, noteRtt, estimateRtt, noteRefusedDuring,
		lastRunningHere, realActionRunning, trackRequest, confirmRequest, requestRejected, scheduleReleaseRetries
	});
	const predictedEnd = {};
	const pressCopySentAt = {};

	// copy of a request in case the first one gets lost; the server's refusals of copies are hidden
	function sendRetry(name, version, data) {
		const sid = getSkillId(data.skill);
		(retryEchoes[sid] = retryEchoes[sid] || []).push(Date.now());
		if (data.press) pressCopySentAt[sid] = Date.now();
		dispatch.toServer(name, version, data);
	}
	// a fresh request of the same skill: copies of an older one are answered within about one ping, anything older is stale and must not
	// hide a real refusal
	function dropStaleEchoes(sid) {
		const list = retryEchoes[sid];
		if (!list || !list.length) return;
		const maxAge = estimateRtt() * 2 + 250, now = Date.now();
		retryEchoes[sid] = list.filter(t => now - t <= maxAge);
	}
	function consumeRetryEcho(sid) {
		const list = retryEchoes[sid];
		if (!list) return false;
		const now = Date.now();
		while (list.length && now - list[0] > RETRY_ECHO_WINDOW) list.shift();
		if (!list.length) return false;
		list.shift();
		return true;
	}

	function serverStartedSince(sid, t) {
		const fam = familyDef(sid);
		if (fam && fam.ackExact) return (S.serverSkillAckAt[sid] || 0) >= t;
		return (serverAckAt[groupOf(sid)] || 0) >= t;
	}
	const pendingCopies = {};
	S.refuseTrack = null;
	function scheduleRetries(name, version, event, delays = RETRY_DELAYS) {
		const copy = copyEvent(event);
		const sid = getSkillId(copy.skill);
		const sentAt = Date.now();
		const rt = S.refuseTrack = { sid, at: sentAt, sent: 1, refused: 0 };
		for (const delay of delays) {
			pendingCopies[sid] = (pendingCopies[sid] || 0) + 1;
			setTimeout(() => {
				pendingCopies[sid] = Math.max(0, (pendingCopies[sid] || 1) - 1);
				if (S.lastSkill !== sid) return;
				if (serverStartedSince(sid, sentAt)) return;
				if (S.cancelledStart && S.cancelledStart.sid === sid && S.cancelledStart.at >= sentAt) return;
				rt.sent++;
				sendRetry(name, version, copy);
			}, delay);
		}
	}

	const rttSamples = [];
	let rttLow = [];
	// Soaria
	// a sample below half the median is held back: alone it answers an older request (Burst Fire spam), three in a row are a real ping drop
	function noteRtt(ms) {
		if (!(ms > 0 && ms < 2000)) return;
		if (rttSamples.length >= 3) {
			const sorted = rttSamples.slice().sort((a, b) => a - b);
			if (ms < sorted[Math.floor(sorted.length / 2)] / 2) {
				rttLow.push(ms);
				if (rttLow.length < 3) return;
				rttSamples.push(...rttLow);
				rttLow = [];
				while (rttSamples.length > 10) rttSamples.shift();
				return;
			}
		}
		rttLow = [];
		rttSamples.push(ms);
		if (rttSamples.length > 10) rttSamples.shift();
	}
	function estimateRtt() {
		return rttSamples.length ? Math.min(...rttSamples) : (Number(S.config.GLOBAL_LATENCY) || 100);
	}
	// the smallest sample, but not one that is far below the usual ones: a single wrong one would hold a request back for nothing
	S.steadyRtt = () => {
		if (rttSamples.length < 3) return estimateRtt();
		const sorted = rttSamples.slice().sort((a, b) => a - b);
		return Math.max(sorted[0], sorted[Math.floor(sorted.length / 2)] - 5);
	};

	const refusedPairs = new Set();
	const pairKey = (runningId, sid) => `${groupOf(runningId)}>${groupOf(sid)}`;
	S.lastServerEnd = null;
	function noteRefusedDuring(a) {
		if (!a || !a.during || groupOf(a.during) === groupOf(a.requestId || a.skillId)) return;
		const key = pairKey(a.during, a.requestId || a.skillId);
		if (refusedPairs.has(key)) return;
		refusedPairs.add(key);
		S.recordPacket('MOD', 'LEARNED: server refuses this skill during the running one', { skill: skillLabel(a.requestId || a.skillId), running: skillLabel(a.during) });
		debugChat(`Learned: ${skillLabel(a.requestId || a.skillId)} is refused by the server during ${skillLabel(a.during)} - not predicted there any more`);
	}

	function lastRunningHere() {
		return Boolean(S.lastSkill && S.lastSkill !== 1 && S.action && !S.action.finished && S.action.requestId === S.lastSkill);
	}

	function realActionRunning() {
		if (!S.serverActive || S.currentClientActionId === null || S.currentClientActionId !== S.serverActive.actionId) return 0;
		return S.serverActive.id;
	}

	S.req = null;
	// delay: the request is held back that long first, the resend counts from when it goes out
	// silentCopy false: a copy only after a refusal, for skills the server starts again on a second request (Arcane Barrage)
	function trackRequest(name, version, event, resend, delay = 0, silentCopy = true) {
		const sid = getSkillId(event.skill);
		const r = { group: groupOf(sid), sid, at: Date.now() + delay, copy: resend ? { name, version, event: copyEvent(event) } : null, retries: 0, copies: 0, rejects: 0, confirmed: false };
		S.req = r;
		if (resend && silentCopy) setTimeout(() => { if (r.retries === 0) resendRequest(r); }, delay + estimateRtt() + 80);
		return r;
	}
	// Soaria
	function resendRequest(r) {
		if (S.req !== r || r.confirmed || !r.copy) return;
		r.retries++;
		r.copies++;
		sendRetry(r.copy.name, r.copy.version, r.copy.event);
	}

	function confirmRequest(sid) {
		const r = S.req;
		if (!r || r.confirmed || groupOf(sid) !== r.group) return;
		r.confirmed = true;
		const list = retryEchoes[r.sid];
		if (!list) return;
		const outstanding = Math.max(0, r.copies - r.rejects);
		while (list.length > outstanding) list.shift();
	}

	function requestRejected(sid) {
		const r = S.req;
		if (!r || r.confirmed || groupOf(sid) !== r.group) return false;
		if (r.copy && (r.retries === 0 || (r.retries === 1 && Date.now() - r.at > 250))) {
			setTimeout(() => resendRequest(r), 50);
			setTimeout(() => resendRequest(r), 110);
		}
		const a = S.action;
		setTimeout(() => {
			if (S.req !== r || r.confirmed || !a || S.action !== a || a.finished || groupOf(a.skillId) !== r.group) return;
			a.finished = true;
			clearActionTimers(a);
			S.recordPacket('MOD', 'GHOST PROTECTION: server refused the request', { skill: skillLabel(a.skillId) });
			noteRefusedDuring(a);
			sendEnd(a.skillId, 6, S.realLoc || currentLoc(a.start), a.w, a.id);
			if (CLS.rejected) CLS.rejected(a);
		}, 260);
		return true;
	}

	function scheduleReleaseRetries(name, version, event, fam) {
		const copy = copyEvent(event);
		const sid = getSkillId(copy.skill);
		const base = baseOf(sid);
		const sentAt = Date.now();
		const press = lastPresses[base];
		for (const delay of fam.releaseRetry) {
			setTimeout(() => {
				if (S.lastSkill !== sid || (S.serverSkillAckAt[sid] || 0) >= sentAt) return;
				if (press && press.down && press.up && (S.serverSkillAckAt[base] || 0) < press.at) {
					S.recordPacket('MOD->S', 'C_PRESS_SKILL [release retry: charge press repeated]', { skill: skillLabel(base), delay });
					sendRetry('C_PRESS_SKILL', 4, press.down);
					sendRetry('C_PRESS_SKILL', 4, press.up);
				}
				sendRetry(name, version, copy);
			}, delay);
		}
	}
	const lastPresses = {};
	S.lastStartReq = null;

	Object.assign(S, { predictedEnd, pendingCopies, refusedPairs, pairKey, lastPresses, pressCopySentAt });
};

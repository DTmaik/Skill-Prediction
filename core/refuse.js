'use strict';
// the server refuses a skill: end the ghost, silence, messages of refused copies
const { getSkillId, groupOf, baseOf } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, hook, CLS, setTimeout, SILENCE_HOLD_MS, silenceRefused, silenceAllowed, retryEchoes, refusedEndLoc, predicting,
		unlock, tryHookMain, skillLabel, sendEnd, clearActionTimers, sendRetry, consumeRetryEcho, serverStartedSince, pendingCopies,
		noteRefusedDuring, requestRejected, serverSkillAckAt, resetCharge, pressStillHeld
	} = S;
	Object.assign(S, { silenceBlocks, noteSilenceServerStart, endRejected });

	hook('S_CANNOT_START_SKILL', 4, { order: -999 }, (event) => {
		if (!predicting()) return;
		const sid = getSkillId(event.skill);
		if (Date.now() - S.categoryFailAt <= 50 && !refusalExplained(sid)) noteSilenceRefusal(sid);
		if (S.action && !S.action.finished && S.action.jauntStart && (S.action.requestId === sid || S.action.skillId === sid)) S.action.jauntRefused = true;
		if (S.req && !S.req.confirmed && groupOf(sid) === S.req.group) S.req.rejects++;

		if (S.grantFix && S.grantFix.from === sid && Date.now() < S.grantFix.until) {
			consumeRetryEcho(sid);
			S.recordPacket('S->C', 'S_CANNOT_START_SKILL [BLOCKED: other charge level requested]', { skill: skillLabel(sid) });
			return false;
		}
		const heldPress = Boolean(S.pressCopy && getSkillId(S.pressCopy.skill) === sid && pressStillHeld(sid));

		if (heldPress && (serverSkillAckAt[sid] || 0) >= S.pressCopyAt) {
			consumeRetryEcho(sid);
			S.recordPacket('S->C', 'S_CANNOT_START_SKILL [BLOCKED: duplicate press, server already holds it]', { skill: skillLabel(sid) });
			return false;
		}
		if (S.refuseTrack && S.refuseTrack.sid === sid) S.refuseTrack.refused++;
		if (checkAllRefused(sid)) {
			consumeRetryEcho(sid);
			S.recordPacket('S->C', 'S_CANNOT_START_SKILL [BLOCKED: every request refused, prediction ended]', { skill: skillLabel(sid) });
			return false;
		}
		if (consumeRetryEcho(sid)) {
			S.recordPacket('S->C', 'S_CANNOT_START_SKILL [BLOCKED: retry echo]', { skill: skillLabel(sid) });
			return false;
		}
		if (requestRejected(sid)) {
			S.recordPacket('S->C', 'S_CANNOT_START_SKILL [request refused: repeated, ended if not started]', { skill: skillLabel(sid) });
			return;
		}

		if (heldPress && S.pressRetryCount < 6) {
			S.pressRetryCount++;
			const copy = S.pressCopy;
			setTimeout(() => {
				if (pressStillHeld(sid) && S.pressCopy === copy && (serverSkillAckAt[sid] || 0) < S.pressCopyAt) sendRetry('C_PRESS_SKILL', 4, copy);
			}, 30);
			S.recordPacket('S->C', 'S_CANNOT_START_SKILL [BLOCKED: pressing again]', { skill: skillLabel(sid), attempt: S.pressRetryCount });
			return false;
		}

		// another hit of the same skill was refused (pressed too early) while the server plays the one we show: that one is no ghost
		const otherHit = S.action && !S.action.finished && S.action.skillId !== sid && S.action.requestId !== sid &&
			serverStartedSince(S.action.requestId, S.action.requestedAt);
		if (S.config.GHOST_FIX && S.action && !S.action.finished && !otherHit && S.action.skillId !== undefined &&
			(S.action.skillId === sid || baseOf(S.action.skillId) === baseOf(sid) || S.action.requestId === sid) &&
			!serverStartedSince(sid, S.action.requestedAt)) {
			const a = S.action;
			if (a.rejectPending) return false;
			a.rejectPending = true;
			a.rejectSid = sid;
			const rejectAt = Date.now();
			const req = S.lastStartReq;
			const serverStarted = () => serverStartedSince(sid, a.requestedAt);
			S.recordPacket('S->C', 'S_CANNOT_START_SKILL [HELD: late retry]', { skill: skillLabel(sid) });
			if (req && getSkillId(req.event.skill) === sid && rejectAt - req.at < 1500 && !a.isCharge && !a.isHold) {
				a.timers.push(setTimeout(() => {
					if (S.action !== a || a.finished || serverStarted()) return;
					S.recordPacket('MOD->S', `${req.name} [late retry]`, { skill: skillLabel(sid) });
					sendRetry(req.name, req.version, req.event);
				}, 120));
			}
			a.timers.push(setTimeout(() => {
				if (S.action !== a || a.finished || serverStarted()) return;
				endRejected(a, sid);
			}, 380));
			return false;
		}
	});

	// a category refusal that is no silence: the answer to a copy of a skill the server has already started, or a skill the class left to
	// the server because it is not ready
	function refusalExplained(sid) {
		const copies = retryEchoes[sid];
		if (copies && copies.length && serverStartedSince(sid, copies[0] - 250)) return true;
		return Date.now() - (S.leftToServerAt[sid] || 0) < 1000;
	}
	function silenceBlocks(sid) {
		const now = Date.now();
		for (const [g, at] of silenceRefused) if (now - at > SILENCE_HOLD_MS) silenceRefused.delete(g);
		if (now >= S.silenceAllUntil && silenceAllowed.size) silenceAllowed.clear();
		const g = groupOf(sid);
		return silenceRefused.has(g) || (now < S.silenceAllUntil && !silenceAllowed.has(g));
	}
	function noteSilenceRefusal(sid) {
		const now = Date.now();
		silenceRefused.set(groupOf(sid), now);
		let n = 0;
		for (const at of silenceRefused.values()) if (now - at <= SILENCE_HOLD_MS) n++;
		if (n >= 2 || now < S.silenceAllUntil) S.silenceAllUntil = now + SILENCE_HOLD_MS;
		S.recordPacket('MOD', 'Skill category refused (silence): no longer shown in advance', { skill: skillLabel(sid), all: now < S.silenceAllUntil });
	}
	function noteSilenceServerStart(sid) {
		const g = groupOf(sid);
		if (silenceRefused.has(g) && Date.now() - silenceRefused.get(g) <= SILENCE_HOLD_MS) {
			silenceRefused.clear(); silenceAllowed.clear(); S.silenceAllUntil = 0;
			S.recordPacket('MOD', 'Silence over: the server takes the refused skill again', { skill: skillLabel(sid) });
			return;
		}
		if (Date.now() < S.silenceAllUntil) silenceAllowed.add(g);
	}

	function endRejected(a, sid) {
		a.finished = true;
		clearActionTimers(a);
		unlock(a.requestId || a.skillId);
		if (S.charge && S.charge.skillId === a.skillId) resetCharge();
		if (S.hold && S.hold.action === a) S.hold = null;
		S.recordPacket('MOD', 'GHOST PROTECTION: server rejected', { skill: skillLabel(a.skillId) });
		noteRefusedDuring(a);
		sendEnd(a.skillId, 2, refusedEndLoc(a), a.w, a.id);
		if (S.lastSkill === sid) S.lastSkill = 0;
	}

	function checkAllRefused(sid) {
		const a = S.action;
		const rt = S.refuseTrack;
		if (!S.config.GHOST_FIX || !a || a.finished || a.isCharge || a.isHold || !rt || rt.sid !== sid) return false;
		if (a.requestId !== sid && a.skillId !== sid) return false;
		if (rt.refused < rt.sent || (pendingCopies[sid] || 0) > 0 || rt.at < a.requestedAt - 5) return false;
		if (serverStartedSince(sid, a.requestedAt)) return false;
		a.finished = true;
		clearActionTimers(a);
		unlock(a.requestId || a.skillId);
		S.recordPacket('MOD', 'GHOST PROTECTION: every request was refused', { skill: skillLabel(a.skillId), requests: rt.sent });
		noteRefusedDuring(a);
		sendEnd(a.skillId, 2, refusedEndLoc(a), a.w, a.id);
		if (S.lastSkill === sid) S.lastSkill = 0;
		if (CLS.rejected) CLS.rejected(a);
		return true;
	}

	const DUPLICATE_MESSAGES = DEF.DUPLICATE_MESSAGES || ['@2059', '@36'];
	let lastSystemMessage = '';

	// Abdull
	function retryEchoPending() {
		const now = Date.now();
		return Object.values(retryEchoes).some(list => list.some(t => now - t <= 600));
	}
	// only a skill failure message can answer a refused retry copy; loot, party and all other messages always go through
	const SKILL_FAIL_MESSAGE = /^SMT_(BATTLE_)?SKILL_(FAIL|ONLY|NEED|CANNOT_USE)/;
	const SKILL_FAIL_IDS = new Set([34, 35, 36, 37, 38, 553, 660, 762, 935, 1024, 1089, 1572, 1677]); // same in every client
	function isSkillFailMessage(message) {
		try {
			const parsed = typeof dispatch.parseSystemMessage === 'function' ? dispatch.parseSystemMessage(message) : null;
			if (parsed && typeof parsed.id === 'string') return SKILL_FAIL_MESSAGE.test(parsed.id);
		} catch (e) { /* fall back to the known IDs */ }
		const m = /^@(\d+)(\u000b|$)/.exec(String(message || ''));
		return Boolean(m) && SKILL_FAIL_IDS.has(Number(m[1]));
	}
	tryHookMain('S_SYSTEM_MESSAGE', 1, (event) => {
		if (!predicting()) return;
		if (/^@36(\u000b|$)/.test(String(event.message || ''))) S.categoryFailAt = Date.now();
		if (retryEchoPending() && isSkillFailMessage(event.message)) {
			S.recordPacket('S->C', 'S_SYSTEM_MESSAGE [BLOCKED: answer to a retry copy]', { message: event.message });
			return false;
		}
		if (DUPLICATE_MESSAGES.includes(event.message) && lastSystemMessage === event.message) return false;
		lastSystemMessage = event.message;
	});
	hook('C_START_SKILL', 7, { order: -1000 }, () => { lastSystemMessage = ''; });
};

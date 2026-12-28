'use strict';
// held keys (C_PRESS_SKILL): block and other held skills, charges, taps
const { getSkillId, isPlayerSkill, groupOf, baseOf, BLACKLIST, subOf } = require('./util');

module.exports = (S) => {
	const {
		hook, CLS, setTimeout, clearTimeout, inReaction, noteRealLoc, predicting, familyDef, isLocked, unlock, unlockAll, matchesAny,
		copyEvent, skillLabel, sendEnd, currentLoc, finishPrevious, clearActionTimers, startAction, dataOf, sendRetry, dropStaleEchoes,
		lastPresses, serverSkillAckAt, shouldDrop, famOpts, cancelChargeAndHold, markUnpredicted, skillOff, pressRetries, releaseCharge,
		startCharge, dispatch, estimateRtt, pressCopySentAt
	} = S;
	Object.assign(S, { startHold, flushTapUp, handlePress, checkBlockRestart });

	function startHold(fam, event) {
		const sid = getSkillId(event.skill);
		const prev = S.action && !S.action.finished ? S.action : null;
		const prevType = (prev && matchesAny(prev.skillId, fam.noPrevEndFor)) ? null : (fam.prevEndType !== undefined ? fam.prevEndType : 4);
		finishPrevious(sid, prevType, event.loc);
		S.lastSkill = sid; S.lastEvent = event;
		if (fam.unlockAll) unlockAll();
		for (const k of (fam.unlocks || [])) unlock(k);
		const a = startAction(event, sid, { duration: 600000, fixedSpeed: Boolean(famOpts(fam, sid).fixedSpeed), requestId: sid });
		a.isHold = true;
		S.hold = { skillId: sid, event, action: a, pressAt: Date.now() };
		pressRetries(event, fam);
		return a;
	}

	// DTmaik
	// a resent tap whose release is not out yet: a new skill sends the release first, else the server still blocks and ignores the skill
	let tapUpPending = null;
	function scheduleTapResend(sid, h, upEvent) {
		const wait = (Number(S.config.GLOBAL_LATENCY) || 100) + 60;
		const down = copyEvent(h.event);
		const up = copyEvent(upEvent);
		setTimeout(() => {
			if ((serverSkillAckAt[sid] || 0) >= h.pressAt || S.lastSkill !== sid) return;
			S.recordPacket('MOD->S', 'C_PRESS_SKILL [tap resend: press was not confirmed]', { skill: skillLabel(sid) });
			sendRetry('C_PRESS_SKILL', 4, down);
			const p = { sid, up, timer: null };
			p.timer = setTimeout(() => { if (tapUpPending === p) tapUpPending = null; sendRetry('C_PRESS_SKILL', 4, up); }, 30);
			tapUpPending = p;
		}, Math.max(0, wait - (Date.now() - h.pressAt)));
	}
	function flushTapUp(sid) {
		if (upAgain) {
			// pressed again: the new block must not be ended
			if (groupOf(sid) === groupOf(getSkillId(upAgain.up.skill))) clearUpAgain();
			else sendUpAgain(upAgain.up);
		}
		const p = tapUpPending;
		if (!p || p.sid === sid) return;
		tapUpPending = null;
		clearTimeout(p.timer);
		S.recordPacket('MOD->S', 'C_PRESS_SKILL release of the resent tap sent before the next skill', { skill: skillLabel(p.sid), next: skillLabel(sid) });
		sendRetry('C_PRESS_SKILL', 4, p.up);
	}

	// A copy of the block press that reaches the server together with the release starts a second block there right after the first one
	// ended. No release follows for that one, the server keeps blocking and ignores every skill. So the release goes out once more.
	const COPY_NEAR_RELEASE = 20;
	let upAgain = null, upAgainAt = 0;
	function sendUpAgain(up) {
		const sid = getSkillId(up.skill);
		clearUpAgain();
		upAgainAt = Date.now();
		S.recordPacket('MOD->S', 'C_PRESS_SKILL [block release repeated]', { skill: skillLabel(sid) });
		dispatch.toServer('C_PRESS_SKILL', 4, copyEvent(up));
	}
	function clearUpAgain() {
		if (upAgain) clearTimeout(upAgain.timer);
		upAgain = null;
	}
	// the server started a block right after a release ended one, and no release is on its way anymore
	function checkBlockRestart(sid) {
		const fam = familyDef(sid), end = S.lastServerEnd, p = lastPresses[baseOf(sid)];
		if (!fam || fam.mode !== 'hold' || fam.releaseSub !== null || !p || !p.up || upAgain) return;
		if (!end || end.group !== groupOf(sid) || end.type !== fam.releaseEndType || Date.now() - end.at > 50) return;
		if (Math.max(p.upAt, upAgainAt) > Date.now() - estimateRtt() + 15) return;
		sendUpAgain(p.up);
	}

	const forwardedPress = {};
	hook('C_PRESS_SKILL', 4, (event) => {
		const sid = getSkillId(event.skill);
		const wasForwarded = forwardedPress[sid] === true;
		const res = handlePress(event);
		if (event.press) {
			forwardedPress[sid] = res !== false;
			return res;
		}
		forwardedPress[sid] = false;
		if (res === false && wasForwarded) {
			S.recordPacket('C->S', 'C_PRESS_SKILL release forwarded (its press reached the server)', { skill: skillLabel(sid) });
			return;
		}
		return res;
	});

	function handlePress(event) {
		if (!predicting() || (event.press && inReaction() && isPlayerSkill(event.skill))) return;
		if (event.press && isPlayerSkill(event.skill) && S.silenceBlocks(getSkillId(event.skill))) {
			S.recordPacket('MOD', 'Sent without prediction (silenced)', { skill: skillLabel(getSkillId(event.skill)) });
			return;
		}
		const sid = getSkillId(event.skill);
		const fam = familyDef(sid);
		if (event.press) { flushTapUp(sid); dropStaleEchoes(sid); }
		if (event.press && S.delayedStart && groupOf(sid) !== groupOf(S.delayedStart.sid)) S.dropDelayedStart('new key press');
		noteRealLoc(event.loc);
		if (event.press) {
			const base = baseOf(sid);
			lastPresses[base] = { down: copyEvent(event), up: null, at: Date.now() };
		} else if (lastPresses[baseOf(sid)]) {
			lastPresses[baseOf(sid)].up = copyEvent(event);
			lastPresses[baseOf(sid)].upAt = Date.now();
		}
		if (isPlayerSkill(event.skill) && skillOff(sid)) {
			if (event.press) {
				S.recordPacket('MOD', 'Key press sent without prediction (skill switched off)', { skill: skillLabel(sid) });
				cancelChargeAndHold(sid);
				S.lastSkill = sid; S.lastEvent = event;
				markUnpredicted(sid);
			}
			return;
		}
		if (event.press && isPlayerSkill(event.skill) && !BLACKLIST.has(sid)) {
			const dropReason = shouldDrop(sid);
			if (dropReason) {
				S.recordPacket('MOD', 'Key press dropped', { skill: skillLabel(sid), reason: dropReason });
				return false;
			}
		}
		if (CLS.press) {
			const verdict = CLS.press(event, { sid, fam });
			if (verdict === 'drop') return false;
			if (verdict === 'pass' || verdict === 'done') return;
		}
		if (!fam || (fam.mode !== 'charge' && fam.mode !== 'hold') || !(fam.subs || [0]).includes(subOf(sid))) return;

		if (fam.mode === 'charge') {
			if (event.press) {
				if (S.config.DISABLE_CHARGE || isLocked(sid)) { cancelChargeAndHold(sid); S.lastSkill = sid; S.lastEvent = event; return; }
				if (S.charge && S.charge.skillId === sid && !S.charge.released) return;
				cancelChargeAndHold(sid);
				startCharge(fam, event);
			} else {
				if (!S.charge || S.charge.skillId !== sid || S.charge.released) return;
				releaseCharge(fam, S.charge);
			}
			return;
		}

		if (event.press) {
			if (S.hold && S.hold.skillId === sid) return;
			if (isLocked(sid)) return;
			cancelChargeAndHold(sid);
			startHold(fam, event);
		} else {
			if (!S.hold || S.hold.skillId !== sid) return;
			const h = S.hold;
			S.hold = null;
			if (fam.tapResend) scheduleTapResend(sid, h, event);
			if (fam.releaseSub === null && Date.now() - (pressCopySentAt[sid] || 0) < COPY_NEAR_RELEASE) {
				const up = copyEvent(event);
				upAgain = { up, timer: setTimeout(() => sendUpAgain(up), COPY_NEAR_RELEASE) };
			}
			if (S.action !== h.action || h.action.finished) return;
			clearActionTimers(h.action);
			h.action.finished = true;
			sendEnd(sid, fam.releaseEndType || 11, currentLoc(h.action.start), h.action.w, h.action.id);
			if (fam.releaseSub === null) return;
			const data = dataOf(fam, 0);
			const releaseId = baseOf(sid) + (fam.releaseSub || 11);
			S.lastSkill = releaseId;
			startAction(Object.assign(copyEvent(event), { w: h.action.w }), releaseId, { duration: data.releaseDuration });
		}
	}

	Object.assign(S, { forwardedPress });
};

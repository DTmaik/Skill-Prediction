'use strict';
// charged skills: levels, release, the grant of the server
const { getSkillId, groupOf, subOf, baseOf } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, CLIENT, hook, CLS, setTimeout, clearTimeout, CHARGE_SYNC, sanitizeLoc, predicting, familyDef, copyEvent,
		withSkillId, knownChargeGlyph, skillLabel, sendStage, sendEnd, currentLoc, finishPrevious, clearActionTimers, dataOf, sendRetry,
		estimateRtt, serverSkillAckAt, unlock, pressCopySentAt
	} = S;
	Object.assign(S, { resetCharge, pressRetries, resendPressAfterServerEnd, pressStillHeld, releaseCharge, chargeServerStage, startCharge });

	function grantSkill(skillId) {
		clearTimeout(S.blockGrantTimer);
		S.blockGrant = true;
		S.blockGrantTimer = setTimeout(() => { S.blockGrant = false; }, 500);
		S.lastSpoofedGrant = skillId;
		dispatch.toClient('S_GRANT_SKILL', 3, { skill: skillId });
		S.recordPacket('MOD->C', 'S_GRANT_SKILL', { skill: skillLabel(skillId) });
	}

	// Abdull
	function resetCharge() {
		if (S.charge) S.charge.timers.forEach(clearTimeout);
		S.charge = null;
	}

	S.pressCopy = null;
	S.pressCopyAt = 0;
	S.pressRetryCount = 0;
	function pressRetries(event, fam) {
		S.pressCopy = copyEvent(event);
		S.pressCopyAt = Date.now();
		S.pressRetryCount = 0;
		if (!fam || !fam.pressRetry) return;
		const sid = getSkillId(event.skill);
		const copy = S.pressCopy;
		const pressAt = Date.now();
		for (const delay of fam.pressRetry) {
			setTimeout(() => {
				if (!pressStillHeld(sid) || S.pressCopy !== copy || (serverSkillAckAt[sid] || 0) >= pressAt) return;
				S.recordPacket('MOD->S', 'C_PRESS_SKILL [press retry]', { skill: skillLabel(sid), delay });
				sendRetry('C_PRESS_SKILL', 4, copy);
			}, delay);
		}
	}
	// a charge / hold key pressed while the server still plays another skill can be ignored completely: the press goes out once more when
	// that skill ends
	let pressResentFor = null;
	function resendPressAfterServerEnd(endedSid) {
		const copy = S.pressCopy;
		if (!copy || pressResentFor === copy) return;
		const sid = getSkillId(copy.skill);
		if (groupOf(endedSid) === groupOf(sid) || !pressStillHeld(sid) || (serverSkillAckAt[sid] || 0) >= S.pressCopyAt) return;
		// pressed less than one RTT ago: the press reaches the server after this end anyway (no duplicate)
		if (Date.now() - S.pressCopyAt < estimateRtt()) return;
		pressResentFor = copy;
		S.recordPacket('MOD->S', 'C_PRESS_SKILL [press resent: the server ended the skill before]', { skill: skillLabel(sid), ended: skillLabel(endedSid) });
		sendRetry('C_PRESS_SKILL', 4, copy);
	}
	function pressStillHeld(sid) {
		return (S.charge && S.charge.skillId === sid && !S.charge.released) || (S.hold && S.hold.skillId === sid);
	}

	// chargeRule (clients/*.js): the server adds glyphs and buffs to the attack speed instead of multiplying them, and names the result
	// times rate as projectileSpeed. What it has on top of the known ones (gear, talents) is taken over from there
	const chargeRest = {};
	const chargeRuleOf = (sid) => {
		const fam = familyDef(sid) || {}, own = (fam.byRank || {})[fam.rank];
		return fam.chargeRule && own && own.rate ? Object.assign({}, fam.chargeRule, { rate: own.rate }) : fam.chargeRule || null;
	};
	function chargeByRule(rule) {
		let mult = 1, add = 0;
		for (const [id, v] of Object.entries(rule.mult || {})) if (S.activeAbnormals.has(Number(id))) mult += v;
		for (const [id, v] of Object.entries(rule.buffs || {})) if (S.activeAbnormals.has(Number(id))) add += v;
		if (S.config.AUTO_GLYPH_SYNC) for (const [id, v] of Object.entries(rule.glyphs || {})) if (S.isGlyph(Number(id))) add += v;
		return S.aspd * S.speedMult() * mult + add;
	}
	function chargeSpeedFromServer(c, event) {
		const rule = chargeRuleOf(c.skillId), sv = Number(event.projectileSpeed) || 0;
		if (!rule || !(sv > 0)) return;
		const real = sv / rule.rate;
		chargeRest[groupOf(c.skillId)] = real - chargeByRule(rule);
		if (Math.abs(real / c.speed - 1) < 0.005) return;
		S.recordPacket('MOD', 'Charge speed taken from the server', { skill: skillLabel(c.skillId), was: c.speed.toFixed(3), now: real.toFixed(3) });
		c.speed = real;
		c.projectileSpeed = sv;
		if (c.released || c.waitStopped || c.level >= c.stages.length) return;
		scheduleChargeStages(c, c.level, (c.shownAt[c.level] || c.startedAt) + chargeStageTime(c.stages[c.level], c));
	}

	function chargeSpeedFor(sid) {
		const rule = chargeRuleOf(sid);
		if (rule) return Math.max(0.1, chargeByRule(rule) + (chargeRest[groupOf(sid)] || 0));
		if (CLS.chargeSpeed) {
			const v = CLS.chargeSpeed(sid);
			if (v > 0) return v;
		}
		return S.aspd * knownChargeGlyph();
	}

	function chargeStageTime(nominal, c) {
		return nominal * S.chargeCorrection / (c ? c.speed : chargeSpeedFor(0)) + (c ? (c.margin || 0) : 0);
	}

	function showChargeLevel(c, level, waited = 0) {
		if (S.charge !== c || c.released || !S.action || S.action.skillId !== c.skillId || level <= c.level) return;
		if (c.waitServer && c.serverLevel < level - 1) {
			const grace = (Number(S.config.GLOBAL_LATENCY) || 100) + 250;
			if (waited < grace) {
				c.timers.push(setTimeout(() => showChargeLevel(c, level, waited + 30), 30));
				return;
			}
			S.recordPacket('MOD', 'Charge display paused (server not charging yet / stopped)', { skill: skillLabel(c.skillId), shown: c.level, server: c.serverLevel });
			c.waitStopped = true;
			return;
		}
		c.level = level;
		c.shownAt[level] = Date.now();
		const stW = (S.lastPlayerLocAt > c.startedAt && S.wloc !== undefined) ? S.wloc : c.w;
		sendStage(c.skillId, level, c.stageSpeed, currentLoc(c.start), stW, false, false, 1, c.projectileSpeed);
		S.currentClientActionId = S.action.id;
		if (level >= c.stages.length && CLS.chargeFull) CLS.chargeFull(c.skillId);
		if (level < c.stages.length) {
			c.timers.push(setTimeout(() => showChargeLevel(c, level + 1), Math.max(0, chargeStageTime(c.stages[level], c))));
		}
	}

	// Soaria
	function scheduleChargeStages(c, fromLevel, at) {
		c.timers.forEach(clearTimeout);
		c.timers = [];
		if (fromLevel >= c.stages.length) return;
		c.nextAt = at || Date.now() + chargeStageTime(c.stages[fromLevel], c);
		c.timers.push(setTimeout(() => showChargeLevel(c, fromLevel + 1), Math.max(0, c.nextAt - Date.now())));
	}

	// Held at least until the first level, but the server never started it (still busy with the skill before, every press refused). The release
	// would come out later without any charge. Nothing comes out then, like without the mod
	function neverStarted(c) {
		if (c.serverStart || !c.stages.length || Date.now() - c.startedAt < chargeStageTime(c.stages[0], c)) return false;
		return Date.now() - Math.max(c.startedAt, pressCopySentAt[c.skillId] || 0) > estimateRtt() + 80; // no press on its way anymore
	}
	S.droppedCharge = null; // { skillId, at }
	function dropCharge(c) {
		const a = S.action;
		S.droppedCharge = { skillId: c.skillId, at: Date.now() };
		S.recordPacket('MOD', 'Charge dropped (let go before the server started it)', { skill: skillLabel(c.skillId), held: Math.round(Date.now() - c.startedAt) });
		c.released = true;
		resetCharge();
		unlock(c.skillId);
		if (S.lastSkill === c.skillId) S.lastSkill = 0;
		if (CLS.chargeDropped) CLS.chargeDropped(c.skillId);
		if (!a || a.finished || !a.isCharge || a.skillId !== c.skillId) return;
		a.finished = true;
		clearActionTimers(a);
		sendEnd(c.skillId, 0, S.realLoc || currentLoc(c.start), c.w, a.id);
	}

	function releaseCharge(fam, c) {
		if (neverStarted(c)) return dropCharge(c);
		const releaseSubs = fam.releaseSubs || [10, 11, 12];
		let level = c.level;
		const late = (Number(S.config.GLOBAL_LATENCY) || 100) + 150;
		if (c.serverLevel >= 0 && c.serverLevel < level && Date.now() - (c.shownAt[level] || 0) > late) {
			S.recordPacket('MOD', 'Release level taken from the server', { skill: skillLabel(c.skillId), ours: level, server: c.serverLevel });
			level = c.serverLevel;
		}
		const sub = releaseSubs[Math.min(level, releaseSubs.length - 1)];
		// the release may have another rank than the charge
		const grantId = (((CLIENT.releases || {})[DEF.CMD] || {})[c.skillId] || []).find(id => subOf(id) === sub) || baseOf(c.skillId) + sub;
		c.timers.forEach(clearTimeout);
		c.released = true;
		if (S.config.SPOOF_GRANT) grantSkill(grantId);

		const wd = DEF.CHARGE_WATCHDOG || Math.max(300, Number(S.config.GHOST_TIMEOUT) || 1000);
		const a = S.action;
		c.watchdog = setTimeout(() => {
			if (S.action !== a || !a || a.finished || !a.isCharge || a.skillId !== c.skillId) return;
			S.recordPacket('MOD', 'CHARGE WATCHDOG: no release came, charge ended', { skill: skillLabel(c.skillId) });
			a.finished = true;
			clearActionTimers(a);
			if (S.charge === c) S.charge = null;
			sendEnd(c.skillId, 0, S.realLoc || currentLoc(c.start), c.w, a.id);
		}, wd);
	}

	function chargeServerStage(event) {
		const c = S.charge;
		const now = Date.now();
		c.serverLevel = Math.max(c.serverLevel, event.stage);
		if (event.stage === 0) chargeSpeedFromServer(c, event);
		if (event.stage === 0) {
			c.serverStart = now; c.serverLast = now;

			if (c.anchor && !c.waitStopped && c.level < c.stages.length) {
				const at = now - estimateRtt() + chargeStageTime(c.stages[c.level], c);
				if (at > c.nextAt + 5) {
					S.recordPacket('MOD', 'Charge stage moved later (server started charging late)', { skill: skillLabel(c.skillId), by: Math.round(at - c.nextAt) });
					scheduleChargeStages(c, c.level, at);
				}
			}

			if (c.waitStopped && c.level < c.stages.length) {
				c.waitStopped = false;
				c.timers.forEach(clearTimeout);
				c.timers = [];
				S.recordPacket('MOD', 'Charge display resumed (server started charging)', { skill: skillLabel(c.skillId) });
				c.timers.push(setTimeout(() => showChargeLevel(c, c.level + 1), Math.max(0, chargeStageTime(c.stages[c.level], c))));
			}
			return;
		}
		c.waitStopped = false;
		if (!c.serverStart) return;
		const stageIdx = event.stage - 1;
		const measured = now - (c.serverLast || c.serverStart);
		c.serverLast = now;
		// compare without the safety margin, else the learned factor ends up too fast and eats the margin
		const expected = (chargeStageTime(c.stages[stageIdx] || 0, c) - (c.margin || 0)) / S.chargeCorrection;
		// the first server stage is often shorter (Sorcerer): only full stages count
		if (expected > 50 && measured > 50 && !(CHARGE_SYNC !== null && event.stage < 2) && !chargeRuleOf(c.skillId)) { // chargeRule: the server names the speed
			const corr = Math.round((measured / expected) * 100) / 100;
			// one late server stage must not change the factor: two in a row have to show it
			if (corr > 0.5 && corr < 1.6 && Math.abs(corr - S.chargeCorrection) > 0.05) {
				if (S.corrCandidate !== null && Math.abs(corr - S.corrCandidate) <= 0.05) {
					S.chargeCorrection = Math.round(((corr + S.corrCandidate) / 2) * 100) / 100;
					S.corrCandidate = null;
					S.recordPacket('MOD', 'Charge speed corrected', { factor: S.chargeCorrection });
				} else {
					S.corrCandidate = corr;
				}
			} else {
				S.corrCandidate = null;
			}
		}

		// the next charge level is timed from the server stage that just came in (~1 ping ago), not from our own previous level
		if (CHARGE_SYNC !== null && c.level === event.stage && c.level < c.stages.length && !c.released) {
			const at = now - estimateRtt() + chargeStageTime(c.stages[c.level], c) + CHARGE_SYNC;
			if (Math.abs(at - c.nextAt) > 5) {
				S.recordPacket('MOD', 'Charge level synced to the server stage', { skill: skillLabel(c.skillId), level: c.level + 1, by: Math.round(at - c.nextAt) });
				scheduleChargeStages(c, c.level, at);
			}
		}

		if (c.level < event.stage) {
			c.timers.forEach(clearTimeout);
			c.timers = [];
			const wasWaiting = c.waitServer;
			c.waitServer = false;
			showChargeLevel(c, event.stage);
			c.waitServer = wasWaiting;
		}
	}

	function startCharge(fam, event, opts = {}) {
		const sid = getSkillId(event.skill);
		const data = dataOf(fam, subOf(sid)) || {};
		finishPrevious(sid, 4, event.loc);
		resetCharge();
		S.lastSkill = sid; S.lastEvent = event;
		const start = sanitizeLoc({ x: event.loc.x, y: event.loc.y, z: event.loc.z }, `charge ${sid}`);
		S.xloc = start.x; S.yloc = start.y; S.zloc = start.z; S.wloc = event.w;
		S.actionLocUpdated = false;
		const speed = chargeSpeedFor(sid);
		const rule = chargeRuleOf(sid);
		const stageSpeed = rule ? S.aspd * S.speedMult() : fam.chargeStageSpeed === 'charge' ? speed : 1;
		const projectileSpeed = rule ? speed * rule.rate : undefined;
		const level = opts.level || 0;
		const id = sendStage(sid, level, stageSpeed, start, event.w, true, false, 1, projectileSpeed);
		S.action = { skillId: sid, requestId: sid, id, start, w: event.w, speed: 1, normDuration: 0, finished: false, timers: [], requestedAt: Date.now(), startedAt: Date.now(), isCharge: true };
		S.charge = {
			skillId: sid, level, timers: [], event, start, w: event.w, stages: data.chargeStages || [], serverStart: 0,
			serverLevel: -1, shownAt: { [level]: Date.now() }, speed, stageSpeed, projectileSpeed, waitServer: Boolean(fam.waitServerStage), startedAt: Date.now(),
			margin: Number(fam.chargeMargin) || 0, anchor: Boolean(fam.anchorToServer), nextAt: 0
		};
		scheduleChargeStages(S.charge, level);
		pressRetries(event, fam);
		if (CLS.chargeStarted) CLS.chargeStarted(sid, S.charge);
		return S.charge;
	}

	S.grantFix = null;
	hook('S_GRANT_SKILL', 3, (event) => {
		if (!predicting()) return;
		const granted = getSkillId(event.skill);
		const fam = familyDef(granted);
		if (!fam || fam.mode !== 'charge') return;
		if (S.blockGrant) {
			if (S.lastSpoofedGrant !== granted && groupOf(S.lastSpoofedGrant) === groupOf(granted)) {
				S.grantFix = { from: S.lastSpoofedGrant, to: granted, until: Date.now() + 1000, sent: false };
				// the release came before the server reached that charge level: the learned charge speed is too fast
				if (subOf(granted) < subOf(S.lastSpoofedGrant) && S.chargeCorrection < 1) {
					S.chargeCorrection = 1;
					S.corrCandidate = null;
					S.recordPacket('MOD', 'Charge speed correction reset (release came before the server charge level)', { skill: skillLabel(granted) });
				}
				if (S.lastReleaseRequest && getSkillId(S.lastReleaseRequest.skill) === S.lastSpoofedGrant && Date.now() - (S.lastReleaseRequest.at || 0) < 1000) {
					S.grantFix.sent = true;
					const pk = (S.lastStartReq && getSkillId(S.lastStartReq.event.skill) === S.lastSpoofedGrant) ? S.lastStartReq : { name: 'C_START_SKILL', version: 7 };
					sendRetry(pk.name, pk.version, withSkillId(S.lastReleaseRequest, granted));
					S.recordPacket('MOD->S', `${pk.name} [charge level fix]`, { from: skillLabel(S.lastSpoofedGrant), to: skillLabel(granted) });
				}
			}
			return false;
		}
	});
};

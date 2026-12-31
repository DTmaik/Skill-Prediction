'use strict';
// a skill key was pressed: decides whether and how the skill is shown before the server answers
const omni = require('../omni');
const { getSkillId, subOf, groupOf, baseOf, CHAIN_WINDOW, isPlayerSkill, BLACKLIST } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, GLOBAL_LOCK_DELAY, RETRY_DELAYS, hook, CLS, setTimeout, clearTimeout, JOB, SWITCH_OF_GROUP, lastFakeFamilyAt,
		inReaction, usingItem, predicting, familyDef, isLocked, lock, matchesAny, copyEvent, withSkillId, skillLabel, sendEnd, currentLoc,
		startAction, dataOf, durationOf, dropStaleEchoes, serverStartedSince, scheduleRetries, estimateRtt, refusedPairs, pairKey,
		lastRunningHere, realActionRunning, trackRequest, scheduleReleaseRetries, chainSource, resolveTarget, applyLocks, shouldDrop,
		stageOffsets
	} = S;
	Object.assign(S, { predictChargeRelease, famOpts, cancelChargeAndHold, markUnpredicted, handleStart });

	function predictChargeRelease(event, fam, extra) {
		const sid = getSkillId(event.skill);
		const data = dataOf(fam, subOf(sid)) || {};
		if (S.charge) { S.charge.timers.forEach(clearTimeout); S.charge = null; }
		S.lastReleaseRequest = Object.assign(copyEvent(event), { at: Date.now() });
		const replace = fam.releaseNoEnd && S.action && !S.action.finished && S.action.isCharge && groupOf(S.action.skillId) === groupOf(sid);
		// the class may show another release than the requested one (Berserker tank stance: Thunder Strike 3:13 -> 3:14)
		return startAction(event, resolveTarget(sid, 0), Object.assign({
			duration: data.releaseDuration, distance: data.distance || 0, fixedSpeed: Boolean(fam.releaseFixedSpeed),
			prevEndType: replace ? null : 4, requestId: sid, effectScale: fam.releaseEffectScale
		}, extra || {}));
	}

	function famOpts(fam, sid) {
		if (!fam || !fam.bySub || !fam.bySub[subOf(sid)]) return fam;
		return Object.assign({}, fam, fam.bySub[subOf(sid)]);
	}

	// decides whether a skill request is shown at once and how (chain, variant, locks)
	function predictStart(event) {
		const sid = getSkillId(event.skill);
		const fam = familyDef(sid);
		if (!fam) return false;
		const sub = subOf(sid);
		const data = dataOf(fam, sub);
		if (!data) return false;

		// a normal key press inside a held-key family (Corruption Ring: the next press calls the ring back)
		const own = (fam.extraSubs || {})[sub];
		if (own && own.start) {
			startAction(event, sid, { duration: data[own.prop], fixedSpeed: Boolean(own.fixedSpeed), requestId: sid });
			return true;
		}

		switch (fam.mode) {
			case 'simple':
			case 'combo': {
				if (!(fam.subs || (fam.mode === 'combo' ? [0, 1, 2, 3] : [0])).includes(sub)) return false;

				let ch = (sub === 0 || fam.mode === 'combo' || (fam.chainOnSubs || []).includes(sub)) ? chainSource(fam) : null;
				if (ch && !S.skillExists(ch.base ? baseOf(sid) + ch.sub : resolveTarget(sid, ch.sub))) {
					S.recordPacket('MOD', 'Chain ID not in the game data: normal skill predicted', { skill: skillLabel(sid) });
					ch = null;
				}

				const target = ch && ch.base ? baseOf(sid) + ch.sub : resolveTarget(sid, ch ? ch.sub : 0);
				// the class shows another variant that has its own length (Berserker: Fiery Rage in tank stance)
				const variant = subOf(target) !== sub && !ch && (fam.keys || {})[subOf(target)];
				const sameCombo = fam.mode === 'combo' && S.action && !S.action.finished && groupOf(S.action.skillId) === groupOf(sid);
				const a = startAction(event, target, {
					duration: ch ? (data[ch.durationKey || 'chainDuration'] || durationOf(fam, sub, data)) : durationOf(fam, sub, (variant && S.skills[variant]) || data),
					// walkDistance: the skill only moves forward when it was started while walking, standing the server keeps us in place
					distance: (famOpts(fam, sid).walkDistance && !event.moving) ? 0
						: (ch && ch.distanceKey !== undefined ? data[ch.distanceKey] : (ch && ch.distance !== undefined ? ch.distance : data.distance)) || 0,
					fixedSpeed: famOpts(fam, sid).fixedSpeed,
					// clientMoving: skills you can walk in (Flurry of Blows, Bloodlust) keep the moving flag of the client
					moving: Boolean(famOpts(fam, sid).clientMoving && event.moving),
					walk: famOpts(fam, sid).walk,
					prevEndType: sameCombo ? 6 : (famOpts(fam, sid).prevEndType !== undefined ? famOpts(fam, sid).prevEndType : DEF.PREV_END_TYPE),
					endType: famOpts(fam, sid).endType,
					requestId: sid
				});
				if (ch) S.recordPacket('MOD', 'Chain predicted', { skill: skillLabel(target), after: skillLabel(S.prevSkill) });
				S.armCancelGuard(fam, a);
				return true;
			}
			case 'stages': {
				if (!(fam.subs || [0]).includes(sub)) return false;
				const ch = sub === 0 && fam.chains ? chainSource(fam) : null; // same stages in the chain
				startAction(event, resolveTarget(sid, ch && S.skillExists(sid + ch.sub) ? ch.sub : 0), {
					duration: durationOf(fam, sub, data),
					distance: data.distance || 0,
					fixedSpeed: famOpts(fam, sid).fixedSpeed,
					moving: Boolean(famOpts(fam, sid).walk && event.moving),
					walk: famOpts(fam, sid).walk,
					stages: stageOffsets(data),
					requestId: sid
				});
				return true;
			}
			case 'jaunt': {
				if (sub !== 0 || !event.dest) return false;
				if (omniTurned && omniTurned.sid === sid && Date.now() - omniTurned.at < 100) {
					omniTurned = null;
					S.recordPacket('MOD', 'OMNI: turned Teleport Jaunt goes through the server (height of the target unknown)', { skill: skillLabel(sid) });
					return false;
				}
				const [s0, s1] = data.stages;

				const full = Math.hypot(event.dest.x - event.loc.x, event.dest.y - event.loc.y);
				const k = full > S.jauntShort + 50 ? (full - S.jauntShort) / full : 1;
				const dest = { x: event.loc.x + (event.dest.x - event.loc.x) * k, y: event.loc.y + (event.dest.y - event.loc.y) * k, z: event.dest.z };
				S.jauntFrom = { x: event.loc.x, y: event.loc.y, full };
				const a = startAction(event, sid, { duration: s0 + s1, stages: [{ at: s0, stage: 1 }], dest });
				const speed = a.speed;
				S.jauntMoveBlockUntil = Date.now() + (s0 + s1) / speed + 1500;
				S.jauntDest = { x: dest.x, y: dest.y, z: dest.z };
				a.jauntStart = { x: event.loc.x, y: event.loc.y, z: event.loc.z };
				const move = () => {
					if (S.action !== a || a.finished) return;
					a.jauntMoved = true;
					dispatch.toClient('S_INSTANT_MOVE', 3, { gameId: S.cid, loc: dest, w: event.w });
					S.xloc = dest.x; S.yloc = dest.y; S.zloc = dest.z;
					S.actionLocUpdated = true;
					S.recordPacket('MOD->C', 'S_INSTANT_MOVE', { loc: `${Math.round(dest.x)},${Math.round(dest.y)}` });
				};
				a.timers.push(setTimeout(() => {
					if (S.action !== a || a.finished) return;
					// a request was already refused (silenced, spammed): teleport only once the server starts it
					if (a.jauntRefused && !serverStartedSince(sid, a.requestedAt)) {
						a.jauntMove = move;
						S.recordPacket('MOD', 'Teleport Jaunt refused: teleport waits for the server', { skill: skillLabel(sid) });
						return;
					}
					move();
				}, s0 / speed + (data.moveDelay || 0)));
				return true;
			}
			case 'charge': {
				const releaseSubs = fam.releaseSubs || [10, 11, 12];
				if (!releaseSubs.includes(sub)) return false;
				predictChargeRelease(event, fam, {});
				return true;
			}
			case 'chain': {
				if (sub !== 0) return false;
				const src = S.action && (fam.chainFrom || []).includes(groupOf(S.action.skillId));
				const inWindow = src && (!S.action.finished || Date.now() - (S.action.endAt || 0) < CHAIN_WINDOW);
				if (!inWindow) return false;
				const target = baseOf(sid) + (fam.chainSub || 30);
				startAction(event, target, { duration: data.duration, distance: data.distance || 0, prevEndType: 4 });
				lastFakeFamilyAt[groupOf(sid)] = Date.now();
				return true;
			}
			case 'lockon': {
				if (!S.config.PREDICT_LOCKON || fam.predictCast === false || sub !== (fam.castSub || 10)) return false;
				if (!S.lockonPrep || S.lockonPrep.group !== groupOf(sid) || S.currentClientActionId !== S.lockonPrep.id) return false;
				const prep = S.lockonPrep;
				S.lockonPrep = null;
				sendEnd(prep.skillId, 35, currentLoc(prep.loc), prep.w, prep.id);
				startAction(event, sid, {
					duration: durationOf(fam, sub),
					fixedSpeed: fam.fixedSpeed,
					// casts you can walk in: moving only when you really run (like the server), later parts and the end face where you face then
					moving: Boolean(fam.moving) && S.isClientRunning(),
					walk: Boolean(fam.moving),
					stages: stageOffsets(data)
				});
				return true;
			}
			default:
				return false;
		}
	}

	function cancelChargeAndHold(sid) {
		if (S.charge && groupOf(sid) !== groupOf(S.charge.skillId)) {
			S.recordPacket('MOD', 'Charging cancelled by another skill', { skill: skillLabel(S.charge.skillId), by: skillLabel(sid) });
			S.resetCharge();
		}
		if (S.hold && groupOf(sid) !== groupOf(S.hold.skillId)) {
			S.recordPacket('MOD', 'Holding cancelled by another skill', { skill: skillLabel(S.hold.skillId), by: skillLabel(sid) });
			S.hold = null;
		}
	}

	const unpredictedAt = {};
	// exact: this skill passes through even while a predicted skill of its group runs (a class sent it without prediction)
	const unpredictedExactAt = {};
	function markUnpredicted(sid, exact) {
		unpredictedAt[groupOf(sid)] = Date.now();
		if (exact) unpredictedExactAt[sid] = Date.now();
	}
	const skillOff = (sid) => { const n = SWITCH_OF_GROUP[groupOf(sid)]; return Boolean(n) && (S.config.SKILL_PREDICTION || {})[n] === false; };
	// a switched off skill goes to the server like without the mod (the class may delay it behind a held request)
	function passOff(name, version, event, sid) {
		S.recordPacket('MOD', 'Sent without prediction (skill switched off)', { skill: skillLabel(sid) });
		cancelChargeAndHold(sid);
		S.lastSkill = sid; S.lastEvent = event;
		markUnpredicted(sid);
		if (CLS.passOff && CLS.passOff(name, version, event) === true) return false;
		return undefined;
	}
	// Abdull
	function handleStart(name, version, event, allowRetry) {
		if (!predicting()) return;
		const t0 = Date.now();
		const res = handleStartInner(name, version, event, allowRetry);
		const sid = getSkillId(event.skill);
		const predicted = Boolean(S.action && S.action.requestedAt >= t0 && S.action.requestId === sid);
		if ((res !== false || skillOff(sid)) && !predicted && isPlayerSkill(event.skill)) markUnpredicted(sid);
		else delete unpredictedAt[groupOf(sid)];
		return res;
	}
	function handleStartInner(name, version, event, allowRetry) {
		S.flushTapUp(getSkillId(event.skill));
		dropStaleEchoes(getSkillId(event.skill));
		if (S.delayedStart && !S.delayedRun) {
			const s2 = getSkillId(event.skill);
			if (groupOf(s2) === groupOf(S.delayedStart.sid)) return false; // client asks again while it waits
				S.delayedStart.next.push({ name, version, event: copyEvent(event) });
				S.recordPacket('MOD', 'Skill queued behind the held skill', { skill: skillLabel(s2), held: skillLabel(S.delayedStart.sid) });
				return false;
		}
		if (S.grantFix && !S.grantFix.sent && getSkillId(event.skill) === S.grantFix.from && Date.now() < S.grantFix.until) {
			S.grantFix.sent = true;
			S.recordPacket('MOD->S', 'Release rewritten to the charge level the server granted', { from: skillLabel(S.grantFix.from), to: skillLabel(S.grantFix.to) });
			event = withSkillId(event, S.grantFix.to);
			const verdict = handleStart(name, version, event, allowRetry);
			if (verdict !== false) dispatch.toServer(name, version, event);
			return false;
		}
		const sid = getSkillId(event.skill);
		const fam = familyDef(sid);
		if (S.droppedCharge && subOf(sid) >= 10 && baseOf(sid) === S.droppedCharge.skillId && Date.now() - S.droppedCharge.at < 300) {
			S.recordPacket('MOD', 'Release of a dropped charge not sent', { skill: skillLabel(sid) });
			return false;
		}
		if (isPlayerSkill(event.skill) && skillOff(sid)) return passOff(name, version, event, sid);
		if (isPlayerSkill(event.skill) && !BLACKLIST.has(sid)) {
			const dropReason = shouldDrop(sid);
			if (dropReason) {
				S.recordPacket('MOD', 'Skill dropped', { skill: skillLabel(sid), reason: dropReason });
				return false;
			}
		}
		if (isPlayerSkill(event.skill) && S.silenceBlocks(sid)) {
			S.recordPacket('MOD', 'Sent without prediction (silenced)', { skill: skillLabel(sid) });
			return;
		}
		if (inReaction() && isPlayerSkill(event.skill)) {
			S.recordPacket('MOD', usingItem() ? 'Sent without prediction (item in use)' : 'Sent without prediction (reaction running)', { skill: skillLabel(sid) });
			return;
		}

		if (CLS.start) {
			const verdict = CLS.start(event, { sid, fam, name, version, allowRetry });
			if (verdict === 'drop') return false;
			if (verdict === 'pass') S.leftToServerAt[sid] = Date.now(); else delete S.leftToServerAt[sid];
			if (verdict === 'pass' || verdict === 'done') {
				cancelChargeAndHold(sid);
				S.lastSkill = sid; S.lastEvent = event;
				return;
			}
		}
		cancelChargeAndHold(sid);

		if (fam && fam.mode === 'passthrough') {
			S.lastSkill = sid; S.lastEvent = event;
			return;
		}
		if (fam && fam.mode === 'lockon') {
			const isCast = subOf(sid) === (fam.castSub || 10);
			S.lastSkill = sid; S.lastEvent = event;
			if (isCast && S.releaseWithoutTarget(sid)) return false;

			const castWhilePending = isCast && S.lockTrack && S.lockTrack.group === groupOf(sid) && S.lockTrack.pending.size && !S.lockTrack.confirmed.size;
			if (!isCast) { S.startLockTrack(sid); S.armLockTimeout(fam, sid); }
			else { if (castWhilePending) S.lockTrack.castId = sid; else S.lockTrack = null; S.clearLockTimeout(); }
			if (isLocked(sid) || !isPlayerSkill(event.skill)) return;

			if (predictStart(event)) lock(sid, GLOBAL_LOCK_DELAY);
			return;
		}
		S.clearLockTimeout();
		if (isLocked(sid)) return sentTwice(sid) ? false : undefined;

		const player = isPlayerSkill(event.skill) && !BLACKLIST.has(sid);
		const fo = famOpts(fam, sid);

		const running = lastRunningHere() ? S.lastSkill : realActionRunning();
		if (player && fo && fo.interruptOnly && running && !matchesAny(running, fo.interruptOnly)) {
			S.recordPacket('MOD', 'Not predicted (cannot interrupt the running skill)', { skill: skillLabel(sid), running: skillLabel(running) });
			return;
		}

		if (player && fam && running && refusedPairs.has(pairKey(running, sid))) {
			S.recordPacket('MOD', 'Not predicted (server refused it during this skill before)', { skill: skillLabel(sid), running: skillLabel(running) });
			return;
		}

		if (player && fam && fam.mode !== 'lockon') {
			const cdLeft = (S.cooldownUntil[sid] || 0) - Date.now() - estimateRtt() / 2;
			if (cdLeft > 50) {
				S.recordPacket('MOD', 'Not predicted (still on cooldown on the server)', { skill: skillLabel(sid), left: Math.round(cdLeft) });
				return;
			}
		}

		let holdMs = 0, copies = null;
		if (player && CLS.requestDelay && !S.delayedRun) {
			const d = CLS.requestDelay(sid, running, event); // ms or { wait, copies }
			copies = d && d.copies;
			holdMs = Number(copies ? d.wait : d) || 0;
		}
		const hitHold = player && fo && fo.hitFrom ? hitWait(sid, fo.hitFrom) : 0;
		holdMs = Math.max(holdMs, hitHold);
		if (player && holdMs > 0 && !S.delayedRun && CLS.showHeldWhenSent && CLS.showHeldWhenSent(sid)) {
			S.delayStart(name, version, event, sid, holdMs);
			return false;
		}
		if (player && S.heldRequests.length) holdMs = Math.max(holdMs, 1);
		const holding = holdMs > 0;
		const isRelease = fam && fam.mode === 'charge' && (fam.releaseSubs || [10, 11, 12]).includes(subOf(sid));
		const retryMode = isRelease ? (fam && fam.releaseRetry) : (fo && fo.retry !== undefined ? fo.retry : RETRY_DELAYS);
		if (player && fam && fam.mode !== 'passthrough' && (retryMode === 'confirm' || retryMode === 'track')) trackRequest(name, version, event, allowRetry && retryMode === 'confirm', holding ? holdMs : 0, !(fo && fo.silentCopy === false));
		const retry = copies || (fo && fo.retry !== undefined ? fo.retry : RETRY_DELAYS);
		if ((!holding || hitHold) && allowRetry && player && fam && !isRelease && Array.isArray(retry) && retry.length) scheduleRetries(name, version, event, holding ? retry.map(ms => ms + holdMs) : retry);
		if (!holding && allowRetry && player && isRelease && Array.isArray(fam.releaseRetry)) scheduleReleaseRetries(name, version, event, fam);

		S.prevSkill = S.lastSkill;
		S.lastSkill = sid;
		S.lastEvent = event;
		if (!player) return;
		S.lastStartReq = { name, version, event: copyEvent(event), at: Date.now() };

		if (predictStart(event)) {
			S.action.during = running || 0;
			applyLocks(fo, sid, S.action);
			if (CLS.predicted) CLS.predicted(sid, S.action, fam);
		}
		if (holding) { S.holdRequest(name, version, event, holdMs, hitHold > 0 || Boolean(copies), copies); return false; }
	}

	// family option hitFrom { <sub>: ms }: the server takes this combo hit only that long (attack speed 1.0) after it started the one
	// before. Shown at once, the request waits the last few ms
	function hitWait(sid, from) {
		const ms = Number(from[subOf(sid)]) || 0, a = S.action;
		if (!ms || !a || a.finished || a.skillId !== sid - 1) return 0;
		const rtt = S.steadyRtt(), ack = S.serverSkillAckAt[a.skillId] || 0;
		const startedAt = ack >= a.startedAt ? ack : a.startedAt + rtt;
		return Math.max(0, Math.round(startedAt - rtt + ms / (a.speed || 1) - Date.now()));
	}

	// the client sends some requests twice within a few ms (a key pressed while a lock-on ends): the second one only gets a refusal back
	function sentTwice(sid) {
		const a = S.action;
		return Boolean(a && !a.finished && a.requestId === sid && Date.now() - a.requestedAt <= 10 && S.refuseTrack && S.refuseTrack.sid === sid && S.refuseTrack.at >= a.requestedAt);
	}

	let omniTurned = null;
	// omnidirectional: turns the skill to the held W/A/S/D direction before the server sees it
	function omniTurn(event, targeted) {
		if (!DEF.OMNI || !S.config.OMNI || S.job !== JOB || !event.loc || !omni.anyKey()) return false;
		const id = getSkillId(event.skill);
		const o = DEF.OMNI[`${groupOf(id)}:${subOf(id)}`] || DEF.OMNI[groupOf(id)];
		if (!o || Boolean(o.targeted) !== targeted) return false;
		if (targeted && !o.dest) return false;
		const w = omni.angle(event.w, o.dir === 'south');
		if (o.dest) {
			event.dest = { x: event.loc.x + Math.cos(w) * o.dest, y: event.loc.y + Math.sin(w) * o.dest, z: event.loc.z };
			omniTurned = { sid: id, at: Date.now() };
		}
		event.w = w;
		S.recordPacket('MOD', 'OMNI: skill turned', { skill: skillLabel(id), w: Math.round(w * 100) / 100, dest: o.dest ? `${Math.round(event.dest.x)},${Math.round(event.dest.y)}` : '-' });
		return true;
	}
	hook('C_START_SKILL', 7, { order: -900 }, (event) => (omniTurn(event, false) ? true : undefined));
	hook('C_START_TARGETED_SKILL', 6, { order: -900 }, (event) => (omniTurn(event, true) ? true : undefined));

	hook('C_START_SKILL', 7, { order: -10 }, (event) => {
		if (!S.enabled || S.job !== JOB || !event.dest || !event.loc) return;
		const fam = familyDef(getSkillId(event.skill));
		if (!fam || !fam.flatAimConfig || !S.config[fam.flatAimConfig]) return;

		let dx = event.dest.x - event.loc.x;
		let dy = event.dest.y - event.loc.y;
		let side = Math.hypot(dx, dy);
		if (side < 50) { dx = Math.cos(event.w); dy = Math.sin(event.w); side = 1; }
		const range = fam.flatAimRange || 1000;
		const height = fam.flatAimHeight !== undefined ? fam.flatAimHeight : 25;
		event.dest = { x: event.loc.x + (dx / side) * range, y: event.loc.y + (dy / side) * range, z: event.loc.z + height };
		S.recordPacket('MOD', 'Aim flattened', { skill: skillLabel(getSkillId(event.skill)) });
		return true;
	});

	hook('C_START_SKILL', 7, (event) => {
		S.noteEndHeight(event.loc);
		return handleStart('C_START_SKILL', 7, event, true);
	});
	hook('C_START_COMBO_INSTANT_SKILL', 4, (event) => handleStart('C_START_COMBO_INSTANT_SKILL', 4, event, true));
	hook('C_START_INSTANCE_SKILL', 5, (event) => handleStart('C_START_INSTANCE_SKILL', 5, event, true));

	hook('C_START_TARGETED_SKILL', 6, (event) => {
		if (!predicting() || inReaction()) return;
		const sid = getSkillId(event.skill);
		if (S.silenceBlocks(sid)) { S.recordPacket('MOD', 'Sent without prediction (silenced)', { skill: skillLabel(sid) }); return; }
		if (skillOff(sid)) return passOff('C_START_TARGETED_SKILL', 6, event, sid);
		const t0 = Date.now();
		let verdict;
		if (CLS.targeted) {
			verdict = CLS.targeted(event, { sid, fam: familyDef(sid) });
			if (verdict === 'drop') return false;
		}
		// not predicted (pressed again at once without a cooldown): the animation of the server has to be shown, it was hidden as ours
		if (verdict !== 'done' && !(S.action && S.action.requestedAt >= t0) && isPlayerSkill(event.skill)) markUnpredicted(sid);
		else delete unpredictedAt[groupOf(sid)];
		cancelChargeAndHold(sid);
		S.lastSkill = sid;
		S.lastEvent = event;
	});

	Object.assign(S, { unpredictedAt, unpredictedExactAt, skillOff });
};

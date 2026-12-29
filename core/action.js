'use strict';
// shows a skill on the client: stages, end, end points
const { groupOf, subOf, nextActionId } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, CLS, setTimeout, clearTimeout, lastFakeFamilyAt, GATE_SNAP_TOLERANCE, isValidLoc, jauntBack, sanitizeLoc, familyDef,
		unlock, speedMult, isGlyph, knownGlyphSpeed, knownGlyphDistance, learnedSpeedFor, glyphFactor, debugChat, skillLabel
	} = S;
	Object.assign(S, {
		sendStage, sendEnd, currentLoc, snapToLimit, finishPrevious, clearActionTimers, startAction, scheduleActionEnd, predictedSubs,
		isPredictedServerSkill, dataOf, durationOf
	});

	const animSeqLearned = {};
	const animKey = (id, stage) => `${groupOf(id)}:${subOf(id)}:${stage}`;

	let animMoving = { skillId: 0, moving: false };
	function animSeqFor(skillId, stage) {
		// a glyph that changes the movement: the client animates the distance from animSeq, without it the full normal distance
		if (S.config.AUTO_GLYPH_SYNC && stage === 0) {
			for (const [crest, eff] of Object.entries(DEF.GLYPHS || {})) {
				if (!eff.animSeq || !(eff.groups || []).includes(groupOf(skillId)) || (eff.subs && !eff.subs.includes(subOf(skillId))) || !isGlyph(Number(crest))) continue;
				return eff.animSeq.map(x => Object.assign({}, x));
			}
		}
		const fam = familyDef(skillId);
		if (!fam || !fam.animSeq) return [];
		if (animMoving.moving && animMoving.skillId === skillId) return [];
		const seq = animSeqLearned[animKey(skillId, stage)] || (DEF.ANIM_SEQ || {})[animKey(skillId, stage)] || [];
		return seq.map(x => Object.assign({}, x));
	}
	function sendStage(skillId, stage, speed, loc, w, newId = true, moving = false, effectScale = 1.0, projectileSpeed = undefined) {
		if (newId || !S.action) S.atkidBase = nextActionId();
		const id = newId || !S.action ? S.atkidBase : S.action.id;
		S.currentClientActionId = id;
		lastFakeFamilyAt[groupOf(skillId)] = Date.now();
		loc = sanitizeLoc(loc, `stage ${skillId}`);
		dispatch.toClient('S_ACTION_STAGE', 9, Object.assign({
			gameId: S.cid, loc: { x: loc.x, y: loc.y, z: loc.z }, w, templateId: S.model, skill: skillId,
			stage, speed, id, effectScale: Number(effectScale) || 1.0, moving: Boolean(moving), animSeq: animSeqFor(skillId, stage)
		}, projectileSpeed ? { projectileSpeed } : {}));
		S.recordPacket('MOD->C', 'S_ACTION_STAGE', { skill: skillLabel(skillId), stage, speed: Number(speed).toFixed(3), id });
		return id;
	}

	// DTmaik
	function sendEnd(skillId, type, loc, w, id) {
		if (id === undefined || id !== S.currentClientActionId) {
			S.recordPacket('MOD->C', 'S_ACTION_END [DISCARDED: stale ID]', { skill: skillLabel(skillId), type, id, current: S.currentClientActionId });
			return false;
		}
		S.currentClientActionId = null;
		loc = sanitizeLoc(loc, `end ${skillId}`);
		S.openEnd = S.predictedEnd[skillId] = { loc: { x: loc.x, y: loc.y, z: loc.z }, at: Date.now(), seq: S.atkidBase };
		dispatch.toClient('S_ACTION_END', 5, {
			gameId: S.cid, loc: { x: loc.x, y: loc.y, z: loc.z }, w, templateId: S.model, skill: skillId, type, id
		});
		S.recordPacket('MOD->C', 'S_ACTION_END', { skill: skillLabel(skillId), type, id, loc: S.fmtLoc(loc) });
		return true;
	}

	function currentLoc(fallback) {
		return { x: S.xloc !== undefined ? S.xloc : fallback.x, y: S.yloc !== undefined ? S.yloc : fallback.y, z: S.zloc !== undefined ? S.zloc : fallback.z };
	}

	// Soaria
	// the server stopped a moving skill earlier (gate, wall): put the character back to that point
	function snapToLimit(a) {
		if (!a || !a.limitEnd) return null;
		const end = a.limitEnd;
		const own = S.realClientLoc; // reported during this skill
		// a target stopped you before that point (boss next to an invisible wall): you stay there, the server takes your position
		if (own && Math.hypot(own.x - a.start.x, own.y - a.start.y) <= Math.hypot(end.x - a.start.x, end.y - a.start.y) + 5) return { x: own.x, y: own.y, z: own.z };
		const now = own || currentLoc(a.start);
		if (Math.hypot(now.x - end.x, now.y - end.y) > GATE_SNAP_TOLERANCE) {
			S.recordPacket('MOD->C', 'S_INSTANT_MOVE [GATE: back to the point the server allows]', { skill: skillLabel(a.skillId), off: Math.round(Math.hypot(now.x - end.x, now.y - end.y)) });
			debugChat(`Gate: ${skillLabel(a.skillId)} stopped by the server - moved back ${Math.round(Math.hypot(now.x - end.x, now.y - end.y))} units`);
			dispatch.toClient('S_INSTANT_MOVE', 3, { gameId: S.cid, loc: { x: end.x, y: end.y, z: end.z }, w: a.w });
		}
		S.xloc = end.x; S.yloc = end.y; S.zloc = end.z;
		S.realClientLoc = { x: end.x, y: end.y, z: end.z };
		return { x: end.x, y: end.y, z: end.z };
	}
	const endLocOf = (a) => snapToLimit(a) || currentLoc(a.start);

	// walk: a skill you can walk in the whole time, the later stages and the end have the direction you face then, not the one of the start
	const facing = (a) => (a.walk && S.wloc !== undefined ? S.wloc : a.w);

	// ends our running animation when the next skill starts; the client's own position is the end point
	function finishPrevious(nextSkillId, type, nextLoc) {
		if (!S.action || S.action.finished) return;
		clearActionTimers(S.action);
		S.action.finished = true;
		S.action.endAt = Date.now();
		if (type === null) return;
		const sameFamily = groupOf(S.action.skillId) === groupOf(nextSkillId);
		const loc = (!S.action.limitEnd && isValidLoc(nextLoc)) ? { x: nextLoc.x, y: nextLoc.y, z: nextLoc.z } : endLocOf(S.action);
		sendEnd(S.action.skillId, type !== undefined ? type : (sameFamily ? 6 : 4), loc, S.action.w, S.action.id);
	}

	function clearActionTimers(a) {
		if (!a) return;
		(a.timers || []).forEach(clearTimeout);
		a.timers = [];
		clearTimeout(a.endTimer);
		a.endTimer = null;
	}

	// shows a skill at once: stage 0 now, later stages and the end on timers at the predicted speed
	function startAction(event, skillId, opts) {
		if (subOf(skillId) >= 30 && !S.skillExists(skillId) && S.skillExists(skillId - 30)) {
			S.recordPacket('MOD', 'Chain ID not in the game data: shown as the normal skill', { skill: skillLabel(skillId) });
			skillId -= 30;
		}
		finishPrevious(skillId, opts.prevEndType, event.loc);

		// fixedSpeed 'shown': the stage names speed 1, but the server runs through the skill with the attack speed
		const shownFixed = opts.fixedSpeed === 'shown', fixed = Boolean(opts.fixedSpeed) && !shownFixed;
		const clsSpeed = (!fixed && CLS.skillSpeed) ? (Number(CLS.skillSpeed(skillId)) || 1) : 1;
		const baseSpeed = (fixed ? 1 : S.aspd * speedMult() * clsSpeed) * knownGlyphSpeed(skillId);
		const speed = baseSpeed * learnedSpeedFor(skillId);

		const factor = glyphFactor(skillId) * (CLS.durationFactor ? (Number(CLS.durationFactor(skillId)) || 1) : 1);
		const start = sanitizeLoc({ x: event.loc.x, y: event.loc.y, z: event.loc.z }, `start ${skillId}`);
		const w = event.w;
		S.xloc = start.x; S.yloc = start.y; S.zloc = start.z; S.wloc = w;
		S.actionLocUpdated = false;
		S.realClientLoc = null;

		animMoving = { skillId, moving: Boolean(event.moving) };
		const id = sendStage(skillId, 0, shownFixed ? 1 : speed, start, w, true, opts.moving, opts.effectScale);
		// the same group again shortly after: the next server stage may still answer the older request, so it is no ping sample
		const rttUnsure = Boolean(S.action && groupOf(S.action.skillId) === groupOf(skillId) && Date.now() - S.action.requestedAt < 1000);
		const a = {
			skillId, id, start, w, speed, baseSpeed, finished: false, timers: [], endTimer: null, rttUnsure,
			requestedAt: Date.now(), startedAt: Date.now(), dest: null, requestId: opts.requestId || skillId,
			normDuration: opts.duration * factor, endType: opts.endType || 0, onEnd: opts.onEnd, endLoc: opts.endLoc,
			fixedSpeed: Boolean(opts.fixedSpeed), shownFixed, walk: Boolean(opts.walk)
		};
		S.action = a;

		const dist = (opts.distance || 0) * knownGlyphDistance(skillId);
		if (opts.dest) a.dest = { x: opts.dest.x, y: opts.dest.y, z: opts.dest.z };
		else if (dist) a.dest = { x: start.x + Math.cos(w) * dist, y: start.y + Math.sin(w) * dist, z: start.z };

		for (const st of (opts.stages || [])) {
			a.timers.push(setTimeout(() => {
				if (S.action !== a || a.finished) return;
				sendStage(skillId, st.stage, shownFixed ? 1 : a.speed, opts.stageLoc ? opts.stageLoc(st.stage, start, w) : currentLoc(start), facing(a), false, a.walk ? S.isClientRunning() : opts.moving, opts.effectScale);
				S.currentClientActionId = a.id;
				if (opts.onStage) opts.onStage(st.stage, a);
			}, st.at * factor / speed));
		}

		const ms = Math.max(50, a.normDuration / speed);
		scheduleActionEnd(a, ms);

		// no confirmation from the server in time: end the animation instead of leaving a ghost
		if (S.config.GHOST_FIX) {
			const timeout = Math.max(300, Number(S.config.GHOST_TIMEOUT) || 1000);
			if (timeout < ms) {
				a.timers.push(setTimeout(() => {
					if (S.action !== a || a.finished) return;
					if (S.serverStartedSince(skillId, a.requestedAt)) return;
					a.finished = true;
					clearActionTimers(a);
					unlock(skillId);
					S.recordPacket('MOD', 'GHOST PROTECTION: server did not confirm', { skill: skillLabel(skillId) });
					sendEnd(skillId, 2, a.jauntStart ? jauntBack(a) : currentLoc(start), w, a.id);
					if (S.lastSkill === skillId) S.lastSkill = 0;
				}, timeout));
			}
		}
		return a;
	}

	function scheduleActionEnd(a, ms) {
		clearTimeout(a.endTimer);
		a.endAt = a.startedAt + ms;
		a.endTimer = setTimeout(() => {
			if (S.action !== a || a.finished || S.lastSkill === 1) return;
			// refused and never started (short skills end before the refusal check): end where the server keeps us
			if (a.rejectPending && !S.serverStartedSince(a.rejectSid, a.requestedAt)) { S.endRejected(a, a.rejectSid); return; }
			a.finished = true;
			clearActionTimers(a);
			const end = a.limitEnd ? snapToLimit(a) : ((a.endLoc && a.endLoc()) || ((S.actionLocUpdated || !a.dest) ? currentLoc(a.start) : a.dest));
			S.xloc = end.x; S.yloc = end.y; S.zloc = end.z;
			sendEnd(a.skillId, a.endType, end, facing(a), a.id);
			if (a.onEnd) a.onEnd();
		}, Math.max(0, a.endAt - Date.now()));
	}

	function predictedSubs(fam) {
		const extra = Object.keys(fam.extraSubs || {}).map(Number).concat(fam.serverSubs || []);
		const chainSubs = (fam.chains || []).map(c => c.sub);
		switch (fam.mode) {
			case 'simple': return (fam.subs || [0]).concat(chainSubs, extra);
			case 'combo': return (fam.subs || [0, 1, 2, 3]).concat(chainSubs, extra);
			case 'stages': return (fam.subs || [0]).concat(extra);
			case 'jaunt': return fam.subs || [0];
			case 'charge': return (fam.subs || [0]).concat(fam.releaseSubs || [10, 11, 12], extra);
			case 'hold': return (fam.subs || [0]).concat(fam.releaseSub === null ? [] : [fam.releaseSub || 11], extra);
			case 'chain': return [fam.chainSub || 30];
			case 'lockon': return (S.config.PREDICT_LOCKON && fam.predictCast !== false) ? [fam.castSub || 10] : [];
			case 'custom': return (fam.subs || [0]).concat(extra);
			default: return [];
		}
	}
	// Abdull
	function isPredictedServerSkill(id) {
		const fam = familyDef(id);
		return Boolean(fam && predictedSubs(fam).includes(subOf(id)));
	}

	function dataOf(fam, sub) {
		if (!fam) return null;
		if (fam.keys && fam.keys[sub] !== undefined) return S.skills[fam.keys[sub]] || null;
		const own = fam.byRank && fam.byRank[fam.rank], data = S.skills[fam.key] || null;
		return own && data ? Object.assign({}, data, own) : data;
	}
	function durationOf(fam, sub, data = dataOf(fam, sub)) {
		if (!data) return 0;
		if (Array.isArray(data.durations)) return data.durations[Math.min(sub, data.durations.length - 1)];
		if (Array.isArray(data.stages)) return data.stages.reduce((s, x) => s + x, 0);
		return data.duration;
	}

	Object.assign(S, { animSeqLearned, animKey, endLocOf });
};

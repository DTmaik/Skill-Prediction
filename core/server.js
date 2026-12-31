'use strict';
// the server starts or ends a skill: compare with what is shown
const { getSkillId, groupOf, isPlayerSkill, FAKE_FAMILY_WINDOW, subOf } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, hook, CLS, lastFakeFamilyAt, serverAckAt, passthroughIds, reactionIds, serverStageAt, isValidLoc, noteRealLoc,
		isClientMoving, predicting, familyDef, unlock, skillLabel, animSeqLearned, animKey, sendEnd, currentLoc, endLocOf,
		clearActionTimers, isPredictedServerSkill, dataOf, predictedEnd, noteRtt, refusedPairs, confirmRequest, serverSkillAckAt,
		unpredictedAt, unpredictedExactAt, resetCharge, resendPressAfterServerEnd, chargeServerStage, serverActions, aspdFromServer,
		serverSpeedCheck, measureServerEnd, ITEM_ACTION_MAX_MS
	} = S;

	// fixedSpeed 'shown': the stage names 1, the skill runs with the attack speed
	function realSpeed(event, sid) {
		const shown = (S.famOpts(familyDef(sid), sid) || {}).fixedSpeed === 'shown' || (S.action && S.action.skillId === sid && S.action.shownFixed);
		return shown ? S.aspd * S.speedMult() : event.speed;
	}

	hook('S_ACTION_STAGE', 9, (event) => {
		if (!S.enabled || event.gameId !== S.cid) return;
		const sid = getSkillId(event.skill);
		serverAckAt[groupOf(sid)] = Date.now();
		serverSkillAckAt[sid] = Date.now();
		if (!event.stage) S.noteSilenceServerStart(sid);
		confirmRequest(sid);
		if (S.action && S.action.jauntMove && !S.action.finished && groupOf(sid) === groupOf(S.action.skillId)) {
			const move = S.action.jauntMove;
			S.action.jauntMove = null;
			move();
		}
		if (event.stage === 0 && S.lastServerEnd && Date.now() - S.lastServerEnd.at < 50 && (S.lastServerEnd.type === 4 || S.lastServerEnd.type === 6) &&
			S.lastServerEnd.group !== groupOf(sid) && refusedPairs.delete(`${S.lastServerEnd.group}>${groupOf(sid)}`)) {
			S.recordPacket('MOD', 'LEARNED: the server lets this skill interrupt again', { skill: skillLabel(sid) });
		}
		// at: its latest stage, start: its first one
		if (isPlayerSkill(event.skill)) { S.serverActive = { id: sid, actionId: event.id, at: Date.now(), start: serverStageAt.get(event.id) || Date.now(), speed: realSpeed(event, sid) }; S.reaction = null; S.resendReport(); }
		if (Array.isArray(event.animSeq) && event.animSeq.length && (familyDef(sid) || {}).animSeq) {
			animSeqLearned[animKey(sid, event.stage)] = event.animSeq.map(x => ({ duration: x.duration, xyRate: x.xyRate, zRate: x.zRate, distance: x.distance }));
		}
		if (isPlayerSkill(event.skill)) S.itemAction = null;
		else if (!event.stage && sid >= 1000000 && (event.skill.type === undefined || event.skill.type === 1) && !reactionIds.has(event.id)) {
			S.itemAction = { id: event.id, skillId: sid, until: Date.now() + ITEM_ACTION_MAX_MS };
		}
		if (!serverStageAt.has(event.id)) {
			serverStageAt.set(event.id, Date.now());
			if (serverStageAt.size > 100) serverStageAt.delete(serverStageAt.keys().next().value);
		}

		if (event.stage === 0 || !serverActions[event.id]) {
			serverActions[event.id] = { id: sid, start: Date.now(), speed: Number(realSpeed(event, sid)) || 1, loc: Object.assign({}, event.loc), w: event.w, stages: [0] };
			const ids = Object.keys(serverActions);
			if (ids.length > 50) delete serverActions[ids[0]];
		} else {
			serverActions[event.id].stages.push(Date.now() - serverActions[event.id].start);
		}
		if (!predicting()) return;
		if (event.stage === 0) S.checkBlockRestart(sid);
		if (CLS.serverStage) {
			const verdict = CLS.serverStage(event, sid);
			if (verdict === false) return false;
		}

		if (S.charge && S.charge.skillId === sid && !S.charge.released) {
			chargeServerStage(event);
			return false;
		}

		if (!isPlayerSkill(event.skill)) {
			S.lastSkill = 1;
			if (S.action) { clearActionTimers(S.action); S.action.finished = true; }
			resetCharge();
			S.hold = null;
			S.currentClientActionId = event.id;
			return;
		}

		if (passthroughIds.has(event.id)) {
			S.currentClientActionId = event.id;
			return useClientLocForPassthrough(event) ? true : undefined;
		}
		if (isPredictedServerSkill(sid)) {
			const ua = unpredictedAt[groupOf(sid)] || 0;
			const sentUnpredicted = Date.now() - ua < 1500 && (lastFakeFamilyAt[groupOf(sid)] || 0) < ua &&
				(!(S.action && !S.action.finished && groupOf(S.action.skillId) === groupOf(sid)) || Date.now() - (unpredictedExactAt[sid] || 0) < 1500);
			if (sentUnpredicted && event.stage === 0) delete unpredictedExactAt[sid];
			if (sentUnpredicted && event.stage === 0) delete unpredictedAt[groupOf(sid)];
			if (sentUnpredicted || Date.now() - (lastFakeFamilyAt[groupOf(sid)] || 0) > FAKE_FAMILY_WINDOW) {
				passthroughIds.add(event.id);
				if (S.action && !S.action.finished) { clearActionTimers(S.action); S.action.finished = true; }
				S.currentClientActionId = event.id;
				S.recordPacket('S->C', 'S_ACTION_STAGE [PASSED THROUGH: not predicted]', { skill: skillLabel(sid) });
				return useClientLocForPassthrough(event) ? true : undefined;
			}
			if ((serverStageAt.get(event.id) || 0) >= (S.action ? S.action.requestedAt : Infinity)) { aspdFromServer(event, sid); serverSpeedCheck(event, sid); }
			if (event.stage === 0 && S.action && S.action.skillId === sid && !S.action.rttNoted) { S.action.rttNoted = true; if (!S.action.rttUnsure) noteRtt(Date.now() - S.action.requestedAt); }
			S.checkServerDistance(event, sid);
			return false;
		}

		if (S.action && !S.action.finished) { clearActionTimers(S.action); S.action.finished = true; }
		S.currentClientActionId = event.id;

		const fam = familyDef(sid);
		if (fam && fam.mode === 'lockon' && subOf(sid) !== (fam.castSub || 10) && event.stage === 0) {
			S.lockonPrep = { group: groupOf(sid), id: event.id, skillId: sid, loc: Object.assign({}, event.loc), w: event.w };
			if (S.lockTimeout && S.lockTimeout.group === groupOf(sid) && S.lockTimeout.serverId === null) S.lockTimeout.serverId = event.id;
		}
		if (useClientLocForPassthrough(event)) return true;
	});

	function useClientLocForPassthrough(event) {
		if (!S.realLoc || !isClientMoving() || !isPlayerSkill(event.skill)) return false;
		const d = Math.hypot(event.loc.x - S.realLoc.x, event.loc.y - S.realLoc.y);
		if (d > 300 || Math.abs(event.loc.z - S.realLoc.z) > 100) return false;
		event.loc = { x: S.realLoc.x, y: S.realLoc.y, z: S.realLoc.z };
		return true;
	}

	const DESYNC_Z_LIMIT = DEF.DESYNC_Z_LIMIT || 100;
	const DESYNC_XY_LIMIT = 220;
	function checkEndDesync(event, sid) {
		if (!DEF.END_DESYNC_FIX) return;
		const p = predictedEnd[sid];
		if (!p || Date.now() - p.at > 2000 || !isValidLoc(event.loc)) return;
		delete predictedEnd[sid];
		const dz = Math.abs(event.loc.z - p.loc.z);
		const dxy = Math.hypot(event.loc.x - p.loc.x, event.loc.y - p.loc.y);
		const idle = S.atkidBase === p.seq && !(S.action && !S.action.finished);
		const fam = familyDef(sid);
		const data = dataOf(fam, subOf(sid));
		const moving = Boolean(data && data.distance);
		if (dz > DESYNC_Z_LIMIT || (idle && moving && !isClientMoving() && dxy > DESYNC_XY_LIMIT)) {
			S.recordPacket('MOD->C', 'S_INSTANT_MOVE (end position corrected)', { skill: skillLabel(sid), dxy: Math.round(dxy), dz: Math.round(dz) });
			dispatch.toClient('S_INSTANT_MOVE', 3, { gameId: S.cid, loc: { x: event.loc.x, y: event.loc.y, z: event.loc.z }, w: event.w });
			noteRealLoc(event.loc);
			S.xloc = event.loc.x; S.yloc = event.loc.y; S.zloc = event.loc.z;
		}
	}

	hook('S_ACTION_END', 5, (event) => {
		if (!S.enabled || event.gameId !== S.cid) return;
		measureServerEnd(event);
		if (S.lockTimeout && event.id === S.lockTimeout.serverId) S.clearLockTimeout();
		if (S.serverActive && S.serverActive.actionId === event.id) S.serverActive = null;
		if (S.itemAction && S.itemAction.id === event.id) S.itemAction = null;
		if (isPlayerSkill(event.skill)) S.lastServerEnd = { group: groupOf(getSkillId(event.skill)), type: event.type, at: Date.now() };
		if (S.reaction && (event.id === S.reaction.id || !isPlayerSkill(event.skill))) S.reaction = null;
		if (!predicting()) return;
		const sid = getSkillId(event.skill);
		resendPressAfterServerEnd(sid);
		if (CLS.serverEnd) {
			const verdict = CLS.serverEnd(event, sid);
			if (verdict === false) return false;
		}

		if (S.hold && S.hold.skillId === sid && event.type !== (familyDef(sid) || {}).releaseEndType && event.type !== 11) {
			const h = S.hold;
			S.hold = null;
			if (S.action === h.action && !h.action.finished) {
				clearActionTimers(h.action);
				h.action.finished = true;
				sendEnd(sid, event.type, event.loc, event.w, h.action.id);
			}
			return false;
		}
		// a release end while the key is still held answers an older press (Lancer: tapped, then pressed and held again right after)
		if (S.hold && S.hold.skillId === sid && S.action === S.hold.action && !S.action.finished && event.type === (familyDef(sid) || {}).releaseEndType) {
			S.recordPacket('S->C', 'S_ACTION_END [BLOCKED: release of an older press, key still held]', { skill: skillLabel(sid), type: event.type });
			return false;
		}

		if (passthroughIds.has(event.id)) passthroughIds.delete(event.id);
		if (event.id === S.currentClientActionId) {
			S.currentClientActionId = null;
			return useClientLocForPassthrough(event) ? true : undefined;
		}

		const serverStart = serverStageAt.get(event.id) || 0;
		serverStageAt.delete(event.id);

		const restartedLockon = event.type === 35 && (familyDef(sid) || {}).mode === 'lockon';
		const stillCharging = Boolean(S.action && S.action.isCharge && S.charge && S.charge.skillId === sid && !S.charge.released);
		if (S.action && !S.action.finished && S.action.skillId === sid && !restartedLockon && !stillCharging && serverStart >= S.action.requestedAt) {
			const a = S.action;
			a.finished = true;
			clearActionTimers(a);
			if (a.isCharge && S.charge && S.charge.skillId === sid) resetCharge();
			S.recordPacket('S->C', 'S_ACTION_END [MIRRORED: server ended earlier]', { skill: skillLabel(sid), type: event.type });

			if (event.type !== 0) unlock(a.requestId || a.skillId);
			else { // the skills locked while it plays are free now, not only at the end we had planned
				const end = a.startedAt + a.normDuration / a.speed;
				S.unlockEnding(end - 5, end + 5);
			}

			const endLoc = a.isCharge ? (S.realLoc || currentLoc(a.start))
				: (a.dest && !S.actionLocUpdated && !a.limitEnd && isValidLoc(event.loc)) ? { x: event.loc.x, y: event.loc.y, z: event.loc.z } : endLocOf(a);
			if (endLoc === event.loc || (a.dest && !S.actionLocUpdated && !a.limitEnd)) { S.xloc = endLoc.x; S.yloc = endLoc.y; S.zloc = endLoc.z; }
			sendEnd(sid, event.type, endLoc, a.walk && S.wloc !== undefined ? S.wloc : a.w, a.id);
			return false;
		}
		if (isPredictedServerSkill(sid)) checkEndDesync(event, sid);

		if (!isPlayerSkill(event.skill) && !(S.action && !S.action.finished)) {
			if (S.currentClientActionId === null || reactionIds.has(event.id)) {
				reactionIds.delete(event.id);
				return;
			}
		}

		S.recordPacket('S->C', 'S_ACTION_END [BLOCKED: client plays another action]', { skill: skillLabel(sid), type: event.type });
		return false;
	});
};

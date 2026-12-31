'use strict';
// move cancels held back until the skill did its job
const { groupOf, getSkillId } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, hook, setTimeout, reactionIds, REACTION_MAX_MS, predicting, copyEvent, tryHookMain, skillLabel, clearActionTimers,
		resetCharge, dropDelayedStart
	} = S;
	Object.assign(S, { armCancelGuard, skillFired });

	hook('S_EACH_SKILL_RESULT', 13, (event) => {
		if (S.enabled && event.source === S.cid) skillFired(groupOf(getSkillId(event.skill)), 'skill result');
		if (!S.enabled || event.target !== S.cid) return;
		if (event.reaction && event.reaction.enable) {
			S.lastSkill = 1;
			S.itemAction = null;
			resetCharge();
			S.hold = null;
			dropDelayedStart();
			if (S.action && !S.action.finished) { clearActionTimers(S.action); S.action.finished = true; }
			const rid = event.reaction.id;
			if (rid !== undefined && rid !== null && rid !== 0) {
				S.currentClientActionId = rid;
				reactionIds.add(rid);
				if (reactionIds.size > 50) reactionIds.delete(reactionIds.values().next().value);
			} else {
				S.currentClientActionId = null;
			}
			S.reaction = { id: rid, until: Date.now() + REACTION_MAX_MS };
			S.recordPacket('S->C', 'REACTION (prediction stopped)', { skill: getSkillId(event.reaction.skill), id: rid });
		}
	});

	// cancelled right after the key press: no more copies of the start request, else the server starts the skill again
	S.cancelledStart = null;
	function stopStartCopies(a) {
		if (a.isCharge || a.isHold) return;
		const sid = a.requestId || a.skillId;
		S.cancelledStart = { sid, at: Date.now() };
		if (S.req && S.req.sid === sid) S.req.copy = null;
		const started = () => S.serverStartedSince(sid, a.requestedAt);
		if (a.cancelCheck || started()) return;
		// the server ignored the request: nothing runs there and no end will come, ours ends when its answer would have been here
		a.cancelCheck = true;
		a.timers.push(setTimeout(() => {
			if (S.action !== a || a.finished || started()) return;
			a.finished = true;
			clearActionTimers(a);
			S.unlock(sid);
			S.recordPacket('MOD', 'Cancelled before the server started it: ended', { skill: skillLabel(a.skillId) });
			S.sendEnd(a.skillId, 2, S.currentLoc(a.start), a.w, a.id);
			if (S.lastSkill === sid) S.lastSkill = 0;
		}, S.estimateRtt() + 80));
	}

	function sendMoveCancel(a, cancelEvent, sendNow) {
		stopStartCopies(a);
		const copy = copyEvent(cancelEvent);
		// the server only knows the variant it plays (see serverVariant)
		const send = () => {
			const variant = S.serverVariant(a.skillId);
			dispatch.toServer('C_CANCEL_SKILL', 3, variant === a.skillId ? copy : Object.assign({}, copy, { skill: variant }));
		};
		if (sendNow) send();

		if (a.cancelRepeats) return;
		a.cancelRepeats = true;
		(DEF.CANCEL_RETRY_DELAYS || [40, 90, 150, 220]).forEach(delay => setTimeout(() => {
			if (S.action !== a || a.finished) return;
			send();
		}, delay));
	}

	hook('C_CANCEL_SKILL', 3, (event) => {
		if (S.itemAction && getSkillId(event.skill) === S.itemAction.skillId) S.itemAction = null; // gets to the server before the next skill
		if (!predicting() || event.type !== 2 || !S.action || S.action.finished) return;
		const sid = getSkillId(event.skill);
		if (sid !== S.action.skillId) return;
		const a = S.action;

		if (cancelGuard && cancelGuard.action === a && !cancelGuard.fired) {
			if (!cancelGuard.pending) S.recordPacket('MOD', 'Move cancel held back until the skill fired', { skill: skillLabel(sid) });
			cancelGuard.pending = copyEvent(event);
			return false;
		}
		sendMoveCancel(a, event, false);
		const variant = S.serverVariant(sid);
		if (variant !== sid) { event.skill = variant; return true; }
	});

	let cancelGuard = null;
	function armCancelGuard(fam, a) {
		cancelGuard = (fam && fam.cancelGuardConfig && S.config[fam.cancelGuardConfig] && a) ? { action: a, group: groupOf(a.skillId), fired: false, pending: null } : null;
	}
	function skillFired(group, via) {
		const g = cancelGuard;
		if (!g || g.fired || g.group !== group) return;
		g.fired = true;
		if (!g.pending) return;
		const a = g.action;
		if (S.action !== a || a.finished) return;

		S.recordPacket('MOD', 'Skill fired - held move cancel sent now', { skill: skillLabel(a.skillId), via });
		sendMoveCancel(a, g.pending, true);
	}
	tryHookMain('S_START_USER_PROJECTILE', 9, (event) => {
		if (S.enabled && event.gameId === S.cid) skillFired(groupOf(getSkillId(event.skill)), 'projectile');
	});
};

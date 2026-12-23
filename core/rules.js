'use strict';
// chains, locks and what may interrupt what
const { groupOf, subOf } = require('./util');

module.exports = (S) => {
	const { GLOBAL_LOCK_DELAY, CLS, serverStageAt, familyDef, lock, unlock, unlockAll, matchesAny, skillLabel, dataOf, estimateRtt } = S;
	Object.assign(S, { lastStillRunning, chainSource, resolveTarget, applyLocks, shouldDrop, stageOffsets });

	S.serverActive = null;
	const serverSkillAckAt = {};

	S.prevSkill = 0;
	function lastStillRunning(id = S.lastSkill) {
		if (!id || id === 1) return false;
		if (S.action && !S.action.finished && S.action.requestId === id) return true;
		return Boolean(S.serverActive && groupOf(S.serverActive.id) === groupOf(id) && Date.now() - S.serverActive.at < 4000);
	}

	function chainSource(fam) {
		// the class may know better: the server does the chain anyway (Berserker: Raze while Axe Counter is ready)
		// false: the server plays the normal skill even after a chain source
		const forced = CLS.forcedChain ? CLS.forcedChain(fam) : null;
		if (forced === false) return null;
		if (forced) return forced;
		for (const ch of (fam.chains || [])) {
			if (matchesAny(S.prevSkill, ch.from) && sourceStillRunning(S.prevSkill)) return ch;
		}
		return null;
	}
	function sourceStillRunning(id) {
		if (!id || id === 1) return false;
		const a = S.action;
		if (!a || a.requestId !== id) return false;
		if (!a.finished) return true;
		if (!S.serverActive || groupOf(S.serverActive.id) !== groupOf(id) || !a.speed) return false;
		const seen = serverStageAt.get(S.serverActive.actionId) || S.serverActive.at;

		return Date.now() < seen + a.normDuration / a.speed - estimateRtt() - 50;
	}

	function resolveTarget(sid, offset) {
		if (CLS.resolveId) return CLS.resolveId(sid, offset);
		return sid + offset;
	}

	function applyLocks(fam, sid, a) {
		const actionMs = a ? a.normDuration / a.speed : 0;
		const msOf = (v, l) => {
			if (v === 'duration') return actionMs + (l.extra || 0) / (l.fixed ? 1 : S.aspd);
			if (typeof v === 'string' && skillDataValue(sid, v) !== undefined) return (skillDataValue(sid, v) + (l.extra || 0)) / (l.fixed ? 1 : S.aspd);
			return Number(v) || 0;
		};
		if (fam.unlockAll) unlockAll();
		for (const k of (fam.unlocks || [])) unlock(k);
		for (const l of (fam.locks || [])) lock(l.skill, msOf(l.ms, l));
		const self = fam.selfLock !== undefined ? fam.selfLock : GLOBAL_LOCK_DELAY;
		if (self) lock(sid, self === 'duration' ? actionMs : self);
	}
	function skillDataValue(sid, prop) {
		const data = dataOf(familyDef(sid), subOf(sid));
		return data && typeof data[prop] === 'number' ? data[prop] : undefined;
	}

	function shouldDrop(sid) {
		const g = groupOf(sid);
		const hf = familyDef(sid);
		const isHold = Boolean(hf && hf.mode === 'hold');
		if (S.action && !S.action.finished && !S.action.isCharge) {
			const af = familyDef(S.action.skillId);
			const ao = S.famOpts(af, S.action.skillId);
			if (ao && ao.cancelOnlyBy && g !== groupOf(S.action.skillId) && !matchesAny(sid, ao.cancelOnlyBy)) return 'cannot interrupt ' + skillLabel(S.action.skillId);
		}
		if (S.charge && !S.charge.released && !isHold && g !== groupOf(S.charge.skillId)) {
			const cf = familyDef(S.charge.skillId);
			if (cf && cf.dropWhileCharging) return 'charging ' + skillLabel(S.charge.skillId);
		}
		return null;
	}

	// DTmaik
	function stageOffsets(data) {
		const out = [];
		let acc = 0;
		(data.stages || []).forEach((d, i) => {
			if (i > 0) out.push({ at: acc, stage: i });
			acc += d;
		});
		return out;
	}

	Object.assign(S, { serverSkillAckAt });
};

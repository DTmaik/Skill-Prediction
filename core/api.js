'use strict';
// what the class files get, and the instance index.js works with
const { ruleReader } = require('../clients');
const fs = require('fs');
const { getSkillId, isPlayerSkill, groupOf, subOf, baseOf } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, CLIENT, GLOBAL_LOCK_DELAY, hooks, hook, CLS, timers, setTimeout, clearTimeout, JOB, saveConfig, loadFiles,
		disabSkill, serverAckAt, inReaction, activeAbnormals, predicting, familyDef, isLocked, lock, unlock, unlockAll, matchesAny,
		copyEvent, withSkillId, isGlyph, learnedSpeed, glyphFactors, debugChat, sendChat, formatState, tryHookMain, skillLabel, sendStage,
		sendEnd, currentLoc, finishPrevious, clearActionTimers, startAction, scheduleActionEnd, dataOf, durationOf, sendRetry,
		scheduleRetries, estimateRtt, lastRunningHere, trackRequest, scheduleReleaseRetries, serverSkillAckAt, lastStillRunning,
		chainSource, resolveTarget, applyLocks, predictChargeRelease, cancelChargeAndHold, markUnpredicted, handleStart, resetCharge,
		startCharge, startHold, forwardedPress, handlePress, holdRequest, exactTimeout, afterEnd, LEARNED_TARGETS_PATH, cooldownUntil, toPlayer, skillExists,
		handleCommand, recordPacket
	} = S;

	const api = {
		rule: ruleReader(CLIENT, DEF.CMD), // rule('name', value on P31): see clients/index.js
		laterPatch: Boolean(CLIENT.laterPatch), // see clients/index.js
		chainFrom: (group, list) => ((CLIENT.chains || {})[DEF.CMD] || {})[group] || list, // chain sources of a skill group on this client
		hook, tryHook: tryHookMain, setTimeout, clearTimeout,
		get config() { return S.config; },
		get skills() { return S.skills; },
		saveConfig, sendChat, debugChat, recordPacket, skillLabel, formatState,
		predicting, inReaction, holdRequest, exactTimeout, afterEnd, serverLengthRange: (sid, ours) => S.serverLengthRange(sid, ours), markUnpredicted, skillExists, enabled: () => S.enabled, cid: () => S.cid, model: () => S.model, aspd: () => S.aspd,
		action: () => S.action, lastSkill: () => S.lastSkill, lastEvent: () => S.lastEvent,
		setLastSkill: (id, ev) => { S.lastSkill = id; if (ev) S.lastEvent = ev; },
		charge: () => S.charge, hold: () => S.hold,
		isGlyph, hasAbnormal: (id) => activeAbnormals.has(Number(id)),
		startAction, finishPrevious, scheduleActionEnd, clearActionTimers, sendStage, sendEnd, applyLocks,

		releaseHold: () => {
			if (!S.hold) return;
			const h = S.hold;
			S.hold = null;
			if (S.action !== h.action || h.action.finished) return;
			clearActionTimers(h.action);
			h.action.finished = true;
			sendEnd(h.skillId, (familyDef(h.skillId) || {}).releaseEndType || 11, currentLoc(h.action.start), h.action.w, h.action.id);
		},
		lock, unlock, unlockAll, isLocked, sendRetry, scheduleRetries, copyEvent, withSkillId,
		currentLoc, realLoc: () => S.realLoc, startCharge, startHold, resetCharge, cancelChargeAndHold,
		predictChargeRelease, scheduleReleaseRetries, dispatch, trackRequest, estimateRtt,

		holdRetries: (group) => { if (S.req && S.req.group === group) S.req.retries = Math.max(S.req.retries, 1); },

		startSkill: (name, version, event) => { if (handleStart(name, version, event, true) !== false) dispatch.toServer(name, version, event); },
		startPress: (event) => {
			const sid = getSkillId(event.skill);
			const res = handlePress(event);
			if (event.press) forwardedPress[sid] = res !== false;
			if (res !== false) dispatch.toServer('C_PRESS_SKILL', 4, event);
		},
		familyDef, dataOf, durationOf, matchesAny, lastStillRunning, lastRunningHere, chainSource, resolveTarget,
		serverSkillAckAt: (id) => serverSkillAckAt[id] || 0, serverAckAt: (group) => serverAckAt[group] || 0,
		serverActive: () => S.serverActive,

		cooldownLeft: (id) => Math.max(0, (cooldownUntil[id] || 0) - Date.now() - estimateRtt() / 2),
		setClientAction: (id) => { S.currentClientActionId = id; }, clientAction: () => S.currentClientActionId,
		isPlayerSkill, groupOf, subOf, baseOf, getSkillId, GLOBAL_LOCK_DELAY
	};
	if (typeof DEF.setup === 'function') Object.assign(CLS, DEF.setup(api) || {});

	S.instance = {
		handleCommand,
		reloadConfig() { loadFiles(); return S.config.GLOBAL_LATENCY; },

		_state: () => ({ action: S.action, lastSkill: S.lastSkill, currentClientActionId: S.currentClientActionId, charge: S.charge, hold: S.hold, aspd: S.aspd, enabled: S.enabled, skills: S.skills, config: S.config, timers: timers.size, learnedSpeed, glyphFactors, chargeCorrection: S.chargeCorrection, locks: Object.keys(disabSkill).filter(k => disabSkill[k]) }),

		saveState() {
			return { cid: S.cid, model: S.model, job: S.job, player: S.player, aspd: S.aspd, enabled: S.enabled, showDebug: S.showDebug, glyphLog: S.glyphLog, abnLog: S.abnLog, glyphState: S.glyphState, partyIds: [...S.partyIds], partyByPlayer: [...S.partyByPlayer], petIds: [...S.petIds],
				at: Date.now(), learned: { speed: Object.assign({}, learnedSpeed), factors: Object.assign({}, glyphFactors), charge: S.chargeCorrection },
				cooldowns: Object.assign({}, cooldownUntil), abnormals: [...activeAbnormals], cls: CLS.saveState ? CLS.saveState() : null };
		},
		loadState(state) {
			if (!state || state.cid === null || state.cid === undefined) return;
			S.cid = state.cid;
			S.model = state.model;
			S.job = state.job;
			if (state.player) S.player = toPlayer(state.player);
			S.aspd = state.aspd || 1;
			S.aspdKnown = Boolean(state.aspd);
			S.glyphState = state.glyphState || {};
			if (state.learned) {
				Object.assign(learnedSpeed, state.learned.speed);
				Object.assign(glyphFactors, state.learned.factors);
				S.chargeCorrection = Number(state.learned.charge) || 1;
			}
			Object.assign(cooldownUntil, state.cooldowns);
			// buffs only right after the reload: later one may have ended without us
			if (Date.now() - (state.at || 0) < 5000) {
				for (const id of state.abnormals || []) activeAbnormals.add(id);
				if (state.cls && CLS.loadState) CLS.loadState(state.cls);
			}
			S.partyIds = new Set(state.partyIds || []);
			S.partyByPlayer = new Map(state.partyByPlayer || []);
			S.petIds = new Set(state.petIds || []);
			S.enabled = Boolean(state.enabled) && S.job === JOB;
			S.showDebug = Boolean(state.showDebug);
			S.glyphLog = Boolean(state.glyphLog);
			S.abnLog = Boolean(state.abnLog);
			if (S.enabled) sendChat(`reloaded, ${formatState(true)}`, true);
		},

		destructor() {
			S.destroyed = true;
			if (S.learnedSaveTimer) {
				global.clearTimeout(S.learnedSaveTimer);
				try { fs.writeFileSync(LEARNED_TARGETS_PATH, JSON.stringify(S.learnedTypes, null, '\t'), 'utf8'); } catch (e) {}
			}
			timers.forEach(h => global.clearTimeout(h));
			timers.clear();
			if (CLS.destroy) { try { CLS.destroy(); } catch (e) {} }
			for (const h of hooks) { try { dispatch.unhook(h); } catch (e) {} }
			hooks.length = 0;
		}
	};
};

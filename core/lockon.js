'use strict';
// lock-on skills: instant targets, time limit, party / pet / NPC lists
const path = require('path');
const fs = require('fs');
const { groupOf, getSkillId, baseOf } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, dataDir, hook, setTimeout, clearTimeout, NAME, readLegacy, predicting, debugChat, tryHookMain, skillLabel, sendEnd,
		currentLoc, clearActionTimers, skillOff
	} = S;
	Object.assign(S, { startLockTrack, releaseWithoutTarget, clearLockTimeout, armLockTimeout });

	S.lockTrack = null;
	function startLockTrack(sid) {
		S.lockTrack = { group: groupOf(sid), pending: new Set(), confirmed: new Set(), answered: 0 };
	}
	function releaseWithoutTarget(castId) {
		const lt = S.lockTrack;
		if (!lt || lt.group !== groupOf(castId) || !lt.answered || lt.pending.size || lt.confirmed.size) return false;
		S.lockTrack = null;
		clearLockTimeout();
		S.recordPacket('MOD->S', 'C_CANCEL_SKILL [RELEASE WITHOUT VALID TARGET: cancelled like vanilla]', { skill: skillLabel(castId) });
		dispatch.toServer('C_CANCEL_SKILL', 3, { skill: castId, type: 1 });
		return true;
	}

	const LEARNED_TARGETS_PATH = path.join(dataDir, 'learned_targets.json');
	S.learnedTypes = {};
	try { if (fs.existsSync(LEARNED_TARGETS_PATH)) S.learnedTypes = JSON.parse(fs.readFileSync(LEARNED_TARGETS_PATH, 'utf8')) || {}; } catch (e) { S.learnedTypes = {}; }

	if (!fs.existsSync(LEARNED_TARGETS_PATH)) {
		const old = readLegacy('learned_targets.json');
		if (old && old.data && typeof old.data === 'object') {
			S.learnedTypes = old.data;
			try { fs.writeFileSync(LEARNED_TARGETS_PATH, JSON.stringify(S.learnedTypes, null, '	'), 'utf8'); } catch (e) {}
			console.log(`[${NAME}] Learned lock-on targets taken over from ${old.dir}/learned_targets.json`);
		}
	}
	S.learnedSaveTimer = null;
	function saveLearnedTypes() {
		if (S.learnedSaveTimer) return;
		S.learnedSaveTimer = global.setTimeout(() => {
			S.learnedSaveTimer = null;
			const keys = Object.keys(S.learnedTypes);
			if (keys.length > 5000) for (const k of keys.slice(0, keys.length - 5000)) delete S.learnedTypes[k];
			try { fs.writeFileSync(LEARNED_TARGETS_PATH, JSON.stringify(S.learnedTypes, null, '\t'), 'utf8'); } catch (e) {}
		}, 2000);
	}
	S.npcInfo = new Map();
	S.playerIds = new Set();
	S.unknownRefused = new Map();
	const isPlayerTarget = (key) => S.playerIds.has(key) || S.partyIds.has(key) || (S.cid !== null && key === String(S.cid));
	// Abdull
	function noteLockVerdict(target, success) {
		const key = String(target);
		if (S.petIds.has(key) || isPlayerTarget(key)) return;
		const npc = S.npcInfo.get(key);
		if (!npc) {
			if (success) S.unknownRefused.set(key, true);
			else if (S.unknownRefused.get(key) !== true) S.unknownRefused.set(key, false);
			return;
		}
		const was = S.learnedTypes[npc.type];
		if (success) {
			if (was !== 'ok') { S.learnedTypes[npc.type] = 'ok'; saveLearnedTypes(); }
			return;
		}
		if (was !== undefined) return;
		S.learnedTypes[npc.type] = 'refused';
		saveLearnedTypes();
		S.recordPacket('S->C', 'LOCK-ON: NPC type refused by the server - no instant lock-on for it any more', npc);
		debugChat(`Lock-on: NPC type ${npc.type}${npc.name ? ' (' + npc.name + ')' : ''} refused by the server - waits for the server from now on`);
	}
	function lockRefused(target) {
		const key = String(target);
		const npc = S.npcInfo.get(key);
		if (npc) return S.learnedTypes[npc.type] === 'refused';
		return S.unknownRefused.get(key) === false;
	}
	tryHookMain('S_SPAWN_USER', 14, (event) => { S.playerIds.add(String(event.gameId)); if (S.playerIds.size > 3000) S.playerIds.delete(S.playerIds.values().next().value); });
	tryHookMain('S_DESPAWN_USER', 3, (event) => { S.playerIds.delete(String(event.gameId)); });

	hook('S_CAN_LOCKON_TARGET', 3, (event) => {
		if (S.enabled) noteLockVerdict(event.target, event.success);
		const lt = S.lockTrack;
		if (!lt || groupOf(getSkillId(event.skill)) !== lt.group) return;
		const key = String(event.target);
		lt.pending.delete(key);
		lt.answered++;
		if (event.success) lt.confirmed.add(key); else lt.confirmed.delete(key);

		if (lt.castId && !lt.pending.size) {
			const castId = lt.castId;
			S.lockTrack = null;
			if (lt.confirmed.size) return;
			S.recordPacket('MOD->S', 'C_CANCEL_SKILL [ALL TARGETS REJECTED AFTER RELEASE]', { skill: skillLabel(castId) });
			dispatch.toServer('C_CANCEL_SKILL', 3, { skill: castId, type: 1 });
			if (S.action && !S.action.finished && S.action.skillId === castId) {
				const a = S.action;
				a.finished = true;
				clearActionTimers(a);
				sendEnd(castId, 2, currentLoc(a.start), a.w, a.id);
			}
		}
	});

	S.partyIds = new Set();
	S.partyByPlayer = new Map();
	tryHookMain('S_PARTY_MEMBER_LIST', 7, (event) => {
		S.partyIds = new Set();
		S.partyByPlayer = new Map();
		for (const m of (event.members || [])) {
			if (m.gameId === undefined || m.gameId === null) continue;
			S.partyIds.add(String(m.gameId));
			S.partyByPlayer.set(String(m.playerId), String(m.gameId));
		}
	});
	tryHookMain('S_LEAVE_PARTY', 1, () => { S.partyIds = new Set(); S.partyByPlayer = new Map(); });
	const partyMemberGone = (event) => {
		const id = S.partyByPlayer.get(String(event.playerId));
		if (id) S.partyIds.delete(id);
		S.partyByPlayer.delete(String(event.playerId));
	};
	tryHookMain('S_LEAVE_PARTY_MEMBER', 2, partyMemberGone);
	tryHookMain('S_BAN_PARTY_MEMBER', 1, partyMemberGone);

	S.petIds = new Set();
	const addPet = (id) => { S.petIds.add(String(id)); if (S.petIds.size > 2000) S.petIds.delete(S.petIds.values().next().value); };
	tryHookMain('S_SPAWN_SERVANT', 2, (event) => addPet(event.gameId));
	tryHookMain('S_DESPAWN_SERVANT', 2, (event) => { S.petIds.delete(String(event.gameId)); });
	tryHookMain('S_SPAWN_NPC', 11, (event) => {
		if (event.owner && BigInt(event.owner) !== 0n) addPet(event.gameId);
		const zone = Number(event.huntingZoneId) || 0, templateId = Number(event.templateId) || 0;
		if (!templateId) return;
		if (S.npcInfo.size > 5000) S.npcInfo.delete(S.npcInfo.keys().next().value);
		S.npcInfo.set(String(event.gameId), {
			type: `${zone}_${templateId}`, templateId, zone, relation: event.relation, villager: Boolean(event.villager),
			aggressive: Boolean(event.aggressive), name: event.npcName ? String(event.npcName).slice(0, 40) : ''
		});
	});
	tryHookMain('S_DESPAWN_NPC', 3, (event) => { S.petIds.delete(String(event.gameId)); S.npcInfo.delete(String(event.gameId)); S.unknownRefused.delete(String(event.gameId)); });

	hook('C_CAN_LOCKON_TARGET', 3, (event) => {
		const sid = getSkillId(event.skill);
		if (S.lockTrack && groupOf(sid) === S.lockTrack.group) S.lockTrack.pending.add(String(event.target));
		if (!predicting() || !S.config.INSTANT_LOCKON) return;
		if (skillOff(sid)) return;
		if (S.petIds.has(String(event.target))) return;
		if (lockRefused(event.target)) return;
		if ((DEF.PARTY_LOCK_GROUPS || []).includes(groupOf(sid))) {
			const key = String(event.target);
			if (!S.partyIds.has(key) || (S.cid !== null && key === String(S.cid))) return;
		}
		dispatch.toClient('S_CAN_LOCKON_TARGET', 3, Object.assign({ success: true }, event));
	});

	S.lockTimeout = null;
	function clearLockTimeout() {
		if (S.lockTimeout) clearTimeout(S.lockTimeout.timer);
		S.lockTimeout = null;
	}
	function armLockTimeout(fam, sid) {
		clearLockTimeout();
		if (!S.config.LOCKON_TIMEOUT_CANCEL || !fam.lockTimeout) return;
		const lt = { group: groupOf(sid), castId: baseOf(sid) + (fam.castSub || 10), serverId: null, timer: null };
		const at = Math.max(500, fam.lockTimeout - (Number(S.config.LOCKON_TIMEOUT_MARGIN) || 0));
		lt.timer = setTimeout(() => {
			if (S.lockTimeout !== lt) return;
			S.lockTimeout = null;
			if (lt.serverId === null || !S.enabled) return;
			S.recordPacket('MOD->S', 'C_CANCEL_SKILL [LOCK-ON TIME LIMIT, no cooldown]', { skill: skillLabel(lt.castId), after: at });
			dispatch.toServer('C_CANCEL_SKILL', 3, { skill: lt.castId, type: 1 });
		}, at);
		S.lockTimeout = lt;
	}

	// Soaria
	function lockTargetDropped(target) {
		if (S.lockTrack && target !== undefined && target !== null) {
			S.lockTrack.confirmed.delete(String(target));
			S.lockTrack.pending.delete(String(target));
		}
	}
	try {
		hook('C_CANCEL_LOCKON_TARGET', 1, (event) => {
			lockTargetDropped(event.TargetId !== undefined ? event.TargetId : event.targetId);
		});
	} catch (e) {
		try {
			hook('C_CANCEL_LOCKON_TARGET', 'raw', (code, data) => {
				if (data && data.length >= 12) lockTargetDropped(data.readBigUInt64LE(4));
			});
		} catch (e2) {
		}
	}

	Object.assign(S, { LEARNED_TARGETS_PATH });
};

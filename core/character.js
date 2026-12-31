'use strict';
// login, map change, mount, skill list of the character, reset
const { subOf, groupOf } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, opts, hook, CLS, JOB, silenceRefused, silenceAllowed, passthroughIds, activeAbnormals, noteRealLoc,
		resetGlyphFactors, tryHookMain, clearActionTimers, resetCharge, dropDelayedStart, clearLockTimeout
	} = S;
	Object.assign(S, { resetState });

	function resetState() {
		S.currentClientActionId = null;
		silenceRefused.clear(); silenceAllowed.clear(); S.silenceAllUntil = 0; S.categoryFailAt = 0;
		passthroughIds.clear();
		if (S.action) clearActionTimers(S.action);
		S.action = null;
		resetCharge();
		S.hold = null;
		S.lockonPrep = null;
		S.lockTrack = null;
		clearLockTimeout();
		S.mounted = false;
		S.lastSkill = 0;
		S.serverActive = null;
		S.itemAction = null;
		activeAbnormals.clear();
		dropDelayedStart();
		if (CLS.reset) CLS.reset();
	}

	// character of the bug report (who made it, which class / server)
	const JOB_NAMES = ['Warrior', 'Lancer', 'Slayer', 'Berserker', 'Sorcerer', 'Archer', 'Priest', 'Mystic', 'Reaper', 'Gunner', 'Brawler', 'Ninja', 'Valkyrie'];
	const toPlayer = (e) => ({ name: String((e && e.name) || ''), level: Number(e && e.level) || 0, serverId: Number(e && e.serverId) || 0, playerId: Number(e && e.playerId) || 0 });
	S.player = toPlayer(opts.initialState && opts.initialState.player);
	hook('S_LOGIN', 12, (event) => {
		S.cid = event.gameId;
		S.model = event.templateId;
		S.job = (S.model - 10101) % 100;
		S.player = toPlayer(event);
		S.enabled = S.job === JOB;
		S.glyphState = {};
		resetState();
		resetGlyphFactors('login');
		loadKnownSkills();
	});
	hook('S_LOAD_TOPO', 3, (event) => {
		S.petIds = new Set();
		S.npcInfo = new Map();
		S.playerIds = new Set();
		S.unknownRefused = new Map();
		S.enabled = event.zone === 118 ? false : S.job === JOB;
		resetState();
		S.realLoc = null;
		noteRealLoc(event.loc);
	});
	tryHookMain('S_SPAWN_ME', 3, () => { S.mounted = false; });

	const knownSkills = new Set();
	let knownSkillsModel = 0;
	async function loadKnownSkills() {
		if (!S.model || knownSkillsModel === S.model || typeof dispatch.queryData !== 'function') return;
		knownSkillsModel = S.model;
		try {
			const nodes = await dispatch.queryData('/SkillData/Skill@templateId=?/', [S.model], true, false, ['id']);
			knownSkills.clear();
			for (const n of (nodes || [])) if (n.attributes && n.attributes.id) knownSkills.add(Number(n.attributes.id));
		} catch (e) { knownSkillsModel = 0; }
	}

	const skillExists = (id) => (knownSkills.size ? knownSkills.has(Number(id))
		: (subOf(Number(id)) < 30 || !DEF.CHAIN_GROUPS || DEF.CHAIN_GROUPS.includes(groupOf(Number(id)))));

	if (opts.initialState && opts.initialState.cid !== undefined && opts.initialState.cid !== null) {
		S.cid = opts.initialState.cid;
		S.model = opts.initialState.model;
		S.job = (S.model - 10101) % 100;
		S.enabled = S.job === JOB && opts.initialState.enabled !== false;
		if (opts.initialState.aspd) { S.aspd = opts.initialState.aspd; S.aspdKnown = true; }
		if (opts.initialState.glyphState) S.glyphState = Object.assign({}, opts.initialState.glyphState);
	}

	try {
		const me = dispatch.game && dispatch.game.me;
		if (me && me.gameId && me.templateId && S.cid === null) {
			S.cid = me.gameId;
			S.model = me.templateId;
			S.job = (S.model - 10101) % 100;
			S.enabled = S.job === JOB;
		}
	} catch (e) {}
	loadKnownSkills();

	const setMounted = (state, via) => {
		if (S.mounted === state) return;
		S.mounted = state;
		S.recordPacket('S->C', state ? 'MOUNT (prediction paused)' : 'UNMOUNT (prediction active)', { via });
	};
	[['S_MOUNT_VEHICLE', 2, e => e.gameId, true], ['S_UNMOUNT_VEHICLE', 2, e => e.gameId, false],
		['S_MOUNT_VEHICLE_EX', 1, e => e.target, true], ['S_UNMOUNT_VEHICLE_EX', 1, e => e.target, false]].forEach(([name, ver, who, state]) => {
		try { hook(name, ver, (event) => { if (who(event) === S.cid) setMounted(state, name); }); } catch (e) {}
	});

	Object.assign(S, { JOB_NAMES, toPlayer, skillExists });
};

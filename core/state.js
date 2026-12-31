'use strict';
// what is going on right now: character, running action, charge / hold, positions, locks
const { groupOf, subOf } = require('./util');

module.exports = (S) => {
	const { dispatch, coreRule, FAMILIES, setTimeout, clearTimeout, JOB } = S;
	Object.assign(S, { jauntBack, sanitizeLoc });

	S.cid = null;
	S.job = -1;
	S.model = 0;
	S.enabled = false;
	S.showDebug = false;
	S.mounted = false;
	S.aspd = 1;
	// false until a stat update (or the saved state) gave the real attack speed: after a reload the first own server stage gives it
	S.aspdKnown = false;
	// silence: the server refuses with the skill category message (@36). A refused skill group is not shown in advance any more, two of
	// them = silenced: then only what the server still takes (basic attack) is shown. Over when it takes a refused group again or after
	// SILENCE_HOLD_MS without a refusal
	const SILENCE_HOLD_MS = 3000;
	S.categoryFailAt = 0;
	const silenceRefused = new Map();
	const silenceAllowed = new Set();
	S.silenceAllUntil = 0;
	S.leftToServerAt = {}; // skill ID -> last press the class did not predict on purpose
	const CHARGE_SYNC = coreRule('chargeSync', null); // ms: charge levels follow the server stages

	S.atkidBase = 0;
	S.currentClientActionId = null;
	S.action = null;
	S.lastSkill = 0;
	S.lastEvent = null;
	const disabSkill = {};
	const lastFakeFamilyAt = {};
	const serverAckAt = {};
	const passthroughIds = new Set();
	S.lockonPrep = null;
	const reactionIds = new Set();

	S.reaction = null;
	const REACTION_MAX_MS = 5000;
	// an action of ours that is no skill (reading a scroll, throwing a charm): the server refuses every skill until it ends or you cancel it.
	// A skill shown meanwhile would replace it in the client, and walking away then cancels that skill and not the scroll
	S.itemAction = null;
	const ITEM_ACTION_MAX_MS = 30000;
	const usingItem = () => Boolean(S.itemAction && Date.now() < S.itemAction.until);
	const inReaction = () => usingItem() || Boolean(S.reaction && Date.now() < S.reaction.until);
	const serverStageAt = new Map();
	const retryEchoes = {};
	const activeAbnormals = new Set();
	S.glyphState = {};

	S.charge = null;
	S.hold = null;
	S.lastSpoofedGrant = 0;
	S.blockGrant = false;
	S.blockGrantTimer = null;
	S.lastReleaseRequest = null;
	S.jauntMoveBlockUntil = 0;
	S.jauntDest = null;
	S.jauntFrom = null;

	// Teleport Jaunt: the server lands this much short of the full distance (learned)
	S.jauntShort = 16;
	S.realClientLoc = null;
	const GATE_JAUNT_TOLERANCE = 60;
	const GATE_SNAP_TOLERANCE = 30;
	const JAUNT_HEIGHT_TOLERANCE = 8;

	S.xloc = undefined; S.yloc = undefined; S.zloc = undefined; S.wloc = undefined;
	S.actionLocUpdated = false;

	S.realLoc = null;
	S.lastMoveAt = 0;
	S.lastMoveType = -1;
	const MAX_XY_DEVIATION = 1200;
	const MAX_Z_DEVIATION = 200;
	const isValidLoc = (loc) => Boolean(loc) && Number.isFinite(loc.x) && Number.isFinite(loc.y) && Number.isFinite(loc.z) &&
		!(loc.x === 0 && loc.y === 0 && loc.z === 0);
	let realLocAt = 0;
	// openEnd: our last skill end, it has the height of the skill's start. The first position the client names after it has the height it stands on
	const noteEndHeight = (loc) => { if (S.openEnd && isValidLoc(loc)) { S.openEnd.loc.z = loc.z; S.openEnd = null; } };
	const noteRealLoc = (loc) => { if (isValidLoc(loc)) { noteEndHeight(loc); S.realLoc = { x: loc.x, y: loc.y, z: loc.z }; realLocAt = Date.now(); } };
	// end point of a refused skill: the client position if it was reported after that skill started, else the skill's start
	const refusedEndLoc = (a) => (a.jauntStart ? jauntBack(a) : (S.realLoc && realLocAt >= (a.requestedAt || a.startedAt || 0)) ? S.realLoc : S.currentLoc(a.start));
	// refused Teleport Jaunt (silenced, spammed): the server never moved you, so the end goes back to the start point
	function jauntBack(a) {
		const st = a.jauntStart;
		S.jauntMoveBlockUntil = 0; S.jauntDest = null; S.jauntFrom = null;
		S.xloc = st.x; S.yloc = st.y; S.zloc = st.z;
		if (a.jauntMoved) {
			dispatch.toClient('S_INSTANT_MOVE', 3, { gameId: S.cid, loc: { x: st.x, y: st.y, z: st.z }, w: a.w });
			S.recordPacket('MOD->C', 'S_INSTANT_MOVE (refused Teleport Jaunt: back to the start)', { loc: `${Math.round(st.x)},${Math.round(st.y)}` });
		}
		return { x: st.x, y: st.y, z: st.z };
	}
	const isClientMoving = () => Date.now() - S.lastMoveAt < 350;
	// running straight ahead the client reports its position less often, stopping it always reports
	const isClientRunning = () => (S.lastMoveType === 0 || S.lastMoveType === 1) && Date.now() - S.lastMoveAt < 1000;
	function sanitizeLoc(loc, context) {
		if (!S.realLoc) return isValidLoc(loc) ? { x: loc.x, y: loc.y, z: loc.z } : loc;
		if (!isValidLoc(loc) || Math.hypot(loc.x - S.realLoc.x, loc.y - S.realLoc.y) > MAX_XY_DEVIATION) {
			S.recordPacket('MOD', 'POSITION GUARD (XY replaced)', { context, bad: loc ? `${Math.round(loc.x)},${Math.round(loc.y)},${Math.round(loc.z)}` : 'null' });
			return { x: S.realLoc.x, y: S.realLoc.y, z: S.realLoc.z };
		}
		if (Math.abs(loc.z - S.realLoc.z) > MAX_Z_DEVIATION) {
			S.recordPacket('MOD', 'POSITION GUARD (Z replaced)', { context, badZ: Math.round(loc.z), realZ: Math.round(S.realLoc.z) });
			return { x: loc.x, y: loc.y, z: S.realLoc.z };
		}
		return { x: loc.x, y: loc.y, z: loc.z };
	}

	const predicting = () => S.enabled && !S.mounted && !S.config.LEARN_MODE && S.job === JOB;
	// byRank (clients/*.js): ranks of a skill with times of their own. You have one rank of a skill at a time, every ID names it
	const familyDef = (id) => {
		const fam = FAMILIES[groupOf(id)] || null;
		if (fam && fam.byRank) fam.rank = Math.floor(id / 100) % 100;
		return fam;
	};

	const lockKey = (id) => (typeof id === 'string' ? id : `${groupOf(id)}:${subOf(id)}`);
	const lockTimers = {}, lockEnds = {};
	const isLocked = (id) => Boolean(disabSkill[lockKey(id)]);
	const lock = (id, ms) => {
		const k = lockKey(id);
		disabSkill[k] = true;
		lockEnds[k] = Date.now() + Math.max(0, ms);
		clearTimeout(lockTimers[k]);
		lockTimers[k] = setTimeout(() => { disabSkill[k] = false; delete lockTimers[k]; }, Math.max(0, ms));
	};
	const unlock = (id) => {
		const k = lockKey(id);
		disabSkill[k] = false;
		clearTimeout(lockTimers[k]);
		delete lockTimers[k];
	};
	// the locks that would end between these times
	S.unlockEnding = (from, to) => { for (const k of Object.keys(lockTimers)) if (lockEnds[k] >= from && lockEnds[k] <= to) unlock(k); };
	const unlockAll = () => { for (const k of Object.keys(disabSkill)) unlock(k); };

	const matchesSkill = (id, entry) => {
		if (typeof entry === 'number') return groupOf(id) === entry;
		const [g, s] = String(entry).split(':').map(Number);
		return groupOf(id) === g && (s === undefined || Number.isNaN(s) || subOf(id) === s);
	};
	const matchesAny = (id, list) => Array.isArray(list) && list.some(e => matchesSkill(id, e));
	const copyEvent = (event) => Object.assign({}, event, {
		loc: event.loc ? Object.assign({}, event.loc) : event.loc,
		dest: event.dest ? Object.assign({}, event.dest) : event.dest,
		skill: (event.skill && typeof event.skill === 'object') ? Object.assign({}, event.skill) : event.skill,
		targets: Array.isArray(event.targets) ? event.targets.map(t => Object.assign({}, t)) : event.targets
	});
	const withSkillId = (event, id) => {
		const copy = copyEvent(event);
		if (copy.skill && typeof copy.skill === 'object') copy.skill.id = id; else copy.skill = id;
		return copy;
	};

	Object.assign(S, {
		SILENCE_HOLD_MS, silenceRefused, silenceAllowed, CHARGE_SYNC, disabSkill, lastFakeFamilyAt, serverAckAt, passthroughIds,
		reactionIds, REACTION_MAX_MS, ITEM_ACTION_MAX_MS, usingItem, inReaction, serverStageAt, retryEchoes, activeAbnormals, GATE_JAUNT_TOLERANCE, GATE_SNAP_TOLERANCE,
		JAUNT_HEIGHT_TOLERANCE, isValidLoc, noteRealLoc, noteEndHeight, refusedEndLoc, isClientMoving, isClientRunning, predicting, familyDef, isLocked, lock, unlock,
		unlockAll, matchesAny, copyEvent, withSkillId
	});
};

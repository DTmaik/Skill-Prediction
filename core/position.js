'use strict';
// where the character really is: moves by the server, gates, client position reports
const { gate, getSkillId, groupOf, subOf } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, hook, CLS, setTimeout, GATE_JAUNT_TOLERANCE, JAUNT_HEIGHT_TOLERANCE, isValidLoc, noteRealLoc, predicting, debugChat,
		skillLabel, snapToLimit
	} = S;
	Object.assign(S, { checkServerDistance, serverVariant, resendReport });

	// The client names the skill it shows. If the server plays another variant of it (chain instead of normal), it ignores the report and moves you
	// on to the end of the skill, right through the target. So the report names the variant of the server
	function serverVariant(id) {
		const a = S.action, sv = S.serverActive;
		if (!a || !sv || a.skillId !== id || sv.id === id || groupOf(sv.id) !== groupOf(id)) return id;
		if (subOf(id) < 10 && subOf(sv.id) < subOf(id)) return id; // step before ours (combo, Overwhelm): the server goes on to ours by itself
		return sv.start - a.requestedAt < S.estimateRtt() / 2 ? id : sv.id; // too early for an answer to this one: still the skill before
	}
	// reported before the server's start was here: once more with the right variant
	let lastReport = null; // { action, id, sent, copy }
	function resendReport() {
		const r = lastReport, a = S.action;
		if (!r || !a || r.action !== a || a.finished || !predicting()) return;
		const id = serverVariant(r.id);
		if (id === r.sent) return;
		r.sent = id;
		S.recordPacket('MOD->S', 'C_NOTIFY_LOCATION_IN_ACTION [variant of the server]', { shown: skillLabel(r.id), server: skillLabel(id) });
		dispatch.toServer('C_NOTIFY_LOCATION_IN_ACTION', 4, Object.assign({}, r.copy, { skill: id }));
	}

	// compares where the server puts us with our prediction (gate protection, jaunt height)
	function checkServerDistance(event, sid) {
		const a = S.action;
		if (!gate.on) return;
		if (!a || a.skillId !== sid || !a.dest || event.stage !== 0 || !Array.isArray(event.animSeq) || !event.animSeq.length) return;
		const full = Math.hypot(a.dest.x - a.start.x, a.dest.y - a.start.y);
		if (full < 50) return;
		const allowed = event.animSeq.reduce((sum, st) => sum + (Number(st.distance) || 0), 0);
		if (!(allowed >= 0) || allowed > full * 0.75 - 10) return;
		const k = allowed / full;
		a.limitEnd = { x: a.start.x + (a.dest.x - a.start.x) * k, y: a.start.y + (a.dest.y - a.start.y) * k, z: a.start.z };
		S.recordPacket('S->C', 'GATE: server allows a shorter distance', { skill: skillLabel(sid), allowed: Math.round(allowed), normal: Math.round(full) });
		if (a.finished && Date.now() - (a.endAt || 0) < 1500) snapToLimit(a);
	}

	hook('S_INSTANT_MOVE', 3, (event) => {
		if (S.enabled && event.gameId === S.cid) {
			noteRealLoc(event.loc);
			S.recordPacket('S->C', 'S_INSTANT_MOVE (server moves you)', { loc: S.fmtLoc(event.loc) });
		}
		if (!predicting() || event.gameId !== S.cid) return;
		if (Date.now() < S.jauntMoveBlockUntil) {
			S.jauntMoveBlockUntil = 0;

			const d = S.jauntDest;
			S.jauntDest = null;

			if (S.jauntFrom && d) {
				const diff = S.jauntFrom.full - Math.hypot(event.loc.x - S.jauntFrom.x, event.loc.y - S.jauntFrom.y);
				if (diff >= 0 && diff <= 40 && Math.abs(diff - S.jauntShort) > 1) {
					S.recordPacket('MOD', 'LEARNED: Teleport Jaunt distance of the server', { shorter: Math.round(diff), was: S.jauntShort });
					S.jauntShort = Math.round(diff);
				}
			}
			S.jauntFrom = null;
			if (gate.on && d && (Math.hypot(event.loc.x - d.x, event.loc.y - d.y) > GATE_JAUNT_TOLERANCE || Math.abs(event.loc.z - d.z) > 100)) {
				S.recordPacket('S->C', 'S_INSTANT_MOVE [GATE: teleport stopped by the server, passed through]', { off: Math.round(Math.hypot(event.loc.x - d.x, event.loc.y - d.y)) });
				debugChat(`Gate: teleport stopped by the server - following it (${Math.round(Math.hypot(event.loc.x - d.x, event.loc.y - d.y))} units from the target)`);
				S.xloc = event.loc.x; S.yloc = event.loc.y; S.zloc = event.loc.z;
				S.realClientLoc = { x: event.loc.x, y: event.loc.y, z: event.loc.z };
				S.actionLocUpdated = true;

				if (S.action && !S.action.finished) S.action.limitEnd = { x: event.loc.x, y: event.loc.y, z: event.loc.z };
				return;
			}

			const cz = (S.realClientLoc && Math.hypot(S.realClientLoc.x - (d ? d.x : 0), S.realClientLoc.y - (d ? d.y : 0)) < 30) ? S.realClientLoc.z : (d ? d.z : 0);
			if (d && Math.hypot(event.loc.x - d.x, event.loc.y - d.y) <= GATE_JAUNT_TOLERANCE && Math.abs(event.loc.z - cz) > JAUNT_HEIGHT_TOLERANCE) {
				S.recordPacket('S->C', 'S_INSTANT_MOVE [teleport height corrected by the server]', { dz: Math.round(event.loc.z - cz) });
				S.xloc = event.loc.x; S.yloc = event.loc.y; S.zloc = event.loc.z;
				S.realClientLoc = { x: event.loc.x, y: event.loc.y, z: event.loc.z };
				S.actionLocUpdated = true;
				return;
			}
			return false;
		}
	});
	S.lastPlayerLocAt = 0;
	// movement in the bug report: every start, stop, jump, fall and big height change, otherwise at most one per second
	let moveRecAt = 0, moveRecType = -1, moveRecZ = null, notifyRecAt = 0;
	function recordMove(event) {
		const now = Date.now();
		const z = event.loc ? event.loc.z : 0;
		const changed = event.type !== moveRecType || moveRecZ === null || Math.abs(z - moveRecZ) > 50;
		if (!changed && now - moveRecAt < 1000) return;
		moveRecAt = now; moveRecType = event.type; moveRecZ = z;
		S.recordPacket('C->S', 'C_PLAYER_LOCATION', { type: event.type, loc: S.fmtLoc(event.loc), dest: S.fmtLoc(event.dest), w: Math.round((event.w || 0) * 100) / 100 });
	}
	hook('C_PLAYER_LOCATION', 5, (event) => {
		if (!S.enabled) return;
		recordMove(event);
		noteRealLoc(event.loc);
		if (event.type === 0 || event.type === 1) S.lastMoveAt = Date.now();
		S.lastMoveType = event.type;
		S.lastPlayerLocAt = Date.now();
		S.wloc = event.w;
		if (isValidLoc(event.loc)) {
			S.xloc = event.loc.x; S.yloc = event.loc.y; S.zloc = event.loc.z;

			if ((event.type === 0 || event.type === 1) && S.action && !S.action.finished && !S.action.isHold && Date.now() - S.action.startedAt > 30) S.actionLocUpdated = true;
		}
	});
	// client position reports are sent again after 100 ms (lost packets); NOTIFY_REPEAT_LATEST: only the newest one
	let notifySeq = 0;
	hook('C_NOTIFY_LOCATION_IN_ACTION', 4, (event) => {
		if (!S.enabled) return;
		if (Date.now() - notifyRecAt >= 250) {
			notifyRecAt = Date.now();
			S.recordPacket('C->S', 'C_NOTIFY_LOCATION_IN_ACTION', { skill: skillLabel(getSkillId(event.skill)), loc: S.fmtLoc(event.loc) });
		}
		noteRealLoc(event.loc);
		S.realClientLoc = { x: event.loc.x, y: event.loc.y, z: event.loc.z };
		let clamped = false;
		const la = S.action;
		// only reports of the skill the server shortened: a later unpredicted skill would be pulled back to that old point
		const ownReport = la && groupOf(getSkillId(event.skill)) === groupOf(la.skillId) && (!la.finished || Date.now() - (la.endAt || 0) < 1000);
		if (ownReport && la.limitEnd && Math.hypot(event.loc.x - la.start.x, event.loc.y - la.start.y) > Math.hypot(la.limitEnd.x - la.start.x, la.limitEnd.y - la.start.y) + 5) {
			event.loc = { x: la.limitEnd.x, y: la.limitEnd.y, z: event.loc.z };
			clamped = true;
		}
		S.xloc = event.loc.x; S.yloc = event.loc.y; S.zloc = event.loc.z; S.wloc = event.w;
		S.actionLocUpdated = true;
		if (!predicting()) return;

		const actionAtNotify = S.lastEvent;
		const copy = { skill: getSkillId(event.skill), stage: event.stage, loc: { x: event.loc.x, y: event.loc.y, z: event.loc.z }, w: event.w };
		if (CLS.notify) CLS.notify(copy);
		const variant = serverVariant(copy.skill);
		const report = lastReport = { action: S.action, id: copy.skill, sent: variant, copy };
		const seq = ++notifySeq;
		for (const d of (DEF.NOTIFY_REPEATS || [100])) {
			setTimeout(() => {
				if (S.lastEvent !== actionAtNotify) return;
				if (DEF.NOTIFY_REPEAT_LATEST && seq !== notifySeq) return;
				report.sent = serverVariant(copy.skill);
				dispatch.toServer('C_NOTIFY_LOCATION_IN_ACTION', 4, Object.assign({}, copy, { skill: report.sent }));
			}, d);
		}
		if (variant !== copy.skill) { event.skill = variant; return true; }
		if (clamped) return true;
	});
};

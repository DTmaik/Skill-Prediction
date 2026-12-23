'use strict';
// bug report: the last packets and what the mod did
const path = require('path');
const fs = require('fs');
const { getSkillId } = require('./util');

module.exports = (S) => {
	const {
		opts, modDir, hook, CLS, NAME, CMD, disabSkill, speedMult, sendChat, skillLabel, sendEnd, currentLoc, clearActionTimers,
		refusedPairs, resetCharge, dropDelayedStart, crestEnabled, JOB_NAMES, glyphInfo
	} = S;
	Object.assign(S, { recordPacket, dumpBugReport });

	const MAX_BUG_LOG_ENTRIES = 400;
	const BUG_DIR_PATH = path.join(modDir, 'bug_reports');
	const OLD_LATEST_PATH = path.join(modDir, 'bug_report_latest.log'); // written by older versions, removed on the next report
	const packetRingBuffer = [];
	let lastRecordTime = 0;

	// Soaria
	function recordPacket(dir, packetName, details) {
		if (!S.enabled) return;
		const now = Date.now();
		const d = new Date(now);
		const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
		let clsState = '';
		try { clsState = CLS.bugState ? ' ' + CLS.bugState() : ''; } catch (e) {}
		packetRingBuffer.push({
			time, deltaMs: lastRecordTime ? now - lastRecordTime : 0, dir, packetName, details: details || {},
			state: `last=${S.lastSkill} action=${S.action ? S.action.skillId + (S.action.finished ? '(done)' : '(running)') : '-'} client=${S.currentClientActionId} charge=${S.charge ? S.charge.level : '-'} hold=${S.hold ? 1 : 0}${clsState}`
		});
		lastRecordTime = now;
		if (packetRingBuffer.length > MAX_BUG_LOG_ENTRIES) packetRingBuffer.shift();
	}
	const fmtLoc = (loc) => (loc ? `${Math.round(loc.x)},${Math.round(loc.y)},${Math.round(loc.z)}` : '-');

	function dumpBugReport(args) {
		let count = MAX_BUG_LOG_ENTRIES;
		const noteParts = [];
		for (const a of args) {
			if (/^\d+$/.test(a) && noteParts.length === 0) count = Math.max(1, Math.min(MAX_BUG_LOG_ENTRIES, parseInt(a, 10)));
			else noteParts.push(a);
		}
		const slice = packetRingBuffer.slice(-count);
		const header = [
			'='.repeat(80),
			`${NAME.toUpperCase()} FLIGHT RECORDER BUG REPORT (${new Date().toISOString()})`,
			`Mod:        Skill-Prediction by Soaria`,
			`Character:  ${S.player.name || 'unknown'} | ${JOB_NAMES[S.job] || (S.cid ? 'class ' + S.job : 'not logged in')} | level ${S.player.level || '?'} | server ${S.player.serverId || '?'} | player ID ${S.player.playerId || '?'}`,
			`Client:     ${opts.client ? opts.client.name + (opts.client.protocol ? ' | protocol ' + opts.client.protocol : '') : 'unknown'}`,
			`Note:       ${noteParts.join(' ').trim() || 'No note given'}`,
			`Entries:    last ${slice.length} of ${packetRingBuffer.length} buffered packets`,
			`State:      lastSkill=${S.lastSkill} | action=${S.action ? skillLabel(S.action.skillId) + (S.action.finished ? ' done' : ' running') : '-'} | client ID=${S.currentClientActionId}`,
			`            aspd=${S.aspd.toFixed(3)} x${speedMult().toFixed(2)} | mounted=${S.mounted} | locked: ${Object.keys(disabSkill).filter(k => disabSkill[k]).join(', ') || '-'}`,
			`            ${glyphInfo().replace(/<[^>]*>/g, '')}`,
			(CLS.bugState ? `Class:      ${CLS.bugState()}` : ''),
			(refusedPairs.size ? `Learned:    refused during (group>group): ${[...refusedPairs].join(', ')}` : ''),
			'='.repeat(80),
			''
		].filter(Boolean);
		const body = slice.map((e, i) => {
			const details = Object.entries(e.details).map(([k, v]) => `${k}=${v}`).join(' | ');
			return `[#${String(i + 1).padStart(3, '0')}] [${e.time}] (+${String(e.deltaMs).padStart(4, ' ')}ms) [${e.dir.padEnd(7, ' ')}] ${e.packetName.padEnd(34, ' ')} | ${details} || ${e.state}`;
		});
		const text = header.concat(body).join('\n') + '\n';
		try {
			if (!fs.existsSync(BUG_DIR_PATH)) fs.mkdirSync(BUG_DIR_PATH, { recursive: true });
			const stamp = new Date().toISOString().replace(/[:.]/g, '-');
			const slug = noteParts.join(' ').trim().toLowerCase()
				.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
				.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
			const who = S.player.name.replace(/[^A-Za-z0-9]+/g, '').slice(0, 20);
			const bugFile = `${CMD}_bug_report_${stamp}${who ? '_' + who : ''}${slug ? '_' + slug : ''}.log`;
			fs.writeFileSync(path.join(BUG_DIR_PATH, bugFile), text, 'utf8');
			try { if (fs.existsSync(OLD_LATEST_PATH)) fs.unlinkSync(OLD_LATEST_PATH); } catch (e) {}
			sendChat(`Last ${slice.length} packets saved to <font color="#FFD700">bug_reports/${bugFile}</font>`);
		} catch (e) {
			console.error(`[${NAME}] Error while writing the bug report:`, e);
		}

		if (S.action && !S.action.finished) {
			const a = S.action;
			a.finished = true;
			clearActionTimers(a);
			sendEnd(a.skillId, 0, S.realLoc || currentLoc(a.start), a.w, a.id);
		}
		resetCharge();
		S.hold = null;
		dropDelayedStart();
		if (CLS.reset) CLS.reset();
	}

	function tryHook(name, version, opts, cb) {
		try { hook(name, version, opts, cb); } catch (e) {  }
	}
	const skillDetails = (event) => {
		const details = { skill: skillLabel(getSkillId(event.skill)) };
		if (event.press !== undefined) details.press = event.press;
		if (event.type !== undefined) details.type = event.type;
		if (event.loc) details.loc = fmtLoc(event.loc);
		return details;
	};
	[['C_START_SKILL', 7], ['C_START_TARGETED_SKILL', 6], ['C_START_COMBO_INSTANT_SKILL', 4], ['C_START_INSTANCE_SKILL', 5],
		['C_PRESS_SKILL', 4], ['C_CANCEL_SKILL', 3]].forEach(([name, ver]) => {
		tryHook(name, ver, { order: -1000000, filter: { fake: false } }, (event) => {
			if (S.enabled) recordPacket('C->S', name, skillDetails(event));
		});
		tryHook(name, ver, { order: 1000000, filter: { fake: false, silenced: true } }, (event) => {
			if (S.enabled) recordPacket('C->S', `${name} [BLOCKED]`, { skill: skillLabel(getSkillId(event.skill)) });
		});
		tryHook(name, ver, { order: 1000000, filter: { fake: true, silenced: null } }, (event) => {
			if (S.enabled) recordPacket('MOD->S', name, skillDetails(event));
		});
	});
	[[false, ''], [true, ' [BLOCKED]']].forEach(([silenced, tag]) => {
		tryHook('S_ACTION_STAGE', 9, { order: 1000000, filter: { fake: false, silenced } }, (event) => {
			if (S.enabled && event.gameId === S.cid) recordPacket('S->C', `S_ACTION_STAGE${tag}`, { skill: skillLabel(getSkillId(event.skill)), stage: event.stage, speed: Number(event.speed).toFixed(3), id: event.id, loc: fmtLoc(event.loc) });
		});
		tryHook('S_ACTION_END', 5, { order: 1000000, filter: { fake: false, silenced } }, (event) => {
			if (S.enabled && event.gameId === S.cid) recordPacket('S->C', `S_ACTION_END${tag}`, { skill: skillLabel(getSkillId(event.skill)), type: event.type, id: event.id, loc: fmtLoc(event.loc) });
		});
	});
	[['S_CANNOT_START_SKILL', 4], ['S_GRANT_SKILL', 3], ['S_START_COOLTIME_SKILL', 3]].forEach(([name, ver]) => {
		tryHook(name, ver, { order: 1000000, filter: { fake: false, silenced: null } }, (event) => {
			if (S.enabled) recordPacket('S->C', name, { skill: skillLabel(getSkillId(event.skill)), cooldown: event.cooldown });
		});
	});
	tryHook('S_EACH_SKILL_RESULT', 13, { order: 1000000, filter: { fake: false, silenced: null } }, (event) => {
		if (S.enabled && event.target === S.cid && event.reaction && event.reaction.enable) {
			recordPacket('S->C', 'S_EACH_SKILL_RESULT (CC/reaction)', { skill: getSkillId(event.reaction.skill) });
		}
	});
	tryHook('S_CREST_APPLY', 2, { order: 1000000, filter: { fake: null, silenced: null } }, (event) => {
		if (S.enabled) recordPacket('S->C', 'S_CREST_APPLY', { id: event.id, enable: crestEnabled(event) });
	});

	Object.assign(S, { fmtLoc });
};

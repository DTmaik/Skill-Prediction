'use strict';
// chat commands
const omni = require('../omni');
const fs = require('fs');
const { gate } = require('./util');

module.exports = (S) => {
	const {
		DEF, DEFAULT_SKILLS, HAS_LOCKON, CLS, CMD, JOB, switchName, oldSwitchName, SKILL_SWITCHES, SWITCH_LABEL, saveConfig, saveSkillData, loadFiles,
		lock, isGlyph, learnedSpeed, glyphFactors, activeAbnormals, sendChat, formatState, LEARNED_TARGETS_PATH, listActiveGlyphs, resetState
	} = S;
	Object.assign(S, { glyphInfo, handleCommand });

	function glyphInfo() {
		const list = [];
		for (const [crest, eff] of Object.entries(DEF.GLYPHS || {})) {
			if (isGlyph(Number(crest))) list.push(`${eff.name || crest} (${crest})`);
		}
		const learned = Object.entries(learnedSpeed).map(([k, f]) => `${k} speed x${f}`)
			.concat(Object.entries(glyphFactors).map(([k, f]) => `${k} duration x${f}`));
		if (S.chargeCorrection !== 1) learned.push(`charge x${S.chargeCorrection}`);
		const active = Object.keys(S.glyphState).filter(k => S.glyphState[k]);
		return `Glyph handling: ${formatState(S.config.AUTO_GLYPH_SYNC)} | known glyphs active: ${list.length ? list.join(', ') : 'none'} | ` +
			`learned: ${learned.length ? learned.join(', ') : 'nothing'} | active glyph IDs: ${active.length ? active.join(', ') : 'none known'}`;
	}

	function skillSwitchCommand(on, words) {
		const names = Object.keys(SKILL_SWITCHES);
		// green = predicted, red = switched off
		const colored = (n) => `<font color="${(S.config.SKILL_PREDICTION || {})[n] === false ? '#FF5555' : '#00FF88'}">${n}</font>`;
		const listNames = () => { for (let i = 0; i < names.length; i += 10) sendChat(`Skills: ${names.slice(i, i + 10).map(colored).join(', ')}`); };
		const want = switchName(words.join(''));
		if (!want) { sendChat(`Usage: !${CMD} ${on ? 'enable' : 'disable'} <skill>`); return listNames(); }
		const hits = SKILL_SWITCHES[want] ? [want] : names.filter(n => n.includes(want) || oldSwitchName(n) === want);
		if (hits.length !== 1) {
			sendChat(hits.length ? `"${words.join(' ')}" fits more than one skill: ${hits.join(', ')}` : `Unknown skill "${words.join(' ')}"`);
			return hits.length ? undefined : listNames();
		}
		const name = hits[0];
		S.config.SKILL_PREDICTION = Object.assign({}, S.config.SKILL_PREDICTION, { [name]: on });
		saveConfig();
		sendChat(`${SWITCH_LABEL[name]} prediction: ${formatState(on)}`);
	}

	const commandKeys = (cmd) => cmd.keys || [cmd.key];
	const commandState = (cmd) => commandKeys(cmd).every(k => (cmd.invert ? !S.config[k] : Boolean(S.config[k])));

	function handleCommand(args) {
		const sub = (args[0] || '').toLowerCase();
		const toggle = (key, label, invert = false) => {
			S.config[key] = !S.config[key]; saveConfig();
			sendChat(`${label}: ${formatState(invert ? !S.config[key] : S.config[key])}`);
		};
		if (sub === 'on' || sub === 'off') {
			S.enabled = sub === 'on' && S.job === JOB;
			if (!S.enabled) { // the buffs of the character go on
				const buffs = [...activeAbnormals];
				resetState();
				for (const id of buffs) activeAbnormals.add(id);
			}
			return sendChat(`${DEF.CLASS_LABEL} skill prediction: ${formatState(S.enabled)}`, true);
		}
		if (sub === 'bug') return S.dumpBugReport(args.slice(1));
		if (HAS_LOCKON && sub === 'lockon') return toggle('INSTANT_LOCKON', 'Instant lock-on');
		if (sub === 'ghost') return toggle('GHOST_FIX', 'Ghost protection');
		if (DEF.OMNI && sub === 'omni') {
			if (!S.config.OMNI && !omni.start()) {
				const err = omni.lastError();
				return sendChat(`Omnidirectional skills: the keyboard hook (iohook) could not be loaded: ${err && err.message ? err.message : 'unknown error'}`);
			}
			S.config.OMNI = !S.config.OMNI; saveConfig();
			if (!S.config.OMNI) omni.stop();
			return sendChat(`Omnidirectional skills: ${formatState(S.config.OMNI)}${S.config.OMNI ? `. Hold ${omni.keyLabel()} and backsteps, Teleport Jaunt or dashes go that way` : ''}`);
		}
		if (sub === 'gate') {
			gate.on = !gate.on;
			if (!gate.on && S.action) S.action.limitEnd = null;
			return sendChat(`Gate protection: ${formatState(gate.on)}${gate.on ? '. Gates and barriers stop moving skills and teleports like without the mod' : '. Moving skills and teleports go through gates and barriers again (all classes, until the Toolbox restarts)'}`);
		}
		if (HAS_LOCKON && sub === 'lockcast') return toggle('PREDICT_LOCKON', 'Lock-on cast prediction');
		if (sub === 'log') return toggle('LOG_SKILLS', 'Live skill log (server durations)');
		if (sub === 'learn') {
			S.config.LEARN_MODE = !S.config.LEARN_MODE;
			if (S.config.LEARN_MODE) { S.config.LOG_SKILLS = true; resetState(); }
			saveConfig();
			return sendChat(`Learn mode: ${formatState(S.config.LEARN_MODE)}${S.config.LEARN_MODE ? '. Skill times are written to skill_data.json, nothing is predicted until you turn it off again' : ''}`);
		}
		if (sub === 'disable' || sub === 'enable') return skillSwitchCommand(sub === 'enable', args.slice(1));
		if (CLS.command && CLS.command(sub, args) === true) return;
		if (sub === 'glyphsync') return toggle('AUTO_GLYPH_SYNC', 'Glyph handling');
		if (sub === 'glyph') return sendChat(glyphInfo());
		if (sub === 'glyphs') {
			S.glyphLog = !S.glyphLog;
			sendChat(`Glyph log: ${formatState(S.glyphLog)}${S.glyphLog ? '. Every glyph change is shown with its ID and name' : ''}`);
			if (S.glyphLog) listActiveGlyphs('Active glyphs');
			return;
		}
		if (sub === 'abnormals') {
			S.abnLog = !S.abnLog;
			return sendChat(`Buff log: ${formatState(S.abnLog)}${S.abnLog ? '. Every buff on you is shown with ID, name, duration and your last skill' : ''}`);
		}
		if (sub === 'debug') { S.showDebug = !S.showDebug; return sendChat(`Debug messages: ${formatState(S.showDebug)}`); }
		if (DEF.COMMANDS && DEF.COMMANDS[sub]) {
			const cmd = DEF.COMMANDS[sub];
			const next = !commandState(cmd);
			for (const k of commandKeys(cmd)) S.config[k] = cmd.invert ? !next : next;
			saveConfig();
			return sendChat(`${cmd.label}: ${formatState(next)}`);
		}
		if (sub === 'reload') { loadFiles(); if (DEF.OMNI && S.config.OMNI) omni.start(); return sendChat('config.json and skill_data.json reloaded.'); }
		if (HAS_LOCKON && sub === 'lockreset') {
			S.learnedTypes = {};
			S.unknownRefused = new Map();
			try { fs.writeFileSync(LEARNED_TARGETS_PATH, '{}', 'utf8'); } catch (e) {}
			return sendChat('Learned lock-on targets cleared (learned_targets.json)');
		}
		if (sub === 'reset') {
			S.skills = JSON.parse(JSON.stringify(DEFAULT_SKILLS));
			saveSkillData();
			return sendChat('skill_data.json is back to the default values.');
		}

		const st = (s) => (s ? '<font color="#00FF88">[ON]</font>' : '<font color="#FF5555">[OFF]</font>');
		const c = (cmd, label, state) => `<font color="#FFD700">!${CMD} ${cmd}</font> ${label}${state === undefined ? '' : ' ' + st(state)}`;
		const offSkills = Object.keys(SKILL_SWITCHES).filter(n => (S.config.SKILL_PREDICTION || {})[n] === false);
		sendChat(`Commands: ${c('on/off', 'prediction', S.enabled)} | ${c('disable/enable [skill]', 'prediction of one skill')}${offSkills.length ? ' (off: ' + offSkills.join(', ') + ')' : ''}${DEF.OMNI ? ' | ' + c('omni', `${omni.keyNames().toUpperCase()} direction for movement skills`, S.config.OMNI) : ''} | ${c('bug [count] [note]', 'save bug report')}`);
		if (HAS_LOCKON) {
			sendChat(`Lock-on: ${c('lockon', 'instant lock-on', S.config.INSTANT_LOCKON)} | ${c('lockcast', 'cast prediction', S.config.PREDICT_LOCKON)}`);
		}
		const extra = Object.keys(DEF.COMMANDS || {}).filter(k => !DEF.COMMANDS[k].hidden).map(k => c(k, DEF.COMMANDS[k].label, commandState(DEF.COMMANDS[k])));
		if (CLS.help) for (const h of CLS.help()) extra.push(c(h[0], h[1], h[2]));
		for (let i = 0; i < extra.length; i += 3) sendChat(`${DEF.CLASS_LABEL}: ${extra.slice(i, i + 3).join(' | ')}`);
	}
};

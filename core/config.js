'use strict';
// config.json and skill_data.json: defaults, loading, migration of old files, saving
const fs = require('fs');
const path = require('path');
const omni = require('../omni');

module.exports = (S) => {
	const {
		DEF, CLIENT_SKILLS, DEFAULT_SKILLS, modDir, FAMILIES, HAS_LOCKON, NAME, CMD, CONFIG_PATH, sharedPing, SKILL_DATA_PATH,
		CLIENT_DEFAULTS_PATH
	} = S;
	Object.assign(S, { saveConfig, saveSkillData, readLegacy, loadFiles });

	// per skill switch: name -> skill groups (placeholder names and shared entries use the short data key)
	const switchName = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');
	const SKILL_SWITCHES = {};
	const SWITCH_OF_GROUP = {};
	const SWITCH_LABEL = {};
	for (const [g, fam] of Object.entries(FAMILIES)) {
		if (!fam || fam.mode === 'passthrough') continue;
		const d = (DEFAULT_SKILLS || {})[fam.key];
		const full = d && d.name && !/^Skill \d/.test(d.name) && !d.name.includes('/') ? d.name : null;
		const name = switchName(full || fam.key);
		if (!name) continue;
		(SKILL_SWITCHES[name] = SKILL_SWITCHES[name] || []).push(Number(g));
		SWITCH_OF_GROUP[g] = name;
		if (!SWITCH_LABEL[name]) SWITCH_LABEL[name] = full ? full.replace(/\s*\(.*?\)/g, '') : name;
	}
	// a skill that had another name in an older version: its switch in the saved config and the old name in the command still count
	const OLD_NAMES = DEF.OLD_SWITCH_NAMES || {}; // { <name now>: <old name> }
	function oldSwitchName(name) { return SKILL_SWITCHES[OLD_NAMES[name]] ? undefined : OLD_NAMES[name]; }

	const DEFAULT_CONFIG = Object.assign({
		GLOBAL_LATENCY: 0,
		GLOBAL_LATENCY_DESCRIPTION: 'Your lowest usual ping in ms, cooldowns are shortened by it. Set it for all classes at once with !sp ping <ms>'
	}, HAS_LOCKON ? {
		INSTANT_LOCKON: true,
		INSTANT_LOCKON_DESCRIPTION: `Lock-on targets count right away, without waiting for the server. Party skills only take party members. Pets, summons and targets the server refused before (e.g. dungeon objects) are left out (!${CMD} lockon)`,
		PREDICT_LOCKON: true,
		PREDICT_LOCKON_DESCRIPTION: `Shows the cast after a lock-on right away. The targeting itself always comes from the server (!${CMD} lockcast)`
	} : {}, {
		AUTO_GLYPH_SYNC: true,
		AUTO_GLYPH_SYNC_DESCRIPTION: `Uses the glyphs the mod knows (speed, movement distance) and adapts when a glyph or buff makes a skill faster (!${CMD} glyphsync)`
	}, HAS_LOCKON ? {
		LOCKON_TIMEOUT_CANCEL: true,
		LOCKON_TIMEOUT_CANCEL_DESCRIPTION: 'A lock-on you hold until its time limit goes on cooldown. The mod cancels it just before that, so there is no cooldown',
		LOCKON_TIMEOUT_MARGIN: 1000,
		LOCKON_TIMEOUT_MARGIN_DESCRIPTION: 'How many ms before the time limit the lock-on is cancelled'
	} : {}, {
		GHOST_FIX: true,
		GHOST_FIX_DESCRIPTION: `Ends the animation if the server refuses the skill or does not answer within GHOST_TIMEOUT ms (!${CMD} ghost)`,
		GHOST_TIMEOUT: 1000,
		GHOST_TIMEOUT_DESCRIPTION: 'How long GHOST_FIX waits in ms, should be well above your ping',
		LOG_SKILLS: false,
		LOG_SKILLS_DESCRIPTION: 'Shows how long skills take on the server, in game and in the console (for development, only here in the file)',
		LEARN_MODE: false,
		LEARN_MODE_DESCRIPTION: `Writes skill times and distances from the server to skill_data.json (for development, only here in the file, then !${CMD} reload). Nothing is predicted while this is on!`
	}, DEF.OMNI ? {
		OMNI: false,
		OMNI_DESCRIPTION: `Omnidirectional skills: hold W / A / S / D and backsteps, Teleport Jaunt or dashes go that way. Same as the mod "omnidirectional", so remove that one if you use this. Other keys (e.g. AZERTY) for all classes: !sp omnikeys zqsd. Off by default (!${CMD} omni)`
	} : {}, DEF.EXTRA_CONFIG || {}, {
		SKILL_PREDICTION: Object.fromEntries(Object.keys(SKILL_SWITCHES).map(k => [k, true])),
		SKILL_PREDICTION_DESCRIPTION: `false = this skill works like without the mod, all others stay predicted. In game: !${CMD} disable <skill> / !${CMD} enable <skill>`
	});

	S.config = Object.assign({}, DEFAULT_CONFIG);
	S.skills = JSON.parse(JSON.stringify(DEFAULT_SKILLS));

	function saveConfig() {
		try { fs.writeFileSync(CONFIG_PATH, JSON.stringify(S.config, null, '\t'), 'utf8'); } catch (e) { console.error(`[${NAME}] Error while saving S.config.json:`, e); }
	}
	function saveSkillData() {
		try { fs.writeFileSync(SKILL_DATA_PATH, JSON.stringify(S.skills, null, '\t'), 'utf8'); } catch (e) { console.error(`[${NAME}] Error while saving skill_data.json:`, e); }
	}

	function readLegacy(file) {
		for (const dir of ((DEF.LEGACY || {}).dirs || [])) {
			const p = path.join(modDir, '..', dir, file);
			try { if (fs.existsSync(p)) return { data: JSON.parse(fs.readFileSync(p, 'utf8')), dir }; } catch (e) {}
		}
		return null;
	}
	function migrateLegacyConfig() {
		const old = readLegacy('config.json');
		if (!old) return null;
		const map = (DEF.LEGACY || {}).config || {};
		const out = {};
		for (const [k, v] of Object.entries(old.data)) {
			if (k.endsWith('_DESCRIPTION')) continue;
			const to = map[k] !== undefined ? map[k] : k;
			if (to && DEFAULT_CONFIG[to] !== undefined && !to.endsWith('_DESCRIPTION')) out[to] = v;
		}
		console.log(`[${NAME}] Settings taken over from ${old.dir}/config.json`);
		return out;
	}
	// Soaria
	function migrateLegacySkillData() {
		const old = readLegacy('skill_data.json');
		if (!old) return null;
		let out = old.data;
		if (typeof (DEF.LEGACY || {}).skillData === 'function') {
			try { out = DEF.LEGACY.skillData(old.data); } catch (e) { console.error(`[${NAME}] Old skill_data.json could not be converted:`, e); return null; }
		}
		console.log(`[${NAME}] Skill durations taken over from ${old.dir}/skill_data.json`);
		return out;
	}

	function loadFiles() {
		try {
			let legacy = null;
			const fresh = !fs.existsSync(CONFIG_PATH);
			if (fresh) legacy = migrateLegacyConfig();
			if (legacy || fs.existsSync(CONFIG_PATH)) {
				const loaded = legacy || JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
				S.config = Object.assign({}, DEFAULT_CONFIG, loaded);
				for (const key of Object.keys(DEFAULT_CONFIG)) {
					if (key.endsWith('_DESCRIPTION')) S.config[key] = DEFAULT_CONFIG[key];
				}

				const sw = (loaded.SKILL_PREDICTION && typeof loaded.SKILL_PREDICTION === 'object') ? loaded.SKILL_PREDICTION : {};
				S.config.SKILL_PREDICTION = Object.fromEntries(Object.keys(SKILL_SWITCHES).map(k => [k, (sw[k] !== undefined ? sw[k] : sw[oldSwitchName(k)]) !== false]));
				for (const key of Object.keys(S.config)) {
					if (DEFAULT_CONFIG[key] === undefined) delete S.config[key];
				}

				for (const cmd of Object.values(DEF.COMMANDS || {})) {
					const keys = cmd.keys || [];
					if (keys.length > 1 && keys.some(k => Boolean(S.config[k]) !== Boolean(S.config[keys[0]]))) {
						for (const k of keys) S.config[k] = Boolean(DEFAULT_CONFIG[keys[0]]);
					}
				}
			}
			if (fresh && sharedPing() !== null) S.config.GLOBAL_LATENCY = sharedPing();
			saveConfig();
		} catch (e) {
			console.error(`[${NAME}] Error while loading config.json:`, e);
		}

		try {
			S.skills = JSON.parse(JSON.stringify(DEFAULT_SKILLS));
			const loaded = fs.existsSync(SKILL_DATA_PATH) ? JSON.parse(fs.readFileSync(SKILL_DATA_PATH, 'utf8')) : migrateLegacySkillData();
			if (loaded) {
				for (const key of Object.keys(loaded)) {
					if (!S.skills[key] || !loaded[key] || typeof loaded[key] !== 'object') continue;

					for (const [prop, val] of Object.entries(loaded[key])) {
						if (prop === 'name' || S.skills[key][prop] === undefined) continue;
						if (Array.isArray(S.skills[key][prop]) ? (Array.isArray(val) && val.length === S.skills[key][prop].length && val.every(Number.isFinite))
							: (typeof val === typeof S.skills[key][prop])) S.skills[key][prop] = val;
					}
				}
			}

			for (const u of (DEF.MEASURED_UPDATES || [])) {
				const entry = S.skills[u.key];
				const same = (o) => JSON.stringify(o) === JSON.stringify(entry[u.prop]);
				if (entry && (u.old || []).some(same)) entry[u.prop] = Array.isArray(u.value) ? u.value.slice() : u.value;
			}
			// times of this client: values still at an old default follow, your own values stay
			if (Object.keys(CLIENT_SKILLS).length) {
				const text = (v) => JSON.stringify(v);
				let before = {};
				try { before = JSON.parse(fs.readFileSync(CLIENT_DEFAULTS_PATH, 'utf8')); } catch (e) {}
				for (const [key, values] of Object.entries(DEFAULT_SKILLS)) for (const prop of Object.keys(values)) {
					if ([DEF.DEFAULT_SKILLS, before].some(o => o[key] && text(o[key][prop]) === text(S.skills[key][prop]))) S.skills[key][prop] = JSON.parse(text(values[prop]));
				}
				if (text(before) !== text(DEFAULT_SKILLS)) fs.writeFileSync(CLIENT_DEFAULTS_PATH, JSON.stringify(DEFAULT_SKILLS, null, '\t'), 'utf8');
			}
			saveSkillData();
		} catch (e) {
			console.error(`[${NAME}] Error while loading skill_data.json:`, e);
		}
	}
	loadFiles();
	if (DEF.OMNI && S.config.OMNI) omni.start();

	Object.assign(S, { oldSwitchName, switchName, SKILL_SWITCHES, SWITCH_OF_GROUP, SWITCH_LABEL });
};

'use strict';
// what this instance works with: client rules, skill families, hooks, timers, file paths
const { ruleReader } = require('../clients');
const fs = require('fs');
const path = require('path');
const { DEFAULT_LOCK_DELAY, DEFAULT_RETRY_DELAYS, BLACKLIST, setGroupAlias } = require('./util');

module.exports = (S) => {
	const { dispatch, DEF, opts } = S;
	Object.assign(S, { sharedPing });
	// what the server of this client does differently (clients/<name>.js)
	const CLIENT = opts.client || {};
	const coreRule = ruleReader(CLIENT, 'core');
	setGroupAlias((CLIENT.groupAlias || {})[DEF.CMD]);
	for (const id of coreRule('classSkills', [])) BLACKLIST.delete(id); // rank 1 of a normal class skill there
	// skill times of this client instead of the defaults of the class
	const CLIENT_SKILLS = (CLIENT.skills || {})[DEF.CMD] || {};
	const DEFAULT_SKILLS = JSON.parse(JSON.stringify(DEF.DEFAULT_SKILLS));
	for (const [key, values] of Object.entries(CLIENT_SKILLS)) DEFAULT_SKILLS[key] = Object.assign(DEFAULT_SKILLS[key] || {}, JSON.parse(JSON.stringify(values)));
	const modDir = opts.modDir;
	const dataDir = opts.dataDir;
	try { fs.mkdirSync(dataDir, { recursive: true }); } catch (e) {}
	const GLOBAL_LOCK_DELAY = DEF.GLOBAL_LOCK_DELAY || DEFAULT_LOCK_DELAY;
	const RETRY_DELAYS = DEF.RETRY_DELAYS !== undefined ? DEF.RETRY_DELAYS : DEFAULT_RETRY_DELAYS;
	// skills this client has of another kind, or only this client has
	const FAMILIES = Object.assign({}, DEF.FAMILIES);
	for (const [g, fam] of Object.entries((CLIENT.families || {})[DEF.CMD] || {})) FAMILIES[g] = Object.assign({}, FAMILIES[g], fam);
	const famList = Object.values(FAMILIES);
	const HAS_LOCKON = famList.some(f => f.mode === 'lockon');
	const HAS_CHARGE = famList.some(f => f.mode === 'charge');

	const hooks = [];
	const hook = (...args) => {
		const h = dispatch.hook(...args);
		hooks.push(h);
		return h;
	};

	const CLS = {};

	S.destroyed = false;
	const timers = new Set();
	const setTimeout = (fn, ms) => {
		const h = global.setTimeout(() => {
			timers.delete(h);
			if (!S.destroyed) fn();
		}, ms);
		timers.add(h);
		return h;
	};
	const clearTimeout = (h) => {
		if (h === undefined || h === null) return;
		timers.delete(h);
		global.clearTimeout(h);
	};

	const NAME = DEF.NAME;
	const CMD = DEF.CMD;
	const JOB = DEF.JOB;
	const CONFIG_PATH = path.join(dataDir, 'config.json');
	const SHARED_PATH = path.join(modDir, 'data', 'shared.json');
	function sharedPing() {
		try { const v = Number(JSON.parse(fs.readFileSync(SHARED_PATH, 'utf8')).GLOBAL_LATENCY); return Number.isFinite(v) && v >= 0 ? v : null; } catch (e) { return null; }
	}
	const SKILL_DATA_PATH = path.join(dataDir, 'skill_data.json');
	const CLIENT_DEFAULTS_PATH = path.join(dataDir, 'skill_defaults.json');

	Object.assign(S, {
		CLIENT, coreRule, CLIENT_SKILLS, DEFAULT_SKILLS, modDir, dataDir, GLOBAL_LOCK_DELAY, RETRY_DELAYS, FAMILIES, HAS_LOCKON, hooks,
		hook, CLS, timers, setTimeout, clearTimeout, NAME, CMD, JOB, CONFIG_PATH, SKILL_DATA_PATH, CLIENT_DEFAULTS_PATH
	});
};

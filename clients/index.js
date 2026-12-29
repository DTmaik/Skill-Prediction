'use strict';
// Clients / servers the mod knows. One file per client: how it is recognised, its packets, its data folder and everything its server
// does differently from P31 (rules, skill times). core.js and classes/*.js never ask which client runs, only for a rule by its name:
// api.rule('name', <value on P31>). A new client = a new file here.
//
//   id           short name
//   name         for the bug report
//   match(c)     true = this client; c = what describe() returns
//   dataDir      settings / learned values, copied from data/ on the first start
//   definitions  true = needs the packet definitions (*.def) of this mod
//   packets      null, or what clients/packets.js has to translate: { label, newest, converters }
//   rules        { core: {...}, <class>: {...} }
//   skills       { <class>: { <skill>: { <value>: ... } } } instead of the defaults in classes/<class>.js
//   families     { <class>: { <group>: {...} } } skills of another kind than in classes/<class>.js, or new ones
//                byRank: { rank: times } for the ranks that differ
//   releases     { <class>: { <charge ID>: [release IDs] } } where they have another rank
//   chains       { <class>: { <group>: [sources] } } for the lists the classes keep themselves
const PROFILES = [
	require('./p115'),
	require('./alt'),
	require('./p31') // everything else
];

const ask = (fn) => { try { return fn(); } catch (e) { return undefined; } };
function describe(mod) {
	const inner = ask(() => mod.dispatch) || mod;
	const major = ask(() => mod.majorPatchVersion);
	return {
		protocol: Number(ask(() => inner.protocolVersion)) || 0,
		major: Number(major !== undefined ? major : ask(() => inner.majorPatchVersion)) || 0
	};
}

// Later patches without a file here run on the P31 rules. laterPatch: a skill may chain there where the old patches wait for the end, so it
// is not held back. (The 64-bit client of OSTO has an even newer protocol, but the server of P31.)
const laterPatch = (c) => (c.protocol ? c.protocol > 302664 && c.protocol < 387000 : c.major > 46 && c.major < 100);

function detect(mod) {
	const c = describe(mod), profile = PROFILES.find(p => ask(() => p.match(c))) || PROFILES[PROFILES.length - 1];
	return Object.assign({ protocol: c.protocol, laterPatch: !profile.chains && laterPatch(c) }, profile);
}

// rule('name', fallback) for one class (or 'core') on this client
const ruleReader = (client, group) => {
	const rules = ((client && client.rules) || {})[group] || {};
	return (name, fallback) => (rules[name] !== undefined ? rules[name] : fallback);
};

module.exports = { PROFILES, detect, describe, ruleReader };

'use strict';
// attack speed of a skill: buffs, glyphs, learned speeds
const { groupOf, subOf } = require('./util');

module.exports = (S) => {
	const { DEF, activeAbnormals } = S;
	Object.assign(S, { speedMult, knownGlyphSpeed, knownGlyphDistance, knownChargeGlyph, learnedSpeedFor, glyphFactor, resetGlyphFactors });

	function speedMult() {
		let m = 1;
		for (const [abn, mult] of Object.entries(DEF.SPEED_ABNORMALS || {})) {
			if (activeAbnormals.has(Number(abn))) m *= mult;
		}
		return m;
	}

	const isGlyph = (id) => S.glyphState[id] === true || S.glyphState[id] === 1;
	const glyphKey = (id) => `${groupOf(id)}:${subOf(id)}`;
	const learnedSpeed = {};
	const speedCandidates = {};
	const glyphFactors = {};
	const glyphCandidates = {};
	S.chargeCorrection = 1;
	S.corrCandidate = null; // charge correction seen once, taken when the next full stage agrees

	function knownGlyphSpeed(skillId) {
		if (!S.config.AUTO_GLYPH_SYNC) return 1;
		let m = 1;
		const g = groupOf(skillId);
		const used = new Set();
		for (const [crest, eff] of Object.entries(DEF.GLYPHS || {})) {
			if (!eff.speed || !(eff.groups || []).includes(g) || (eff.subs && !eff.subs.includes(subOf(skillId))) || !isGlyph(Number(crest))) continue;
			if (eff.exclusive) { if (used.has(eff.exclusive)) continue; used.add(eff.exclusive); }
			m *= eff.speed;
		}
		return m;
	}
	// glyphs that change how far a skill moves the character (e.g. less recoil)
	function knownGlyphDistance(skillId) {
		if (!S.config.AUTO_GLYPH_SYNC) return 1;
		let m = 1;
		const g = groupOf(skillId);
		for (const [crest, eff] of Object.entries(DEF.GLYPHS || {})) {
			if (!eff.distance || !(eff.groups || []).includes(g) || (eff.subs && !eff.subs.includes(subOf(skillId))) || !isGlyph(Number(crest))) continue;
			m *= eff.distance;
		}
		return m;
	}
	function knownChargeGlyph() {
		if (!S.config.AUTO_GLYPH_SYNC) return 1;
		let m = 1;
		const used = new Set();
		for (const [crest, eff] of Object.entries(DEF.GLYPHS || {})) {
			if (!eff.charge || !isGlyph(Number(crest))) continue;
			if (eff.exclusive) { if (used.has(eff.exclusive)) continue; used.add(eff.exclusive); }
			m *= eff.charge;
		}
		return m;
	}
	// DTmaik
	function learnedSpeedFor(skillId) {
		return S.config.AUTO_GLYPH_SYNC ? (learnedSpeed[glyphKey(skillId)] || 1) : 1;
	}
	function glyphFactor(id) {
		return S.config.AUTO_GLYPH_SYNC ? (glyphFactors[glyphKey(id)] || 1) : 1;
	}
	function resetGlyphFactors(reason) {
		const had = Object.keys(glyphFactors).length + Object.keys(learnedSpeed).length > 0 || S.chargeCorrection !== 1;
		for (const k of Object.keys(glyphFactors)) delete glyphFactors[k];
		for (const k of Object.keys(glyphCandidates)) delete glyphCandidates[k];
		for (const k of Object.keys(learnedSpeed)) delete learnedSpeed[k];
		for (const k of Object.keys(speedCandidates)) delete speedCandidates[k];
		S.chargeCorrection = 1;
		S.corrCandidate = null;
		if (had) S.recordPacket('MOD', 'Learned glyph factors reset', { reason });
	}

	Object.assign(S, { isGlyph, glyphKey, learnedSpeed, speedCandidates, glyphFactors, glyphCandidates });
};

'use strict';
// cooldowns, buffs, glyphs and attack speed as the server sends them
const { groupOf, getSkillId } = require('./util');

module.exports = (S) => {
	const {
		dispatch, DEF, hook, disabSkill, activeAbnormals, unlock, resetGlyphFactors, sendChat, formatState, tryHookMain, skillLabel,
		skillFired
	} = S;
	Object.assign(S, { listActiveGlyphs });
	const cooldownUntil = {};

	// order -1000: reset popup mods (skill-resets) block the server reset message; their hooks are older than ours (we hook at login)
	tryHookMain('S_CREST_MESSAGE', 2, { order: -1000 }, (event) => {
		if (!S.enabled || event.type !== 6) return;
		const g = groupOf(Number(getSkillId(event.skill)));
		for (const k of Object.keys(cooldownUntil)) if (groupOf(Number(k)) === g) delete cooldownUntil[k];
		for (const k of Object.keys(disabSkill)) if (k.split(':')[0] === String(g)) unlock(k);
		S.recordPacket('S->C', 'S_CREST_MESSAGE (skill reset)', { skill: skillLabel(Number(getSkillId(event.skill))) });
	});
	hook('S_START_COOLTIME_SKILL', 3, (event) => {
		cooldownUntil[getSkillId(event.skill)] = Date.now() + Math.max(0, event.cooldown);
		if (S.enabled && event.cooldown > 0) skillFired(groupOf(getSkillId(event.skill)), 'cooldown');
		if (!S.enabled || !S.config.GLOBAL_LATENCY) return;
		event.cooldown = Math.max(0, event.cooldown - S.config.GLOBAL_LATENCY);
		return true;
	});

	// also while switched off: otherwise buffs and stances are unknown after switching back on
	hook('S_ABNORMALITY_BEGIN', 3, (event) => {
		if (event.target !== S.cid) return;
		activeAbnormals.add(Number(event.id));
		if (S.enabled && S.abnLog) showAbnormal(event, true);
	});
	hook('S_ABNORMALITY_END', 1, (event) => {
		if (event.target !== S.cid) return;
		activeAbnormals.delete(Number(event.id));
		if (S.enabled && S.abnLog) showAbnormal(event, false);
	});

	S.abnLog = false;
	const abnNames = {};
	async function abnormalName(id) {
		if (abnNames[id] !== undefined) return abnNames[id];
		let name = '';
		try {
			if (typeof dispatch.queryData === 'function') {
				const node = await dispatch.queryData('/StrSheet_Abnormality/String@id=?/', [Number(id)], false, false, ['id', 'name']);
				if (node && node.attributes && node.attributes.name) name = String(node.attributes.name);
			}
		} catch (e) {  }
		abnNames[id] = name;
		return name;
	}
	function showAbnormal(event, begin) {
		const id = Number(event.id);
		const after = S.lastSkill && S.lastSkill !== 1 ? skillLabel(S.lastSkill) : '-';
		const dur = begin ? Number(event.duration) : 0;
		abnormalName(id).then((name) => {
			sendChat(begin
				? `Buff <font color="#FFD700">${id}</font> ${name || '(name unknown)'}: <font color="#00FF88">ON</font> ${dur > 0 && dur < 2000000000 ? (dur / 1000).toFixed(1) + ' s' : 'permanent'} | last skill ${after}`
				: `Buff <font color="#FFD700">${id}</font> ${name || '(name unknown)'}: <font color="#FF5555">OFF</font> | last skill ${after}`);
		});
	}
	const crestEnabled = (c) => Boolean(c.enable !== undefined ? c.enable : c.enabled);
	hook('S_CREST_INFO', 2, (event) => {
		S.glyphState = {};
		for (const c of (event.crests || event.glyphs || [])) S.glyphState[c.id] = crestEnabled(c);
		resetGlyphFactors('glyph list received');
		if (S.glyphLog) listActiveGlyphs('Glyph list received');
	});
	hook('S_CREST_APPLY', 2, (event) => {
		const before = Boolean(S.glyphState[event.id]);
		S.glyphState[event.id] = crestEnabled(event);
		resetGlyphFactors('glyph changed');
		if (S.glyphLog && before !== S.glyphState[event.id]) showGlyph(event.id, S.glyphState[event.id]);
	});

	S.glyphLog = false;
	const glyphNames = {};
	async function glyphName(id) {
		if (glyphNames[id] !== undefined) return glyphNames[id];
		let name = '';
		try {
			if (typeof dispatch.queryData === 'function') {
				const node = await dispatch.queryData('/StrSheet_Crest/String@id=?/', [Number(id)], false, false, ['id', 'name']);
				if (node && node.attributes && node.attributes.name) name = String(node.attributes.name);
			}
		} catch (e) {  }
		if (!name) {
			const known = (DEF.GLYPHS || {})[id];
			name = known && known.name ? known.name : '';
		}
		glyphNames[id] = name;
		return name;
	}
	function showGlyph(id, on) {
		glyphName(id).then((name) => {
			const known = (DEF.GLYPHS || {})[id];
			sendChat(`Glyph <font color="#FFD700">${id}</font> ${name || '(name unknown)'}: ${formatState(on)}${known ? ' <font color="#AAAAAA">(known to the mod)</font>' : ''}`);
		});
	}
	function listActiveGlyphs(title) {
		const ids = Object.keys(S.glyphState).filter(k => S.glyphState[k]).map(Number).sort((a, b) => a - b);
		if (!ids.length) return sendChat(`${title}: no active glyphs known yet (the server sends them at login or when you change one)`);
		Promise.all(ids.map(id => glyphName(id).then(name => `${id} ${name || '?'}`))).then((list) => {
			sendChat(`${title}, ${ids.length} active:`);
			for (let i = 0; i < list.length; i += 4) sendChat(list.slice(i, i + 4).join(' | '));
		});
	}
	hook('C_CREST_APPLY', 2, (event) => {
		S.glyphState[event.id] = crestEnabled(event);
	});

	try {
		hook('C_CREST_DISAPPLY_ALL', 1, (event) => {
			if (event.accept === false) return;
			S.glyphState = {};
			resetGlyphFactors('all glyphs removed');
		});
	} catch (e) {
		try { hook('C_CREST_DISAPPLY_ALL', 'event', () => { S.glyphState = {}; resetGlyphFactors('all glyphs removed'); }); } catch (e2) {}
	}
	hook('S_PLAYER_STAT_UPDATE', 11, (event) => {
		// also while switched off: otherwise the attack speed is stale after switching back on
		if (!event.attackSpeed) return;
		S.aspdKnown = true;

		// aspdBase (clients/*.js): what the server divides by when it is not the base in this packet
		S.aspd = (event.attackSpeedBonus + event.attackSpeed) / (((S.CLIENT || {}).aspdBase || {})[DEF.CMD] || DEF.ASPD_BASE || event.attackSpeed);
	});

	Object.assign(S, { cooldownUntil, crestEnabled });
};

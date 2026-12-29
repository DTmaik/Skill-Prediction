'use strict';
// measures the server: real speed and length of skills
const { subOf, getSkillId } = require('./util');

module.exports = (S) => {
	const {
		DEF, CLS, saveSkillData, familyDef, glyphKey, learnedSpeed, speedCandidates, glyphFactors, glyphCandidates, knownGlyphDistance,
		debugChat, sendChat, skillLabel, scheduleActionEnd, predictedSubs, isPredictedServerSkill, durationOf
	} = S;
	Object.assign(S, { aspdFromServer, serverSpeedCheck, measureServerEnd });

	const serverActions = {};

	const dataKeyOf = (fam, sub) => (fam.keys && fam.keys[sub] !== undefined ? fam.keys[sub] : fam.key);
	function learnTarget(id) {
		const fam = familyDef(id);
		if (!fam) return null;
		if (CLS.learnTarget) {
			const t = CLS.learnTarget(id, fam);
			if (t !== undefined) return t;
		}
		const sub = subOf(id);
		const key = dataKeyOf(fam, sub);
		const data = S.skills[key];
		if (!data) return null;
		if (fam.extraSubs && fam.extraSubs[sub]) return fam.extraSubs[sub].prop ? { key: dataKeyOf(fam, fam.extraSubs[sub].keySub || 0), prop: fam.extraSubs[sub].prop } : null;
		switch (fam.mode) {
			case 'simple': {
				const ch = (fam.chains || []).find(c => sub === c.sub || sub === c.sub + 1);
				if (ch && !(fam.subs || [0]).includes(sub)) return { key: dataKeyOf(fam, 0), prop: ch.durationKey || 'chainDuration' };
				return predictedSubs(fam).includes(sub) ? { key, prop: 'duration', dist: data.distance !== undefined } : null;
			}
			case 'combo': return predictedSubs(fam).includes(sub) && Array.isArray(data.durations) ? { key, prop: 'durations', index: Math.min(sub, data.durations.length - 1) } : null;
			case 'stages': return (fam.subs || [0]).includes(sub) ? { key, prop: 'stages', stageList: true } : null;
			case 'jaunt': return sub === 0 ? { key, prop: 'stages', stageList: true } : null;
			case 'charge': return (fam.releaseSubs || [10, 11, 12]).includes(sub) ? { key, prop: 'releaseDuration' } : null;
			case 'hold': return sub === (fam.releaseSub || 11) ? { key, prop: 'releaseDuration' } : null;
			case 'chain': return sub === (fam.chainSub || 30) ? { key, prop: 'duration' } : null;
			case 'lockon':
				if (sub !== (fam.castSub || 10)) return null;
				return Array.isArray(data.stages) ? { key, prop: 'stages', stageList: true } : { key, prop: 'duration' };
			default: return null;
		}
	}

	function baseDurationFor(id) {
		const t = learnTarget(id);
		if (!t || t.stageList) {
			const fam = familyDef(id);
			return fam && t ? durationOf(fam, subOf(id)) : 0;
		}
		const fam = familyDef(id), own = fam && fam.byRank && t.key === fam.key && fam.byRank[fam.rank];
		const data = own ? Object.assign({}, S.skills[t.key], own) : S.skills[t.key];
		if (!data) return 0;
		const v = t.index !== undefined ? (data[t.prop] || [])[t.index] : data[t.prop];
		return Number(v) || 0;
	}

	function autoGlyphSync(id, measured) {
		if (!S.config.AUTO_GLYPH_SYNC || !isPredictedServerSkill(id)) return;
		const base = baseDurationFor(id);
		if (!base || base < 300) return;
		const ratio = measured / base;
		const key = glyphKey(id);
		if (Math.abs(ratio - 1) <= 0.03) {
			if (glyphFactors[key]) delete glyphFactors[key];
			delete glyphCandidates[key];
			return;
		}
		if (Math.abs(ratio - 1) < 0.06 || ratio < 0.4 || ratio > 1.6) return;
		const prev = glyphCandidates[key];
		glyphCandidates[key] = ratio;
		if (prev === undefined || Math.abs(prev - ratio) > 0.04) return;
		const f = Math.round(((prev + ratio) / 2) * 1000) / 1000;
		if (glyphFactors[key] && Math.abs(glyphFactors[key] - f) < 0.02) return;
		glyphFactors[key] = f;
		debugChat(`Detected: ${skillLabel(id)} runs with factor ${f} (${f < 1 ? Math.round((1 / f - 1) * 100) + ' % faster' : 'slower'}) - now taken into account`);
	}

	// attack speed still unknown (mod reloaded, no stat update since): the server stage of our own prediction shows it
	function aspdFromServer(event, sid) {
		const a = S.action;
		if (S.aspdKnown || !a || a.finished || a.isCharge || a.fixedSpeed || a.skillId !== sid || event.stage !== 0) return;
		const sv = Number(event.speed) || 0;
		if (sv <= 0 || !a.speed) return;
		const ratio = sv / a.speed;
		S.aspdKnown = true;
		if (ratio < 0.5 || ratio > 2.5 || Math.abs(ratio - 1) <= 0.02) return;
		const was = S.aspd;
		S.aspd *= ratio;
		a.baseSpeed *= ratio;
		S.recordPacket('MOD', 'Attack speed taken from the server stage', { skill: skillLabel(sid), was: was.toFixed(3), now: S.aspd.toFixed(3) });
	}

	function serverSpeedCheck(event, sid) {
		const a = S.action;
		if (!S.config.AUTO_GLYPH_SYNC || !a || a.finished || a.isCharge || a.shownFixed || a.skillId !== sid || event.stage !== 0) return;
		const sv = Number(event.speed) || 0;
		if (sv <= 0 || !a.baseSpeed) return;
		const key = glyphKey(sid);
		const ratio = Math.round((sv / a.baseSpeed) * 1000) / 1000;
		if (ratio < 0.5 || ratio > 2) return;
		if (DEF.NO_SPEED_LEARN) {
		} else if (Math.abs(ratio - 1) <= 0.02) {
			delete learnedSpeed[key];
			delete speedCandidates[key];
		} else {
			const prev = speedCandidates[key];
			speedCandidates[key] = ratio;
			if (prev !== undefined && Math.abs(prev - ratio) <= 0.02) learnedSpeed[key] = ratio;
		}

		if (Math.abs(sv / a.speed - 1) > 0.02) {
			S.recordPacket('MOD', 'Speed corrected by server', { skill: skillLabel(sid), ours: a.speed.toFixed(3), server: sv.toFixed(3) });
			a.speed = sv;
			scheduleActionEnd(a, Math.max(50, a.normDuration / sv));
		}
	}

	// Abdull
	// how long the server played a skill to its end the last 3 times (attack speed 1.0)
	const serverLengths = {};
	// the shortest and longest of them (ours without any); a single odd one must not hold the next skills back
	S.serverLengthRange = (sid, ours) => {
		const seen = serverLengths[sid] || [];
		const min = seen.length > 1 ? Math.min(...seen) : Math.min(ours, ...seen);
		return [min, Math.min(Math.max(ours, ...seen), Math.max(ours, min + 80))];
	};
	function measureServerEnd(event) {
		const rec = serverActions[event.id];
		delete serverActions[event.id];
		if (!rec || rec.id !== getSkillId(event.skill)) return;
		const elapsed = Date.now() - rec.start;
		const measured = Math.round(elapsed * rec.speed);
		if (event.type === 0 && measured >= 100) {
			const seen = serverLengths[rec.id] = serverLengths[rec.id] || [];
			seen.push(measured);
			if (seen.length > 3) seen.shift();
		}
		const dx = event.loc.x - rec.loc.x;
		const dy = event.loc.y - rec.loc.y;
		const along = Math.round(dx * Math.cos(rec.w) + dy * Math.sin(rec.w));
		const target = learnTarget(rec.id);
		const data = target ? S.skills[target.key] : null;

		if (S.config.LOG_SKILLS) {
			const tag = event.type === 0 ? '<font color="#00FF88">[FULL]</font>' : `<font color="#FFAA00">[END type=${event.type}]</font>`;
			sendChat(`${tag} ${skillLabel(rec.id)}: ${measured} ms at speed 1.0 | distance ${along}${rec.stages.length > 1 ? ' | stages ' + rec.stages.map(t => Math.round(t * rec.speed)).join('/') : ''}`);
		}
		if (event.type === 0 && !S.config.LEARN_MODE && measured >= 100 && measured <= 15000) autoGlyphSync(rec.id, measured);
		if (!S.config.LEARN_MODE || !target || event.type !== 0 || measured < 100 || measured > 15000) return;

		const smooth = (oldVal, val) => (oldVal > 0 ? Math.round(oldVal * 0.4 + val * 0.6) : val);
		if (target.stageList) {
			const offs = rec.stages.map(t => Math.round(t * rec.speed));
			if (offs.length !== data.stages.length) return;
			const lens = offs.map((o, i) => (i + 1 < offs.length ? offs[i + 1] : measured) - o);
			data.stages = data.stages.map((old, i) => smooth(old, lens[i]));
		} else if (target.index !== undefined) {
			data[target.prop][target.index] = smooth(data[target.prop][target.index], measured);
		} else {
			data[target.prop] = smooth(data[target.prop], measured);
		}
		if (target.dist && Math.abs(along) > 30) data.distance = smooth(Math.abs(data.distance || 0), Math.round(Math.abs(along) / knownGlyphDistance(rec.id))) * Math.sign(along);
		saveSkillData();
		sendChat(`<font color="#00FF88">[Learn]</font> ${data.name} updated in skill_data.json`);
	}

	Object.assign(S, { serverActions });
};

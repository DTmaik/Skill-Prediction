'use strict';
// chat messages, names for messages, optional hooks
const { subOf, groupOf } = require('./util');

module.exports = (S) => {
	const { dispatch, DEF, hook, NAME, familyDef } = S;
	Object.assign(S, { debugChat, sendChat, tryHookMain, skillLabel });

	function debugChat(msg) {
		if (S.showDebug) sendChat(`<font color="#AAAAAA">[Debug]</font> ${msg}`);
	}

	function sendChat(msg, toConsole = false) {
		if (toConsole) console.log(`[${NAME}] ${String(msg).replace(/<[^>]*>/g, '')}`);

		msg = String(msg);
		const last = msg.lastIndexOf('</font>');
		if (last >= 0 && msg.slice(last + 7).trim()) msg = `${msg.slice(0, last + 7)}<font color="#FFFFFF">${msg.slice(last + 7)}</font>`;
		const text = `<font color="${DEF.COLOR || '#56B4E9'}">[${NAME}]</font> <font color="#FFFFFF">${msg}</font>`;
		try {
			if (dispatch.command && typeof dispatch.command.message === 'function') return dispatch.command.message(text);
		} catch (e) {}
		try {
			dispatch.toClient('S_CHAT', 2, { channel: 24, authorID: 0n, unk1: 0, gm: 0, unk2: 0, authorName: NAME, message: text });
		} catch (e) {}
	}
	const formatState = (s) => (s ? '<font color="#00FF88">ON</font>' : '<font color="#FF5555">OFF</font>');

	function tryHookMain(name, version, opts, cb) {
		if (typeof opts === 'function') { cb = opts; opts = null; }
		try { if (opts) hook(name, version, opts, cb); else hook(name, version, cb); } catch (e) {  }
	}

	function skillLabel(id) {
		if (!id) return String(id);
		const fam = familyDef(id);
		if (!fam) return String(id);
		const data = S.dataOf(fam, subOf(id));
		return `${id} (${data ? data.name : (fam.label || fam.key || 'group ' + groupOf(id))}${subOf(id) ? ' #' + subOf(id) : ''})`;
	}

	Object.assign(S, { formatState });
};

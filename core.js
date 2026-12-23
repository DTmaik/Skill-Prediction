'use strict';
// Abdull
// The prediction of one class. The parts are in core/*.js, by topic. They share one object S:
//   - state that changes is only there: S.action, S.charge, S.config ... (core/state.js and the part it belongs to)
//   - functions and constants of parts that ran before are taken out of S at the top of a file, later ones are called as S.name()
// The order below is the order they run in (hooks of one packet are called in the order they were added).
const PARTS = [
	require('./core/setup'),
	require('./core/config'),
	require('./core/state'),
	require('./core/speed'),
	require('./core/log'),
	require('./core/action'),
	require('./core/requests'),
	require('./core/rules'),
	require('./core/predict'),
	require('./core/charge'),
	require('./core/press'),
	require('./core/hold'),
	require('./core/learn'),
	require('./core/server'),
	require('./core/refuse'),
	require('./core/position'),
	require('./core/cancel'),
	require('./core/lockon'),
	require('./core/buffs'),
	require('./core/character'),
	require('./core/commands'),
	require('./core/report'),
	require('./core/api')
];

module.exports = function createPrediction(dispatch, DEF, opts) {
	const S = { dispatch, DEF, opts };
	for (const part of PARTS) part(S);
	return S.instance;
};
// DTmaik

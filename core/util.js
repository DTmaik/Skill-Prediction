'use strict';
// constants and small helpers without state

const DEFAULT_LOCK_DELAY = 250;
const DEFAULT_RETRY_DELAYS = [25, 50, 75, 100, 150, 200];
const RETRY_ECHO_WINDOW = 1500;
const FAKE_FAMILY_WINDOW = 2000;
const CHAIN_WINDOW = 250;

const ATKID_KEY = '__skillPredictionActionId';
// one action ID counter for all classes and reloads: the client ignores an ID it has seen before
function nextActionId() {
	const cur = global[ATKID_KEY];
	if (!Number.isFinite(cur) || cur < 0xF0000000 || cur > 0xFEFEFFEE) global[ATKID_KEY] = 0xFEFEFFEE - (Date.now() % 0x00F00000);
	return --global[ATKID_KEY];
}

// gate protection (hidden !<class> gate): moving skills stop where the server stops them; on until the Toolbox restarts
const gate = { on: true };

const BLACKLIST = new Set([
	110100, 111110, 111111, 111112, 111113, 111114, 111115, 111116, 111117, 111118, 111119, 111120, 111121, 111122, 111124, 111125,
	111126, 111127, 111128, 111129, 111130, 111131, 111134, 111135, 111139, 111140, 111143, 111144, 111145, 111190, 111191, 111193,
	111194, 111195, 111197, 111199, 111202, 111203, 116001, 116002, 116003, 116004, 117002, 117003, 140100, 460100, 480100, 900001,
	111136, 111137, 111138, 111141, 111142, 111147, 111149, 111150, 111151, 111152, 111153, 111154, 111155, 111156, 111157, 111158,
	211141, 211150, 111123, 111132, 111133, 111146, 111148, 111192, 111196, 111198, 211145, 111159, 111160, 111161, 111162, 111163,
	111164, 111165, 111166, 111168, 111169, 111170, 111171, 111172, 111173, 111174, 111175, 111176, 111177, 111178, 111179, 111180,
	111204, 111205, 111206, 111207, 111208, 111209, 111210, 111211, 111212, 111214, 111215, 111216, 111217, 111218, 111219, 111220,
	111221, 111222, 111223, 111224, 111225, 111226, 111227, 111228, 111229, 111230, 111231, 111232, 111233, 111234, 111235, 111236,
	111237, 111238, 111239, 111241, 111242, 111243, 111244, 111245, 111246, 111247, 111248, 111249, 111250, 111251, 111252, 111253,
	111254, 111255, 111256, 111257, 111258, 111259, 111260, 111261, 111262, 111263, 111264, 111265, 111266, 111267, 111268, 111269,
	111270, 111271, 111272, 111273, 111274, 111275, 111276, 111277, 111278, 111279, 111280, 111281, 111282, 111283, 111284, 111285,
	111286, 111287, 111288, 111289, 111290, 111291, 111292, 111293, 111294, 111295, 111296, 111297, 111298, 111299, 111301, 111302
]);

const getSkillId = (skill) => (skill && typeof skill === 'object') ? Number(skill.id) : Number(skill);
// some clients: the server plays a variant of a skill under another group, it counts as the group it belongs to (clients/*.js: groupAlias)
let groupAlias = {};
function setGroupAlias(map) { groupAlias = map || {}; }
const groupOf = (id) => { const g = Math.floor(id / 10000); return groupAlias[g] || g; };
const subOf = (id) => id % 100;
const baseOf = (id) => Math.floor(id / 100) * 100;
const isPlayerSkill = (skill) => {
	const id = getSkillId(skill);
	const typeOk = (skill && typeof skill === 'object' && skill.type !== undefined) ? skill.type === 1 : true;
	return typeOk && id > 0 && id < 1000000;
};

module.exports = {
	DEFAULT_LOCK_DELAY, DEFAULT_RETRY_DELAYS, RETRY_ECHO_WINDOW, FAKE_FAMILY_WINDOW, CHAIN_WINDOW, ATKID_KEY, nextActionId, gate,
	BLACKLIST, getSkillId, setGroupAlias, groupOf, subOf, baseOf, isPlayerSkill
};

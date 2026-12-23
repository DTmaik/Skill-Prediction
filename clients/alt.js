'use strict';
// 32-bit client with some timings of its own, packets like P31
module.exports = {
	id: 'alt',
	name: '32-bit client',
	match: (c) => c.protocol >= 289000 && c.protocol < 300000,
	dataDir: 'data-alt',
	definitions: true,
	packets: null,
	rules: {
		zerk: {
			// Raze / Flatten are ignored during the whole Vampiric Blow chain and the Thunder Strike / Cyclone release: ms (attack speed
			// 1.0) until it is over
			noReleaseChain: true,
			vampChainEnd: 1930,
			releaseEnd: 1740,
			statUpdateVersion: 12 // one more field at the end of S_PLAYER_STAT_UPDATE
		},
		lancer: {
			noLockdownChain: true, // Spring Attack / Wallop are ignored during Lockdown Blow
			backstepFixed: 652,
			// earliest point of the skill (attack speed 1.0) where the server takes a block
			blockFrom: { '4:0': 1392, '10:0': 727, '21:0': 730, '25:30': 1205 },
			blockId: 20100
		},
		archer: { salvoGaps: { first: 250, hit: 162, release: 182 }, rapidFireGaps: { first: 250, hits: 7 } },
		gunner: { burstCopies: [16, 32] },
		sorc: { fireblastHoldFrom: 3000, castEndWait: 10 },
		slayer: { dbCopies: [16, 32] }
	},
	skills: {
		zerk: {
			// two stages like Unchained Anger
			enrage: { name: 'Enrage', stages: [1006, 569] },
			tenacity: { stages: [500, 700] },
			mockingShout: { stages: [295, 1093] },
			evasiveRoll: { duration: 898 },
			lethalStrike: { releaseDuration: 1485 },
			infuriate: { name: 'Infuriate', duration: 1560 },
			// whole length on the server (attack speed 1.0). Too short = the next skill gets there before the end and is ignored
			combo: { durations: [1112, 930, 1112, 1825] },
			thunderStrike: { releaseDuration: 1750 },
			flatten: { chainDuration: 2345 },
			cyclone: { spinDuration: 366, endDuration: 967 },
			leapingStrike: { duration: 2205 },
			unchainedAnger: { stages: [1022, 550] },
			evasiveSmashRoll: { duration: 1010 },
			evasiveSmashHit: { duration: 1633 },
			tackle: { duration: 1012 },
			axeCounter: { duration: 650 },
			punishingStrike2: { duration: 792 }
		},
		lancer: {
			challengingShout: { duration: 2203 },
			combo: { durations: [650, 1020, 1815] },
			springAttack: { duration: 2799 },
			wallop: { chainDuration: 1908 },
			shieldBarrage2: { duration: 800 },
			secondWind: { duration: 702 }, adrenalineRush: { duration: 702 },
			pledgeOfProtection: { duration: 1000 },
			menacingWave: { stages: [690, 808] },
			ironWill: { duration: 802 }
		},
		slayer: { eviscerate: { duration: 1955 }, elbow: { duration: 1205 } },
		sorc: { manaBarrier: { duration: 630 }, timeGyre: { duration: 702 } },
		warrior: { deathFromAbove: { duration: 2060 }, leapingStrike: { duration: 1700 }, traverseCut: { chainDuration: 2680 } },
		reaper: { pendulumStrike: { duration: 980, chainDuration: 980 } },
		priest: { prayerOfPeace: { stages: [936, 950, 839] }, tripleNemesis: { durations: [1000, 1200, 1687] }, guardianSanctuary: { name: 'Guardian Sanctuary', duration: 695 }, divinePrayer: { name: 'Divine Prayer', stages: [1293, 890] } },
		mystic: {
			metamorphicBlast: { duration: 848 },
			corruptionRing: { recallDuration: 1293 },
			curseOfExhaustion: { duration: 702 },
			mire: { duration: 996 },
			volleyOfCurses: { name: 'Volley of Curses (cast)', stages: [796, 996] },
			curseOfConfusion: { name: 'Curse of Confusion (cast)', duration: 690 },
			contagion: { name: 'Contagion (cast)', duration: 1021 },
			titanicWrath: { name: 'Titanic Wrath', duration: 1291 },
			titanicFavor: { name: 'Titanic Favor (cast)', duration: 1945 },
			arunsCleansing: { name: "Arun's Cleansing Touch (cast)", duration: 790 }
		}
	},
	families: {
		zerk: { 33: { key: 'infuriate', mode: 'simple', serverSubs: [30] }, 42: { key: 'enrage', mode: 'stages', retry: [35, 75], selfLock: 0 } },
		// hit 7: its copies always come late enough
		archer: { 8: { subs: [0, 1, 2, 3, 4, 5, 6], bySub: { 6: { retry: [35, 75, 115, 160] } } } },
		priest: { 29: { hitFrom: { 1: 715, 2: 615 } }, 31: { key: 'guardianSanctuary', mode: 'simple', fixedSpeed: true, clientMoving: true, walk: true }, 32: { key: 'divinePrayer', mode: 'stages', fixedSpeed: true, walk: true } },
		mystic: {
			2: { extraSubs: { 12: { prop: 'recallDuration', start: true } } },
			3: { key: 'titanicWrath', mode: 'simple' },
			5: { predictCast: true },
			9: { predictCast: true },
			24: { predictCast: true, fixedSpeed: true, moving: true },
			31: { predictCast: true, fixedSpeed: true, moving: true },
			41: { predictCast: true }
		}
	}
};

'use strict';
// Patch 31 (32-bit): the client everything else is measured against, what is listed here is not checked on the others
module.exports = {
	id: 'p31',
	name: '32-bit (P31 client)',
	match: () => true,
	dataDir: 'data',
	definitions: true,
	packets: null,
	rules: {
		lancer: {
			// earliest point of the skill (attack speed 1.0) where the server takes a block
			blockFrom: { '4:0': 1392, '10:0': 727, '21:0': 730, '25:30': 1200 }
		},
		gunner: {
			burstCopies: [16, 32], // Burst Fire: every shot is asked for again after these times
			// Blast after Scattershot (chain or normal): the client asks a few ms too early
			scatterChainBlastFrom: 1130,
			scatterBlastFrom: 1136,
			scatterBlastMax: 40,
			// a skill after the Replenishment chain: the same
			replenishChainNextFrom: 710,
			replenishChainNextMax: 40,
			noScatterChainAfter: [6] // Time Bomb -> Scattershot: the server runs the normal one, like Replenishment after Time Bomb
		},
		// Final Salvo hits: ms after the previous one (+ 8 ms margin)
		// Rapid Fire: earliest hit 2, and hit 7 comes like the others
		archer: { salvoGaps: { first: 250, hit: 162, release: 182 }, rapidFireGaps: { first: 250, hits: 7 } },
		// Fireblast: the client asks for the next skill before the server is done, it would be ignored
		// The server is done with a cast up to 15 ms after our end
		sorc: { fireblastHoldFrom: 3000, castEndWait: 10 },
		// Distant Blade hit 3 -> (Ultimate) Overhand Strike is no chain
		// Distant Blade: a held hit is asked for again after these times
		slayer: { ohsNoChainAfter: ['14:2'], dbCopies: [16, 32] },
		// earliest point (attack speed 1.0) for these chains and rolls, before that they are refused or ignored
		warrior: { chainMin: [{ group: 28, from: '18', ms: 425 }, { group: 2, from: '18', ms: 460 }, { group: 2, from: '11', ms: 530 }, { group: 29, from: '17', ms: 505 }] }
	},
	skills: {
		// Pendulum Strike, whole length
		reaper: { pendulumStrike: { duration: 980, chainDuration: 980 } },
		zerk: {
			tenacity: { stages: [500, 700] },
			mockingShout: { stages: [300, 1085] },
			infuriate: { name: 'Infuriate', duration: 1560 },
			// whole length on the server (attack speed 1.0). Too short = the next skill gets there before the end and is ignored
			combo: { durations: [1112, 930, 1112, 1825] },
			thunderStrike: { releaseDuration: 1745 },
			flatten: { chainDuration: 2345 },
			cyclone: { spinDuration: 366, endDuration: 967 },
			leapingStrike: { duration: 2205 },
			unchainedAnger: { stages: [1022, 540] },
			evasiveSmashRoll: { duration: 1022 },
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
		// a bit longer on the server than in the client
		warrior: { deathFromAbove: { duration: 2060 }, leapingStrike: { duration: 1700 }, traverseCut: { chainDuration: 2680 } },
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
		zerk: { 33: { key: 'infuriate', mode: 'simple', serverSubs: [30] } },
		archer: { 8: { subs: [0, 1, 2, 3, 4, 5, 6] } },
		// Triple Nemesis: earliest point for hit 2 and 3
		priest: { 29: { hitFrom: { 1: 715, 2: 615 } }, 31: { key: 'guardianSanctuary', mode: 'simple', fixedSpeed: true, clientMoving: true, walk: true }, 32: { key: 'divinePrayer', mode: 'stages', fixedSpeed: true, walk: true } },
		// Volley of Curses / Curse of Confusion: always at speed 1.0, you can walk during both. The others: attack speed, you stand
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

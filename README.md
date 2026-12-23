# Skill-Prediction

Skill prediction for Classic TERA, as a Tera Toolbox mod. Your skills start when you press
them instead of one ping later.

It's one mod for all classes and loads the right one when you log in: Berserker, Gunner,
Archer, Sorcerer, Reaper, Slayer, Lancer, Warrior, Priest and Mystic.

It's made mainly for [OSTO](https://oldschool.to/), but other Classic TERA servers should work
too. The 64-bit client of OSTO should also work, it just isn't 100% tested yet.

## Install

1. Download this repository (Code > Download ZIP) and extract it.
2. Put the folder into the `mods` folder of your Toolbox and name it `Skill-Prediction`.
3. Remove or disable every other skill prediction mod. Also remove `omnidirectional` and
   `no-more-boss-desyncs`, both are already built in here.

After that it updates itself when you start the Toolbox.

## Old version

There was a big update. If the new version causes problems for you, the old one is still here:
[Skill-Prediction-OLD](https://github.com/DTmaik/Skill-Prediction-OLD). It won't get any more
updates, and you can't run both at the same time.

## Commands

Every class has its own command: `!zerk`, `!gunner`, `!archer`, `!sorc`, `!reaper`, `!slayer`,
`!lancer`, `!warrior`, `!priest`, `!mystic`. Type it alone to see all options of that class.

| Command | What it does |
| --- | --- |
| `!<class> on` / `off` | Turns the prediction on or off |
| `!<class> disable <skill>` / `enable <skill>` | Turns a single skill off or on, e.g. `!lancer disable backstep`. It then works like without the mod. Leave the name out to see all skill names |
| `!<class> omni` | Hold W, A, S or D and Backstep, Teleport Jaunt, Fiery Escape, a charging dash and so on go that way. Off by default, not for Berserker and Reaper |
| `!<class> bug [note]` | Saves a log for a bug report |
| `!<class> reload` | Reads the config again after you edited the file |
| `!sp ping <ms>` | Sets your ping for all classes. `!sp ping` shows it |
| `!sp omnikeys <keys>` | Other movement keys for `omni`, in the order forward, left, back, right: `!sp omnikeys zqsd` for AZERTY, or your own like `gfde`. Default is `wasd` |
| `!sp bosssync` | Boss sync on/off, on by default. After every attack the boss is put where the server has it, so your dashes and lock-ons go to the right spot (same as `no-more-boss-desyncs`) |

Options per class:

| Class | Options |
| --- | --- |
| Berserker | `grant` (no ping delay when you release a charge), `charge` (charge display) |
| Gunner | `burst [ms]` (Burst Fire speed), `grant`, `charge`, `abproj` |
| Archer | `rf [ms]` (Rapid Fire speed), `grant`, `charge`, `rfstop` |
| Sorcerer | `grant`, `charge`, `lockon`, `lockcast` |
| Reaper | `slowgrim` |
| Slayer | `backstab` |
| Lancer | none |
| Warrior | `bdrepeat`, `bdlock`, `backstab` |
| Priest | `lockon`, `lockcast`, `grant`, `charge` |
| Mystic | `lockon`, `lockcast`, `motes`, `stun`, `boomerang` |

The settings are in `data/<class>/config.json` (`data-p115` on the 64-bit client), with a short
description for every option.

## Bugs

Type `!<class> bug` right after it happened, for example `!priest bug no animations`. Then
send the newest file from the `bug_reports` folder and say what went wrong.

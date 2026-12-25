// Every tuning value lives here, each with value, min, max and step. The game reads them live
// through tune.<name> (lia-lon.js and lia-lon/sim.js). The game server has a copy: `npm run sync-lia-lon` there.
// Distances are court units (the court is 1120 wide, 600 deep); times are seconds.
export const CONFIG = {
  seed: 1, // every gameplay random call reads rng(), seeded from this (or ?seed= in the address)
  volume: { value: 0.85, min: 0, max: 1, step: 0.05 },
  music_volume: { value: 0.5, min: 0, max: 1, step: 0.05 },   // beside the sound effects
  music_tempo: { value: 132, min: 80, max: 180, step: 2 },      // beats a minute

  // The match
  round_time: { value: 75, min: 20, max: 120, step: 5 },        // seconds a round
  wins_needed: { value: 3, min: 1, max: 5, step: 1 },           // rounds to be champion
  idle_limit: { value: 8, min: 3, max: 20, step: 1 },           // seconds behind the line before a penalty
  online_wins: { value: 2, min: 1, max: 5, step: 1 },           // the same online, where strangers wait for each other
  online_board: { value: 6, min: 2, max: 20, step: 1 },         // online: seconds the score sheet stays up
  trailing_slipper: { value: 1.35, min: 1, max: 2, step: 0.05 },// slipper size for whoever is last

  // Running and falling
  run_speed: { value: 235, min: 120, max: 400, step: 5 },       // units/s
  run_accel: { value: 11, min: 3, max: 30, step: 1 },           // how fast speed follows the stick, 1/s
  shove_speed: { value: 430, min: 200, max: 700, step: 10 },    // lunge, units/s
  shove_time: { value: 0.18, min: 0.05, max: 0.5, step: 0.01 },
  shove_force: { value: 330, min: 100, max: 700, step: 10 },    // how far a shoved kid flies, units/s
  shove_cooldown: { value: 0.8, min: 0.2, max: 3, step: 0.1 },
  fall_time: { value: 0.75, min: 0.2, max: 2, step: 0.05 },     // on the ground
  fall_shield: { value: 1.6, min: 0, max: 5, step: 0.1 },       // cannot be knocked down again for this long
  bump_fall: { value: 330, min: 150, max: 700, step: 10 },      // closing speed at which a bump floors both

  // The throw
  charge_time: { value: 1.4, min: 0.3, max: 2, step: 0.05 },   // seconds from no power to full
  aim_turn: { value: 1.5, min: 0.2, max: 3, step: 0.1 },        // radians/s
  aim_scatter: { value: 0.12, min: 0, max: 0.6, step: 0.02 },   // how far off the aim starts, radians
  aim_sway: { value: 0.02, min: 0, max: 0.2, step: 0.005 },    // the hand's wobble, radians
  throw_min: { value: 290, min: 100, max: 600, step: 10 },      // units/s at no power
  throw_max: { value: 880, min: 500, max: 1400, step: 10 },     // units/s at full power
  slipper_drag: { value: 520, min: 200, max: 1000, step: 10 },  // units/s lost each second on the cement
  slipper_size: { value: 15, min: 8, max: 30, step: 1 },        // hit radius
  can_size: { value: 17, min: 8, max: 30, step: 1 },            // hit radius
  knock_speed: { value: 90, min: 0, max: 300, step: 10 },       // slowest slipper that still topples the can
  can_kick: { value: 0.8, min: 0.2, max: 2, step: 0.05 },       // share of the slipper's speed the can takes
  can_drag: { value: 270, min: 100, max: 800, step: 10 },

  // The can keeper
  keeper_speed: { value: 0.92, min: 0.6, max: 1.3, step: 0.01 },     // share of run_speed in round 1
  keeper_ramp: { value: 0.05, min: 0, max: 0.2, step: 0.01 },        // added each round
  keeper_speed_max: { value: 1.12, min: 0.8, max: 1.5, step: 0.01 },
  carry_speed: { value: 0.88, min: 0.4, max: 1, step: 0.02 },        // share of speed with the can in hand
  set_time: { value: 0.4, min: 0.1, max: 1.5, step: 0.05 },          // standing the can up
  tag_range: { value: 36, min: 20, max: 80, step: 1 },
  dive_range: { value: 50, min: 20, max: 100, step: 1 },             // reach during a dive
  dive_speed: { value: 450, min: 250, max: 800, step: 10 },
  dive_time: { value: 0.26, min: 0.1, max: 0.6, step: 0.02 },
  dive_recover: { value: 0.6, min: 0.1, max: 2, step: 0.05 },        // lying down after a miss
  swap_shield: { value: 3, min: 0, max: 6, step: 0.5 },              // the old keeper cannot be tagged for this long

  // The bots
  bot_aim_error: { value: 0.16, min: 0, max: 0.5, step: 0.01 },      // radians, typical miss
  bot_wait: { value: 1.5, min: 0.2, max: 5, step: 0.1 },             // longest pause before a throw
  bot_nerve: { value: 1.25, min: 0.6, max: 3, step: 0.05 },          // lower: runs out while the can stands more often
  bot_think: { value: 0.2, min: 0.05, max: 1, step: 0.05 },          // seconds between decisions
  bot_shove: { value: 0.25, min: 0, max: 1, step: 0.05 },            // chance to shove a kid in reach, per decision
};
if (typeof window !== 'undefined') window.CONFIG = CONFIG; // for lia-lon.js and the tweak panel

// The tools that build the whole game: what differs, how the level looks and plays, and
// what a change costs.
import {PARTS} from '../../compare-builds.mjs';
import {CHANGE} from '../schemas.mjs';
import {image, text} from '../tool.mjs';

const PLACE = 'A place is {"room":"terminal/cargo","turn":1}: in the middle of the side behind, looking "turn" quarter turns counterclockwise from north (+Y), as in preview_map. ' +
  'Or {"at":[0,1330,0],"heading":0,"pitch":-19}: the feet in map centimetres, degrees clockwise from north and up. With "room" and "at", "at" is in the room, as in its map file';

export const builds = {
  compare_builds: {
    description: 'Builds the working tree and a git revision apart, each with its own tools, and names what differs in everything generated: materials, plants, enemies, sounds, music, ' +
      'the island, the level by room, weapons, the recipes\' compiled files and the page\'s bytes, with the size table for a pull request. It says so if nothing does. ' +
      'Use it after a refactor or an edit to see that only the intended things changed. Code and shaders are not compared. ' +
      'Takes about half a minute, less for a revision it has seen. Changes no file, index or branch. A reply stays under 10 KB and says what it left out.',
    cargo: true,
    guide: {when: 'After an edit or a refactor, to see what differs from main or another revision',
      say: 'compare_builds. It names each material, plant, enemy, sound, music style, room and weapon that changed, and gives the page\'s size table'},
    properties: {
      revision: {type: 'string', description: 'A commit, branch or tag. Where the branch left main, as last fetched, if not given'},
      parts: {type: 'array', items: {type: 'string', enum: PARTS}, description: 'Compare only these, with longer lists. Without it, every part that differs gets a few lines'},
    },
    async run(args) {
      const {compareBuilds} = await import('../../compare-builds.mjs');
      return [text(await compareBuilds(args))];
    },
  },
  view_level: {
    description: 'Draws the real picture of the level from any place, with the game\'s own shaders, light and gun, and lists the lamps that shine there. ' +
      'With revision, it draws that one too and shows where and how much they differ. Takes about 20 seconds for a build it has not seen. ' +
      'Needs Playwright. Gives no frame times: only a phone does. Changes no file.',
    cargo: true,
    guide: {when: 'To see the real picture of the level from any place, its lamps, a weapon in a pose such as inspect, and what differs from another revision', say: 'view_level'},
    properties: {
      places: {type: 'array', items: {type: 'object'}, minItems: 1, maxItems: 4, description: PLACE},
      revision: {type: 'string', description: 'A commit, branch or tag to compare the working tree with'},
      count: {type: 'boolean', description: 'Also say how often each pixel is shaded, with heat maps: 0 black, 1 blue, 2 green, 3 yellow, 4 or more white'},
      weapon: {type: 'string', description: 'The one to hold, such as "longrail"'},
      pose: {type: 'string', enum: ['rest', 'aim', 'inspect', 'charge', 'switch'], description: 'aim: through the scope. charge, switch: halfway'},
    },
    required: ['places'],
    async run(args) {
      const {viewLevel} = await import('../../view-level.mjs');
      return (await viewLevel(args)).map(part => typeof part === 'string' ? text(part) : image(part));
    },
  },
  walk_level: {
    description: 'Plays the built level without a browser: sends timed actions to the game\'s own Wasm as the page does, and lists what changed, when and where the player ends up. ' +
      'Times are in ms from the start, in game ticks. The same actions give the same reply. Under 10 KB. Changes no file.',
    cargo: true,
    guide: {when: 'To see what happens on a walk through the level, such as doors, shots, lamps and enemies', say: 'walk_level'},
    properties: {
      from: {type: 'object', description: 'Where to start, as a place of view_level: {"room":"terminal/cargo","turn":1} or {"at":[x,y,z],"heading":90,"pitch":0}. The level\'s start if not given'},
      actions: {type: 'array', items: {type: 'object'}, description: 'One after another: {"walk":2000,"way":"left"} for that many ms, forward if no way is given. {"turn":90} by degrees to the right. ' +
        '{"aim":10} by degrees up, or {"aim":[x,y,z]} at a point of the map in cm. {"shoot":100} holds the trigger so long, with "power":true that of High Power. {"open":true} uses a door. {"wait":500}'},
      watch: {type: 'array', items: {type: 'string', enum: ['rooms', 'lamps', 'doors', 'shots', 'suit', 'enemies']}, description: 'What to report. All if not given'},
    },
    required: ['actions'],
    async run(args) {
      const {walkLevel} = await import('../../walk-level.mjs');
      return [text(await walkLevel(args))];
    },
  },
  measure_cost: {
    description: 'Says what a change to any recipes in assets/ costs in the page: its bytes before and after, and what is left of the budget. ' +
      'Runs the real build on a copy with the changes, so it also checks them. Takes about 10 seconds, the first time longer. Changes no file.',
    cargo: true,
    guide: {when: 'To see what a change to recipes costs in the page\'s bytes, before an edit', say: 'measure_cost'},
    properties: {
      changes: {type: 'array', description: 'Changes to measure together, in order, as in JSON Patch: [{"op":"replace","path":"/weapons/longrail/zoom","value":3},{"op":"remove","path":"/plants/plants/plants/3"}]. ' +
        'A path starts with the document, by its path in assets/ without .json. "add" puts a value before that place in a list, or at its end with "-". It also adds a whole document, and "remove" takes one away',
        items: CHANGE},
    },
    required: ['changes'],
    async run(args) {
      const {costText, measureCost} = await import('../../measure-cost.mjs');
      return [text(costText(await measureCost(args)))];
    },
  },
};

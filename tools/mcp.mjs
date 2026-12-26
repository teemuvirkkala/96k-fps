// The MCP server that shows Claude what a recipe of the game makes: node tools/mcp.mjs,
// started by .mcp.json. It changes no source file. tools/mcp/server.mjs has the protocol.
// Another application chooses its tools in an entry point like this one. See
// docs/adr/0112-authoring-modules.md.
import {builds} from './mcp/game/builds.mjs';
import {enemies, enemyRecipes} from './mcp/game/enemies.mjs';
import {mapRecipes, maps} from './mcp/game/maps.mjs';
import {plantRecipes, plants} from './mcp/game/plants.mjs';
import {soundRecipes} from './mcp/game/sounds.mjs';
import {weaponRecipes, weapons} from './mcp/game/weapons.mjs';
import {materialRecipes, materials} from './mcp/materials.mjs';
import {meshRecipes, meshes} from './mcp/meshes.mjs';
import {discovery} from './mcp/recipes.mjs';
import {serve} from './mcp/server.mjs';

// The order of the tools in the list.
const recipes = discovery([materialRecipes, weaponRecipes, enemyRecipes, meshRecipes, plantRecipes, mapRecipes, soundRecipes]);
await serve(import.meta.url, [recipes, materials, weapons, enemies, meshes, plants, maps, builds]);

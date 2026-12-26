// The MCP server that shows Claude what a recipe of the game makes: node tools/mcp.mjs,
// started by .mcp.json. It changes no source file. tools/mcp/server.mjs has the protocol.
// Another application chooses its tools in an entry point like this one. See
// docs/adr/0112-authoring-modules.md.
import {builds} from './mcp/game/builds.mjs';
import {enemies} from './mcp/game/enemies.mjs';
import {maps} from './mcp/game/maps.mjs';
import {plants} from './mcp/game/plants.mjs';
import {weapons} from './mcp/game/weapons.mjs';
import {materials} from './mcp/materials.mjs';
import {meshes} from './mcp/meshes.mjs';
import {serve} from './mcp/server.mjs';

// The order of the tools in the list.
await serve(import.meta.url, [materials, weapons, enemies, meshes, plants, maps, builds]);

// Formats recipes with one field per line, however they were written (npm run format:recipes):
//
//   node tools/format-recipes.mjs <file.json>...
//
// Prettier keeps an object open that has a line break after its {, and closes one that fits
// on a line if it has none. So every object gets one first. Lists still go on one line if
// they fit, such as a colour, and blank lines between rows stay.
import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {format, resolveConfig} from 'prettier';

// The { of an object with fields, but none within a string.
const OPEN = /"(?:[^"\\]|\\.)*"|\{(?=\s*")/g;

export const formatRecipe = async (text, file) =>
  format(text.replace(OPEN, found => found === '{' ? '{\n' : found), {...await resolveConfig(file), filepath: file});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error('Usage: npm run format:recipes -- <file.json>...');
    process.exit(1);
  }
  for (const file of files) {
    const text = readFileSync(file, 'utf8'), formatted = await formatRecipe(text, file);
    if (formatted !== text) writeFileSync(file, formatted);
    console.log(`${file}${formatted === text ? ' (unchanged)' : ''}`);
  }
}

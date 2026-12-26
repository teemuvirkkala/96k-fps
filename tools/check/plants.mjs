// Checks plants for check_recipes with the recipe checker (ADR-0108) that build.rs runs.
import {recipeChecker} from '../recipes.mjs';

export function checkPlants({tree, changed}) {
  const checker = recipeChecker(), documents = Object.fromEntries(tree.paths('plants').map(path => [path.slice('plants/'.length), tree.text(path)]));
  try {
    const files = checker.check('plants', documents);
    return {mistakes: [], sizes: [{path: '/plants/plants', bytes: files['plants.bin'].length}],
      warnings: !changed.length ? [] : [{code: 'not_checked', path: '/plants/plants', message: 'Whether all plant models together fit is only known once they grow: preview_plant says it'}]};
  } catch (error) {
    if (!error.mistakes) throw error;
    return {mistakes: error.mistakes.map(({file, field, message}) => ({file: field ? `${file}: ${field}` : file, message}))};
  }
}

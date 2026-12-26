// The sound effects (assets/sounds), which have no preview.
export const soundRecipes = {kind: 'sounds', describe: async () => (await import('../../describe-sounds.mjs')).describeSounds()};

// The tool for sculpted meshes (assets/meshes).
import {VIEW} from './schemas.mjs';
import {TRY, image, number, text} from './tool.mjs';

export const meshes = {
  preview_mesh: {
    description: 'Compiles a mesh recipe with the game\'s own checks, builds it with the game\'s code and returns a picture, its vertex count and its compiled size. ' +
      'Each material is one flat colour. Changes no file. Fields: assets/meshes/README.md. To see one on an enemy, use preview_enemy.',
    cargo: true,
    guide: {when: TRY, say: 'preview_mesh'},
    properties: {
      mesh: {type: 'string', description: 'The mesh\'s id, such as "crate"'},
      view: VIEW,
      source: {type: 'object', description: 'A changed recipe to try, whole. A new one needs an "id" like mesh'},
    },
    required: ['mesh'],
    async run(args) {
      const {previewMesh} = await import('../preview/meshes.mjs');
      const {mesh, bytes, picture} = previewMesh(args);
      return [text(`${number(mesh.count)} vertices, ${number(bytes)} bytes`), image(picture)];
    },
  },
};

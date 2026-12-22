// Shader sources with their #include lines resolved, shared by the build, the
// material sweep and the tests.
import {readFileSync} from 'node:fs';

export const shaderSource = file => readFileSync(new URL('../src/shaders/' + file, import.meta.url), 'utf8')
    .replace(/^#include (\S+)$/gm, (_, name) => shaderSource(name));

# 96k-fps

A first-person game in **one web page of at most 96 KiB** (98,304 bytes), in the spirit of
.kkrieger. Textures, geometry, lighting and sound are generated when the page loads.

**[Play it](https://teemuvirkkala.github.io/96k-fps/)** in a desktop browser or on an Android phone.

<img src="docs/views/reflections.webp" alt="The starting corridor, mirrored in its damp deck" width="480">

## How it works

- `no_std` Rust, compiled to WebAssembly, generates the content and runs the game rules.
- JavaScript forwards input, draws with WebGL2 and plays the sound.
- Maps, weapons and materials are JSON recipes that the build checks and compiles.
- A minimal core draws a 3D scene alone. An app imports the
  [modules](docs/spec/concept.md#the-boundary) it wants, such as audio:
  `Core → Optional modules → App`

## Controls

Move with W A S D, look with the mouse and fire with the left button. On a phone, drag the
left side to move and the right side to look, and tap Fire. [All controls](docs/playing.md)

## Build

Needs Node.js 22 or newer and [rustup](https://rustup.rs/).

```sh
npm install
npm run build    # writes dist/index.html and prints its size
npm test         # builds, then runs every test
npm run serve    # http://localhost:8000
```

[Phone testing, screenshots and other tools](docs/development.md)

## Read more

- [Concept and plan](docs/spec/concept.md), [decisions](docs/adr/README.md) and [changelog](CHANGELOG.md)
- Authoring [maps](assets/maps/README.md), [weapons](assets/weapons/README.md) and
  [materials](assets/materials/README.md)
- [Interior demo](src/applications/interior/README.md)
- [Page size](docs/size.md) and [licence (MIT)](LICENSE)

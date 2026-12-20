# Variant C: compact numeric Rust weapon recipes

The isolated harness for #134 now shares the production WRC1 encoder and Rust
decoder. Its external stream ABI below is specific to the harness. See
[ADR-0033](../../docs/adr/0033-compiled-weapons.md) for the playable page.

## Toolchain setup

The benchmark needs Node.js 22 or newer, `npm`, and Rust installed through
[`rustup`](https://rustup.rs/). It invokes `cargo` to compile the isolated
generator for `wasm32-unknown-unknown` and uses the repository's pinned Rust
toolchain from `rust-toolchain.toml` (`1.97.0`). Do not install a separate
system `cargo` package: it can select a different compiler and omit the Wasm
target.

If `rustup` is not installed, install it from [rustup.rs](https://rustup.rs/).
On Linux or macOS the official installer is:

```sh
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
. "$HOME/.cargo/env"
```

On Windows, run the `rustup-init.exe` installer from that page and open a new
PowerShell window. `rustup` installs `cargo` and `rustc` together; installing
only a system `cargo` package is not sufficient for this repository.

From a fresh checkout:

```sh
# Install rustup first if `rustup --version` fails; use the installer at rustup.rs.
rustup toolchain install 1.97.0 --profile minimal
rustup target add wasm32-unknown-unknown --toolchain 1.97.0
npm ci
```

`npm ci` installs the pinned `binaryen` package, including the local
`node_modules/.bin/wasm-opt` used by the benchmark. A global `wasm-opt` is not
required. The first regular build also honors `rust-toolchain.toml` and selects
the same compiler and target:

```sh
npm run build
```

Check the installation before running the benchmark:

```sh
node --version       # 22 or newer
npm --version
cargo --version
rustc --version      # 1.97.0, selected by rustup
rustup target list --installed | grep wasm32-unknown-unknown
test -x node_modules/.bin/wasm-opt
```

If the shell reports `cargo: command not found` after installing rustup, the
Rust binaries are installed but their directory is not on `PATH`. Start a new
shell, or load rustup's environment in the current one:

```sh
. "$HOME/.cargo/env"
export PATH="$HOME/.cargo/bin:$PATH"
```

If `rustup` reports that the Wasm target is missing, run the `rustup target add`
command above with the pinned toolchain. If `wasm-opt` is missing, run `npm ci`
from the repository root rather than installing an unrelated global Binaryen
version.

Run the connected experiment with the repository toolchain:

```sh
CONNECTED=1 npm run bench:weapon -- --runs 7
```

The runner compiles the pinned Rust/Wasm generator, writes the compact stream,
generates one configuration at a time into a reusable Wasm scratch buffer, and
saves:

- `c-latest.json` — raw measurements and A/C geometry checks;
- `c-latest.html` — the base-plus-Longrail isolated C page;
- `c-base.html` — the base-only isolated C page;
- `c-recipe.bin` and `c-latest.wasm` — the exact inputs used by the report.

## Stream format

The `WRC1` header contains a version, recursion limit and payload length. The
payload is a bounded instruction stream. Numeric values are signed zig-zag
varints at 1/100,000-unit precision. The instruction set includes:

| Opcode | Operation |
| --- | --- |
| `MATERIAL` | material and motion-group state |
| `PLATE`, `BLOCK`, `TUBE`, `CABLE` | mesh primitives |
| `TRANSFORM` | ordered per-weapon base warp |
| `MIRROR` | bounded reflected child stream |
| `REPEAT` | bounded translated child stream |
| `PART` | owned mounted-part child stream |

The host compiler validates opcode references, dimensions, materials, motion
groups, transforms, recursion/repeat bounds and the expanded 7-float vertex
count before the stream is written. The Rust decoder repeats the structural
validation before it emits anything. A failed generation leaves the previous
scratch buffer intact.

The exported ABI is deliberately small:

```text
weapon_validate(ptr, len) -> 0/1
weapon_generate(ptr, len, configuration) -> vertex count or -1
weapon_ptr() -> pointer to [position, normal, material] vertices
weapon_count() -> current vertex count
```

JavaScript copies the returned `Float32Array` before the next configuration is
generated, which is the upload-before-scratch-reuse contract required by the
experiment.

The saved report records the A comparison, deterministic hashes, finite normal
and winding checks, group IDs, anchor correspondence, maximum float error, cold
generation time, Wasm memory, observed JS heap delta, GPU bytes, raw/packed
components, final page bytes and signed base-to-Longrail delta. The isolated
page is evidence for #131 only; it does not select an architecture by itself.

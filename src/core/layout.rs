//! The values that Rust shares with JS and GLSL, from src/layout.rs. The build writes the
//! core's, then those of the modules and of the game.
#![allow(dead_code)]
include!(concat!(env!("OUT_DIR"), "/layout.rs"));

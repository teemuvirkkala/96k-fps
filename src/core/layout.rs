//! The values that the core shares with JS and GLSL, from src/layout.rs. The build
//! writes them, and those of the game after them.
#![allow(dead_code)]
include!(concat!(env!("OUT_DIR"), "/layout.rs"));

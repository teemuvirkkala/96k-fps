//! What the build hands over of the page's map (rooms.rs): its records, lights, doors and
//! sizes. A page that writes its scene itself leaves this file out.
#![allow(dead_code)]
use super::part_pack::{PartLook, Reader};
use super::scatter::Run;

include!(concat!(env!("OUT_DIR"), "/level.rs"));

/// The level's structural records, unpacked one at a time.
pub(super) fn records() -> Reader<'static> {
    Reader::new(&LOOKS, &STREAM)
}

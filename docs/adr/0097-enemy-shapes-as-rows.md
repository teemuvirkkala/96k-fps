# ADR-0097: Describe an enemy's shapes, poses and driving in its recipe

**Status:** Accepted, 2026-12-23 (#277). Amends [ADR-0090](0090-simulated-enemies.md), where these were
Rust constants, and does the first part of step 5 of [ADR-0087](0087-one-asset-graph.md).

## Context

An enemy of another shape needed new Rust. Most of the crawler's code was data: blocks, cylinders,
joints, a pose for each state, and how it grips and bounces.

## Decision

- **Shapes are rows** with an operator in `op`, like material rows
  ([ADR-0088](0088-material-rows.md)). #271 can add operators to them.
- **Parts and poses are data.** A part names its joint and which of a few motions turns it. A pose
  gives every state its angles and glow.
- **States, springs and motions stay code** that all kinds share. Another behaviour needs Rust.
- **Host Rust checks and packs them,** because maps already check an enemy's size there. The game
  builds the mesh from the packed rows at start.
- **Lengths are whole centimetres in one byte,** so a shape reaches 127 cm from its joint. Blocks
  with straight sides may use halves.
- **Walkers keep the body that follows from their sizes** ([ADR-0093](0093-walkers.md)). No
  second walker needs another look yet.

## Consequences

- A new kind of machine is one JSON file, and equal looks share one model.
- The page did not grow. A small second kind costs a few hundred bytes.
- Shots and sight still use the recipe's boxes, so nothing checks that the shapes fill them. The
  preview outlines both.
- The build limits the vertices of a kind until a phone is measured.

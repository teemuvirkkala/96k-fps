# ADR-0099: Make struck sounds from decaying tones at 32 kHz

**Status:** Accepted, 2026-12-23. Amends [ADR-0026](0026-audio.md), which has every effect at 16 kHz.

## Context

Every effect was one sliding triangle tone with noise, behind one fixed filter. Adding up several of
them (#311) still sounded like an old game console. The method was the limit, not the numbers.

## Decision

- **Shots, hits and crashes are built like struck objects**: noise that gets duller, a thump that
  falls in pitch, and rings of up to ten uneven tones, of which the high ones die first. Then the
  whole cue is softly clipped and gets the echo of a metal hall.
- **Effects are made and played at 32 kHz.** That leaves room for the bright start of a shot.
- **The music stays at 16 kHz.** It has nothing above that.
- **The sliding tone stays as one kind of layer** for sounds that are not struck, such as the lift
  and the breath.
- **No recorded samples.** They take far more of the page.

## Consequences

- The browser holds twice as many samples per second of effect, and making them takes longer at the
  first tap. It happens once. The time on a phone is not measured.
- A cue's `gain` is its loudest sample, so no recipe can clip on its own. Several cues at the same
  moment still can.
- An effect can last at most 6 seconds, the length of the music's buffer.
- [Its README](../../assets/sounds/README.md) has the kinds of layer and their fields.

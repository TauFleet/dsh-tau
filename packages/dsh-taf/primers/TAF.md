
## On dsh-taf

dsh-taf runs each run of a TAF in a box of its own, a container that fleet's gateway keeps, from
the image its TAF asks for (TAF_DEV.md), or else from dsh-taf's own. A run of a TAF that asks for an
image the gateway has not admitted is refused, before it starts: the gateway's operator admits
images.

A directory a call gives may be a volume of the gateway's, in place of a path: `name=vol:<volume>`,
or `{"ref": "vol:<volume>"}` in a call's JSON, by its name or its id, as `fleet volume list` lists
them. The run's box mounts it, so nothing is copied, which suits a large directory:

- What a run does in an `out` or a `replace` one is done to the volume at once, stays if the run
  fails, and is not in its result. An `in` one the run cannot change.
- One for an `out` is empty, or the run is refused, so a run made again takes another volume.
- Runs may share one that each only reads. Those that change one at the same time see, and
  overwrite, each other's changes: give each its own.
- `fleet volume rm` is refused while a box mounts the volume, and a run's box is kept for a person to
  look into, for 20 minutes by default after the run is released; `fleet box rm` removes it sooner.
- A box gives a run the volumes it made, or was granted, by name; a directory it was itself given as
  a volume, it gives by its path, which copies it, as any other.


## On dsh-taf

dsh-taf runs each run of a TAF in a box of its own, a container that fleet's gateway keeps, from
the image its TAF asks for (TAF_DEV.md), or else from dsh-taf's own. A run of a TAF that asks for an
image the gateway has not admitted is refused, before it starts: the gateway's operator admits
images.

A directory a call gives may be a volume of the gateway's, in place of a path: `name=vol:<volume>`,
or `{"ref": "vol:<volume>"}` in a call's JSON, by its name or its id, as `fleet volume list` lists
them. The run's box mounts it, to read alone for an `in`, so nothing is copied, which suits a large
directory, or one several runs share. What a run changes in an `out` or a `replace` one is changed
as it changes it, stays if the run fails, and is not in its result. A box gives a run the volumes it
made, or was granted, not one it only mounts itself: it gives that by its path, which copies it.

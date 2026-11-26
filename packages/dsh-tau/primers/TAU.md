
## On dsh-tau

dsh-tau runs each run of a TAU in a box of its own, a container that fleet's gateway keeps, from
the image its TAU asks for (TAU_DEV.md), or else from dsh-tau's own. A run of a TAU that asks for an
image the gateway has not admitted is refused, before it starts: the gateway's operator admits
images.

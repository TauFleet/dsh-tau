
## On dsh-taf

dsh-taf runs each run of a TAF in a box of its own, a container that fleet's gateway keeps, from
the image its TAF asks for (TAF_DEV.md), or else from dsh-taf's own. A run of a TAF that asks for an
image the gateway has not admitted is refused, before it starts: the gateway's operator admits
images.

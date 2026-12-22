
## On dsh-taf

dsh-taf runs each run of a TAF in a box of its own, a container that fleet's gateway keeps. What a
TAF asks of it is `backends`'s `dsh-taf`, an object whose keys are each optional, and no other:

```json
{
  "backends": { "dsh-taf": { "image": "python", "fleet": true } }
}
```

- **image** is the image the box runs, by the name fleet's gateway admitted it under, as `fleet
  image list` lists them. Without it, the box runs the image dsh-taf is set up with, or else the
  gateway's `default`. A run of a TAF that asks for an image the gateway has not admitted is
  refused, before it starts. The prompt still says what the TAF relies on of the image, such as
  `python3`.
- **fleet**, `true`, grants the box `fleet:call`, the gateway's own service `fleet`: the `fleet`
  command and the fleet SDK, `@sleepymug/fleet`, which reach the gateway as the box, so that the
  agent makes boxes of its own, as `fleet box create`, runs programs in them, and calls models, as
  `fleet models` lists them, with its user's credentials, which never enter the box. The box manages
  the boxes made for it, and theirs, alone, and they are removed with it. Without it, the box has
  no `fleet`. A run whose caller's box does not hold `fleet:call` cannot grant it, and is refused.

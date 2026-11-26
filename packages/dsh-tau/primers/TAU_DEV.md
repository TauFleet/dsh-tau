
## On dsh-tau

dsh-tau runs each run of a TAU in a box of its own, a container that fleet's gateway keeps. What a
TAU asks of it is `backends`'s `dsh-tau`, an object whose keys are each optional, and no other:

```json
{
  "backends": { "dsh-tau": { "image": "python" } }
}
```

- **image** is the image the box runs, by the name fleet's gateway admitted it under, as `fleet
  image list` lists them. Without it, the box runs the image dsh-tau is set up with, or else the
  gateway's `default`. A run of a TAU that asks for an image the gateway has not admitted is
  refused, before it starts. The prompt still says what the TAU relies on of the image, such as
  `python3`.

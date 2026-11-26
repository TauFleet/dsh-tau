Run the TAU at ${tau} ${runs} times at once, with the tau command, each with this call, and keep
the best run, the one with ${judge}:

${call}

Read its tau.json first. Give each run a scratch folder of its own, and in its call, give each
`out` and `replace` file a path there, copying what a `replace` file's path holds there first; pass
the rest of the call on as it is. Once every run has ended, judge them by what each left and its
final text, replace what the paths the call gives those files hold with what the best one left, and
say which run you kept, and why.

// Foreground job producer: no detached subprocess and no natural success exit.
console.log('WHOLE_RUN_MANAGED_JOB_RUNNING');
setInterval(() => {
  console.log('WHOLE_RUN_MANAGED_JOB_HEARTBEAT');
}, 5000);

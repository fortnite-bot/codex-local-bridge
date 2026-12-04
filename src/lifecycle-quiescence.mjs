// Installer maintenance uses the existing queue/request owners. It never writes
// a new delivery state or interprets a disconnect as proof that a send failed.
export async function quiesceWriters({
  service,
  scheduler,
  automaticMaintenance,
  journal,
  background,
  timeout = 25000
}) {
  automaticMaintenance?.stop();
  scheduler?.stop();
  const suspend = () => {
    const current = service();
    if (current) {
      current.maintenance = true;
      current.queues.suspended = true;
    }
    scheduler?.stop();
  };
  suspend();
  let timer;
  try {
    await Promise.race([
      (async () => {
        await automaticMaintenance?.pending;
        await scheduler?.whenIdle();
        while (true) {
          suspend();
          const writes = [...journal.inflight.values()].map((item) => item.promise),
            queues = [...(service()?.queueOperations.values() || [])],
            other = background();
          if (!writes.length && !queues.length && !other.length) break;
          await Promise.allSettled([...writes, ...queues, ...other]);
        }
        await journal.writing;
        suspend();
      })(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error('Bridge writers did not settle. The web process was retained.')),
          timeout
        );
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

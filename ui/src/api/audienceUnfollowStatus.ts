type Job = { status: 'pending' | 'success' | 'failed' | 'uncertain' }

export async function observeUnfollowJob<T extends Job>(
  started: T,
  read: () => Promise<T>,
  pause: () => Promise<unknown>,
  expired: () => boolean,
): Promise<T> {
  let job = started
  while (job.status === 'pending') {
    if (expired()) return { ...job, status: 'uncertain' }
    await pause()
    try {
      job = await read()
    } catch {
      // A lost observation after submission does not establish that nothing changed.
      return { ...job, status: 'uncertain' }
    }
  }
  if (job.status === 'success' || job.status === 'failed' || job.status === 'uncertain') return job
  return { ...job, status: 'uncertain' }
}

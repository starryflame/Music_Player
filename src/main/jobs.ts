import { randomUUID } from 'node:crypto'

export type JobStatus = 'running' | 'done' | 'error'

export interface Job {
  id: string
  type: string
  status: JobStatus
  progress: number
  message: string
  result?: unknown
  error?: string
  startedAt: number
  finishedAt?: number
}

const jobs = new Map<string, Job>()

export function createJob(type: string, message = '准备中…'): Job {
  const job: Job = {
    id: randomUUID(),
    type,
    status: 'running',
    progress: 0,
    message,
    startedAt: Date.now()
  }
  jobs.set(job.id, job)
  if (jobs.size > 60) {
    const oldest = [...jobs.values()].sort((a, b) => a.startedAt - b.startedAt)[0]
    if (oldest) jobs.delete(oldest.id)
  }
  return job
}

export function updateJob(id: string, patch: Partial<Job>): void {
  const job = jobs.get(id)
  if (job) Object.assign(job, patch)
}

export function finishJob(id: string, result: unknown, message = '完成'): void {
  const job = jobs.get(id)
  if (!job) return
  job.status = 'done'
  job.progress = 100
  job.message = message
  job.result = result
  job.finishedAt = Date.now()
}

export function failJob(id: string, error: unknown): void {
  const job = jobs.get(id)
  if (!job) return
  job.status = 'error'
  job.error = error instanceof Error ? error.message : String(error)
  job.message = '失败'
  job.finishedAt = Date.now()
}

export function getJob(id: string): Job | undefined {
  return jobs.get(id)
}

export async function runAsJob<T>(
  type: string,
  task: (report: (progress: number, message?: string) => void) => Promise<T>
): Promise<Job> {
  const job = createJob(type)
  void (async () => {
    try {
      const result = await task((progress, message) => {
        updateJob(job.id, { progress, ...(message ? { message } : {}) })
      })
      finishJob(job.id, result)
    } catch (e) {
      failJob(job.id, e)
    }
  })()
  return job
}

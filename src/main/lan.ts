export interface LanInfo {
  enabled: boolean
  url: string
  port: number
  inbox: string
  error?: string
}

let info: LanInfo = { enabled: false, url: '', port: 0, inbox: '' }

export function setLanInfo(next: LanInfo): void {
  info = next
}

export function getLanInfo(): LanInfo {
  return info
}

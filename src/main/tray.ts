import { Menu, Tray, nativeImage } from 'electron'

// 64x64 PNG（音符图标），内嵌成 base64：打包进 asar 后也不依赖任何外部资源路径
const ICON_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAHAElEQVR42u2ba0yTVxjHZR9MTBYo0BZaoIUVuUgpRVi5DoFZFW9cUpyAs0AcKioXZYpYUESZYJ24qfMyjMpFdE7HMNFkWZYQnWbOaLJ92b4sY04Fo0uW4N3+l+eFES59e3lbhGqbPF/6pm+f3/+c85xznvOcKVM4fHR6kLno9Hhrkhj5MmXcPoN/ME2nN4hKdH8qizbcVOevvZyRv6Y7a1LY2ssZ5BP5Rj4O+AoXe4Hziit/i9Noz1Skzt9xVpW4+lZEVE5PWERWb1hERt/ksKxe8ol8Ix/JV/KZfOcshE6PqaXVPcqM3OPb6cWBwan93qIQeHj6gsfzgpubYFIZ+US+kY/kK/lMvhMDsVgL/3ZhydXFSeotlwKDUx/xBVK4uvLh6urpIMYH+Uy+EwOxEJPF8B+u/j5XlVh8y8dPYSB1HQd8pJHvxEAsxGRWBOoqpBb9wFsUYnBU8NFGLMQ02BOmsgY8Gi/UZUg1RwT18BDB3d3L6DNiIrbBmOBiTAAeBQ0aN47R7fkQCCUIDIpGQtIHyNHuxMbqTsgVKazDgdiIkVjHtD5NGxQ5BwKeLeOOPy5R3t3dG2KfIMgVyVCnrUTR2sOo230FX5y4jdbzj3H6AnDq2xdYmLkennwfo74RGzEOTpEuwwWYRnMnTR9cor0bTwh3DzE8Pf3A50uZP7LVROIgTA+OQ2ziEmhytmLDlvPQH/gVzR0PGFACNmZftt/HppouyKZHGe01xEisxDxMAIOIFhA0h1rX2kJm7uUL/CEQBnA2odc78JOGQx4xG+/PLULBys9RU/8D9jf/gZNn+3H6goEV2Jh1dBmgyalhC4ggVmIeEoCWkNQ1CMZSeHd3EdNSXKHFPiGIjknHoqyPsa6iDZ80/Ywjrb1o++apVbBstqyg0Xig9PRlhgExD21saB1NS0laTVkE7yGGwMZWl0gV2KG/io6ul5whaSg0n3oA/YFfsPPTn0a8i00AYiRWYmY2UBQMaDNB62lLoj+1vK3wZN7iYJRvPmcVMAU7Cnp1+h+xsqQZ8xaVQBk1H/4BkZgzvxjtnc/NCkCMxErMTCCk7STtqGhTYU4AGvO2dPv/zVeiRGZeC+qaek2M45c4/tW/2Hfkd1TVXkJeQSOSUrUIDZsFH7+wMe+cnbbKCgEy+oiZ2K0SgMaPrfBkM2PzUbnrMeoPAO2dAw63dz7D0bY+NHx2E6UbO5CuqYQqLguy6Sp4i4LMvnPcBaCpjm+Hrk+mSlyFqsbn2NYEHG4HququQp22GgrlHEj8IyD0kln9znEXgAl8doAfLoBOD9TsAdIym2x+57gLQIuc8RCAbNILQMtbWuG9wQII7BL9nQI4BXAK4BTAKYBTAKcATgGcAjiXwtwE8JXIEa5UIyllObN7TFEXIjJ6IaQBkVC/zpshyglkLdFh++4rTM6g9dxjJn/Qev4JkwWm9HjZpjMjssUOsx02JYDQW8Zkger3Xh/RusaMnlM22KESIqYEIPi0xaU43HLXrlnhSZESs0SAhKRcJgFq77S4TQJYkxQV+8oRFKpGpGo55eERFVeI0PCF8JVEmhVAGqCEbsd343IuYJMAlqTFpQEqzJqjQ8G6K1hf28ckP6sanmHzrifYUHuf+T5bewZVjS9YBUhMXoZjHf9whjd1MmSzAGwHI5TInBmjxYqy6yNa15gNPDewCrB0eT33A5MuA3btu8FyNmgnAUYfjRF8XHIpyrfeNQnOZqMFKFy1n3PrH+t4iPj3sk1WjdhFgOGHoxHROSituc0J3pgAS/K2m5322Kyq9iK8RbJXIwAZtX5e0SXO8GTzMveOOBqPidfg0Im/rYY/eLwHqth0s3VDdhUgLCITFXUPbRDAgOS5NSOKIQRCKVYUH7TqpPjQyTtQpxXBjSd4tQKQ81t2v+QM/1H5DfhJxwYs/wAF1lW04OTX/WZXgDv3XENcYjZ4PIFFlWN2FWBu+h7OrU89J3wme8ASiQOxIL0MtQ3dONrWO7QHaDn3CEda7zHfL8qqgJ9khlWlc3YVIEldZXbaY7PcoosQCGVmi6FEYhlTG5Q4aymSZ2sRm6BBcGg8UyTFpXbQrgKEyBegtPovq+FLqnswQ5E+IcWTdhWAtskLNAexueGpxfBlW+/g3YQiTEQ5nt0FYIoQfRVMwcOm+n6zK8DC0muQR2ZjomoRjQlgVYkM+3ogEHHJZdCu6cb62t6hPUDlJ49Qvu0e8td0IyGlAiLxjAmvHx5dImN1kZSpgEULI1lQMhRRSxEZo4VcqYG/LB6efMmkqDAdUyTFtUzOUW1MmZwthZIOWjk+tlDS1lJZR7pIwVIqa79i6clsrMXSjlkub330Zy2Xf10uTJhcq5i7MPHGX5lxXppyXptzXpx0Xp11Xp5+A6/P/weaMuC03QAwtwAAAABJRU5ErkJggg=='

export type TrayCommand = 'toggle' | 'next' | 'prev'

export interface TrayHandlers {
  onShow: () => void
  onQuit: () => void
  onCommand: (cmd: TrayCommand) => void
}

let tray: Tray | null = null

function trayIcon() {
  const img = nativeImage.createFromDataURL(`data:image/png;base64,${ICON_BASE64}`)
  // Windows 托盘按 16x16 显示，先用 best 质量降采样，避免系统粗暴缩放发虚
  return img.resize({ width: 16, height: 16, quality: 'best' })
}

export function createAppTray(handlers: TrayHandlers): Tray | null {
  if (tray && !tray.isDestroyed()) return tray
  try {
    tray = new Tray(trayIcon())
  } catch (e) {
    // 极少数环境下托盘不可用（比如无桌面会话），此时不应该让程序起不来
    console.error('托盘创建失败', e)
    return null
  }

  tray.setToolTip('本地音乐 · 在后台运行，右键可退出')

  const menu = Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => handlers.onShow() },
    { type: 'separator' },
    { label: '播放 / 暂停', click: () => handlers.onCommand('toggle') },
    { label: '上一首', click: () => handlers.onCommand('prev') },
    { label: '下一首', click: () => handlers.onCommand('next') },
    { type: 'separator' },
    { label: '退出本地音乐', click: () => handlers.onQuit() }
  ])
  tray.setContextMenu(menu)

  // 左键单击/双击都直接叫回窗口（Windows 上习惯单击即还原）
  tray.on('click', () => handlers.onShow())
  tray.on('double-click', () => handlers.onShow())

  return tray
}

export function destroyAppTray(): void {
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
}

export function getTray(): Tray | null {
  return tray && !tray.isDestroyed() ? tray : null
}

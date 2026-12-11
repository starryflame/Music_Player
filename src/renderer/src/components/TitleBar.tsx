import { useUi } from '../store'
import { IconBili, IconImport, IconPhone, IconScissors, IconSearch } from '../icons'

interface Props {
  onOpenScan: () => void
  onOpenEditor: () => void
  onOpenPhone: () => void
  onOpenBili: () => void
}

export default function TitleBar({ onOpenScan, onOpenEditor, onOpenPhone, onOpenBili }: Props) {
  const search = useUi((s) => s.search)
  const setSearch = useUi((s) => s.setSearch)

  return (
    <div className="titlebar">
      <div className="brand">
        <span className="brand-dot" />
        本地音乐
      </div>
      <div className="search-box no-drag">
        <IconSearch />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="搜索标题、艺术家、专辑…"
          spellCheck={false}
        />
        {search && (
          <button className="icon-btn" onClick={() => setSearch('')} title="清除">
            ✕
          </button>
        )}
      </div>
      <div className="tb-spacer" />
      <button className="btn no-drag" onClick={onOpenBili} title="粘贴 B 站视频链接，抓取音频入库">
        <IconBili /> B站下载
      </button>
      <button className="btn no-drag" onClick={onOpenPhone} title="用手机扫码传歌">
        <IconPhone /> 手机传歌
      </button>
      <button className="btn no-drag" onClick={onOpenEditor}>
        <IconScissors /> 剪辑台
      </button>
      <button className="btn primary no-drag" onClick={onOpenScan}>
        <IconImport /> 导入文件夹
      </button>
    </div>
  )
}

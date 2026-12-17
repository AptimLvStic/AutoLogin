import type { Site } from '@shared/types'

type SiteMarkSite = Pick<Site, 'id' | 'name' | 'icon'>

/** 头像取首字前剥离「[厂商] 」类前缀；数据不变，仅展示层识别。 */
function monogramBaseName(name: string): string {
  return name.trim().replace(/^[【\[][^】\]]+[】\]]\s*/, '')
}

export function SiteMark({
  site,
  className = ''
}: {
  site: SiteMarkSite
  className?: string
}): React.JSX.Element {
  return (
    <span
      className={`monogram ${toneClass(site.id)}${site.icon ? ' monogram--image' : ''}${
        className ? ` ${className}` : ''
      }`}
    >
      {site.icon ? (
        <img src={site.icon} alt="" draggable={false} />
      ) : (
        (monogramBaseName(site.name).slice(0, 1) || '?').toUpperCase()
      )}
    </span>
  )
}

function toneClass(id: string): string {
  let hash = 0
  for (const character of id) {
    hash = (hash * 31 + character.charCodeAt(0)) | 0
  }
  return `monogram--tone-${Math.abs(hash) % 4}`
}

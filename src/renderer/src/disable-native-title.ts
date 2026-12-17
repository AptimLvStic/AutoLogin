// 2026-12-17 全局禁用原生 title tooltip。
// React 仍把说明写入 title 属性（可访问性/调试信息保留），但浏览器不再
// 用这个属性弹出系统悬停气泡；原生下拉等无法由应用接管的 title 也会一致。
export function installNativeTitleSuppression(): void {
  if (typeof window === 'undefined') return

  // MutationObserver 兜底：初始 DOM、JSX 直接生成的 title、原生组件注入的
  // title 都会立刻被转移到 data-title。data-title 保留原文，方便调试。
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.attributeName?.toLowerCase() !== 'title') continue
      const target = mutation.target
      if (!(target instanceof Element)) continue
      const value = target.getAttribute('title')
      if (value === null) continue
      target.removeAttribute('title')
      if (value) target.setAttribute('data-title', value)
    }
  })
  observer.observe(document.documentElement, {
    subtree: true,
    attributes: true,
    attributeFilter: ['title']
  })
  for (const element of Array.from(document.querySelectorAll('[title]'))) {
    const value = element.getAttribute('title')
    if (value === null) continue
    element.removeAttribute('title')
    if (value) element.setAttribute('data-title', value)
  }

  // React 更新 DOM 属性时会用 title property 而不是 setAttribute。
  // 覆写 property，让这些更新也落到 data-title，避免原生气泡回来。
  Object.defineProperty(HTMLElement.prototype, 'title', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute('data-title') || ''
    },
    set(this: HTMLElement, value: string | undefined) {
      this.setAttribute('data-title', String(value ?? ''))
    }
  })
}

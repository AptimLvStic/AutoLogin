import { describe, expect, it, vi } from 'vitest'
import { createGroupService } from '../../src/main/group-service'
import type { VaultManager } from '../../src/main/vault'
import { GROUP_PATH_SEPARATOR, type VaultData } from '../../src/shared/types'

function fixture() {
  const data = { groupDefinitions: [], sites: [], deletedAccounts: [], settings: { groupOrders: {}, groupOrder: [] } } as unknown as VaultData
  const save = vi.fn()
  const vault = { requireData: () => data, save } as unknown as VaultManager
  return { data, save, groups: createGroupService(() => vault) }
}

describe('group service', () => {
  it('renames and moves nested groups while updating sites and preserving other databases', () => {
    const { data, groups, save } = fixture()
    const sep = GROUP_PATH_SEPARATOR
    groups.createGroup({ tabId: 'local', name: '工作' })
    groups.createGroup({ tabId: 'local', name: '网络', parentPath: '工作' })
    groups.createGroup({ tabId: 'local', name: '目标' })
    data.sites.push({ id: 'a', tabId: 'local', name: 'VPN', group: `工作${sep}网络` } as never)
    data.sites.push({ id: 'b', tabId: 'other', name: 'VPN', group: `工作${sep}网络` } as never)
    groups.renameGroup({ tabId: 'local', fromName: '工作', toName: '项目' })
    expect(data.sites[0]?.group).toBe(`项目${sep}网络`)
    expect(data.sites[1]?.group).toBe(`工作${sep}网络`)
    expect(() => groups.moveGroup({ tabId: 'local', fromPath: '项目', parentPath: `项目${sep}网络` })).toThrow('自身或其子分组')
    expect(groups.moveGroup({ tabId: 'local', fromPath: `项目${sep}网络`, parentPath: '目标' }).toPath).toBe(`目标${sep}网络`)
    expect(data.sites[0]?.group).toBe(`目标${sep}网络`)
    expect(groups.deleteGroup('目标', 'local')).toBe(1)
    expect(data.sites[0]?.group).toBeUndefined()
    expect(save).toHaveBeenCalled()
  })
})

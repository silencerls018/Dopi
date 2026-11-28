type MenuOwner = object
type CloseMenu = () => void

let activeMenu: { owner: MenuOwner; close: CloseMenu } | null = null

/** Claim the one node-context-menu slot, closing the previous owner first. */
export function claimNodeContextMenu(owner: MenuOwner, close: CloseMenu): void {
  if (activeMenu?.owner !== owner) activeMenu?.close()
  activeMenu = { owner, close }
}

/** Release only when the caller still owns the global menu slot. */
export function releaseNodeContextMenu(owner: MenuOwner): void {
  if (activeMenu?.owner === owner) activeMenu = null
}

export function resetNodeContextMenuSingletonForTests(): void {
  activeMenu = null
}

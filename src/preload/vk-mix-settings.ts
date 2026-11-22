/// <reference lib="dom" />

const applyMarker = '[data-testid="MusicMixSettings_SaveOptionsAction"]'
const optionMarker = '[data-testid="MusicMixSettings_Option"]'
const dialogNames = new Set([
  'настройки микса', 'настройки vk микса', 'настроить микс', 'настроить vk микс',
])
const settingsPollMs = 60

export type VkMixPanelState = 'closed' | 'open' | 'unsupported'
export type VkMixPanelConfirmation = 'open' | 'not-confirmed' | 'page-changed'

function visible(element: Element): boolean {
  if (!element.getClientRects().length || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
  const visibility = element.ownerDocument.defaultView?.getComputedStyle(element).visibility
  return visibility !== 'hidden' && visibility !== 'collapse'
}

function name(element: Element): string {
  const labelledBy = element.getAttribute('aria-labelledby')?.trim().split(/\s+/)
    .map((id) => element.ownerDocument.getElementById(id)?.textContent).filter(Boolean).join(' ')
  return (labelledBy || element.getAttribute('aria-label') || element.textContent || '')
    .normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
}

export function readVkMixSettings(page: Document): VkMixPanelState {
  const apply = Array.from(page.querySelectorAll(applyMarker)).filter(visible)
  const hasOptions = Array.from(page.querySelectorAll(optionMarker)).some(visible)
  if (apply.length === 1 && hasOptions) return 'open'
  if (apply.length > 1) return 'unsupported'

  // An explicitly named dialog can confirm the panel even if VK renames its test IDs.
  const dialogs = Array.from(page.querySelectorAll('dialog, [role="dialog"]'))
    .filter((element) => visible(element) && dialogNames.has(name(element)))
  if (dialogs.length === 1) {
    const controls = Array.from(dialogs[0].querySelectorAll('button, [role="button"]'))
      .filter((element) => visible(element) && name(element) === 'применить')
    if (controls.length === 1) return 'open'
  }

  return apply.length || hasOptions || dialogs.length ? 'unsupported' : 'closed'
}

export async function waitForVkMixSettings(
  page: Document, expectedUrl: string, deadline: number,
): Promise<VkMixPanelConfirmation> {
  while (page.URL === expectedUrl) {
    const remaining = deadline - Date.now()
    if (!Number.isFinite(remaining) || remaining <= 0) return 'not-confirmed'
    if (readVkMixSettings(page) === 'open') return 'open'
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(remaining, settingsPollMs)))
  }
  return 'page-changed'
}

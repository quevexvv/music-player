import { afterEach, expect, test, vi } from 'vitest'
import { readVkMixSettings, waitForVkMixSettings } from '../../src/preload/vk-mix-settings'

const url = 'https://vk.com/audio'

function fixture() {
  const controls: Record<string, ReturnType<typeof element>[]> = {
    MusicMixSettings_SaveOptionsAction: [],
    MusicMixSettings_Option: [],
    dialog: [],
  }
  const document = {
    URL: url,
    defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) },
    getElementById: (id: string) => id === 'settings-heading' ? { textContent: 'Настроить VK Микс' } : null,
    querySelectorAll: (selector: string) => controls[selector.split('"')[1] ?? 'dialog'],
  }
  function element({ attributes = {}, text = '', children = [], hidden = false }: {
    attributes?: Record<string, string>; text?: string; children?: ReturnType<typeof element>[]; hidden?: boolean;
  } = {}) {
    return {
      ownerDocument: document,
      textContent: text,
      getAttribute: (key: string) => attributes[key] ?? null,
      querySelectorAll: () => children,
      getClientRects: () => [true],
      closest: () => hidden ? {} : null,
    }
  }
  return { controls, document, element, page: document as unknown as Parameters<typeof readVkMixSettings>[0] }
}

afterEach(() => vi.useRealTimers())

test('recognizes the native settings panel each time it opens', () => {
  const { controls, element, page } = fixture()
  controls.MusicMixSettings_SaveOptionsAction = [element({ hidden: true })]
  controls.MusicMixSettings_Option = [element({ hidden: true })]
  expect(readVkMixSettings(page)).toBe('closed')

  controls.MusicMixSettings_SaveOptionsAction = [element({ hidden: true }), element()]
  controls.MusicMixSettings_Option = [element({ attributes: { 'data-testactive': 'true' } })]
  expect(readVkMixSettings(page)).toBe('open')

  controls.MusicMixSettings_SaveOptionsAction.pop()
  controls.MusicMixSettings_Option = []
  expect(readVkMixSettings(page)).toBe('closed')

  controls.MusicMixSettings_SaveOptionsAction.push(element())
  controls.MusicMixSettings_Option = [element({ attributes: { 'data-testactive': 'false' } })]
  expect(readVkMixSettings(page)).toBe('open')
})

test('recognizes an accessible replacement dialog and rejects unrelated Apply buttons', () => {
  const { controls, element, page } = fixture()
  const apply = element({ text: ' Применить ' })
  controls.dialog = [element({ attributes: { 'aria-label': 'Управление подпиской' }, children: [apply] })]
  expect(readVkMixSettings(page)).toBe('closed')

  const labelled = { attributes: { 'aria-labelledby': 'settings-heading' } }
  controls.dialog = [element({ ...labelled, children: [apply, element({ text: 'Отмена' })] })]
  expect(readVkMixSettings(page)).toBe('open')

  controls.dialog = [element({ ...labelled, children: [apply, apply] })]
  expect(readVkMixSettings(page)).toBe('unsupported')
})

test('waits for delayed opening and clears its timer on confirmation', async () => {
  vi.useFakeTimers()
  const { controls, element, page } = fixture()
  const result = waitForVkMixSettings(page, url, Date.now() + 1000)

  await vi.advanceTimersByTimeAsync(180)
  controls.MusicMixSettings_SaveOptionsAction = [element()]
  controls.MusicMixSettings_Option = [element()]
  await vi.advanceTimersByTimeAsync(60)

  await expect(result).resolves.toBe('open')
  expect(vi.getTimerCount()).toBe(0)
})

test('bounds acknowledgment if the panel is ambiguous or the URL changes', async () => {
  vi.useFakeTimers()
  const { controls, document, element, page } = fixture()
  controls.MusicMixSettings_SaveOptionsAction = [element(), element()]
  controls.MusicMixSettings_Option = [element()]
  const timeout = waitForVkMixSettings(page, url, Date.now() + 211)
  await vi.advanceTimersByTimeAsync(211)
  await expect(timeout).resolves.toBe('not-confirmed')

  const changed = waitForVkMixSettings(page, url, Date.now() + 1000)
  document.URL = 'https://vk.com/audio?section=new'
  await vi.advanceTimersByTimeAsync(60)
  await expect(changed).resolves.toBe('page-changed')
  expect(vi.getTimerCount()).toBe(0)
})

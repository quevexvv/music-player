import { expect, test } from 'vitest'
import { isAllowedVkNavigation } from '../../src/main/vk/navigation'
import { getMusicHomeRedirect } from '../../src/shared/vk-navigation'

test.each([
  ['https://vk.com/audio', true],
  ['https://vk.ru/audios123456?section=all', true],
  ['https://vk.ru/audios-123456', true],
  ['https://vk.ru/login?to=audio', true],
  ['https://id.vk.ru/qr_auth', true],
  ['https://vk.ru/feed', false],
  ['https://vk.ru/audios-example', false],
  ['https://vk.ru/audios123456/extra', false],
  ['https://vk.ru/audios123456.evil', false],
  ['https://id.vk.ru.evil.test/qr_auth', false],
  ['https://guest@vk.ru/audio', false],
  ['https://vk.ru:8443/audio', false],
  ['http://vk.ru/audio', false],
  ['file:///tmp/vk.html', false],
  ['javascript:alert(1)', false],
  ['invalid', false],
])('checks VK navigation to %s', (url, allowed) => {
  expect(isAllowedVkNavigation(url)).toBe(allowed)
})

test.each([
  ['https://vk.com/audio?section=radio', 'https://vk.com/audio'],
  ['https://vk.ru/audios123456?section=updates', 'https://vk.ru/audio'],
  ['https://vk.ru/audio?section=search&q=radio', undefined],
  ['https://vk.ru/audios123456?section=all', undefined],
  ['https://vk.ru/login?section=radio', undefined],
  ['https://example.test/audio?section=updates', undefined],
])('redirects only excluded VK Music sections in %s', (url, destination) => {
  expect(getMusicHomeRedirect(url)).toBe(destination)
})

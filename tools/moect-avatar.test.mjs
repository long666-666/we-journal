import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { readMoectDirectory, mergeArchive, parseArchive } = await vite.ssrLoadModule('/src/domain/archive.ts')

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const gif = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='

function file(path, body) {
  const result = new File([body], path.split('/').at(-1))
  Object.defineProperty(result, 'webkitRelativePath', { value: path })
  return result
}

function exportFiles(session, rows) {
  const entries = rows.map((row, index) => ({
    session, local_id: index + 1, create_time: 1770000000 + index, text: '测试',
    sender_wxid: session, is_sender: false, avatar_url: 'https://example.invalid/never-load.png', ...row,
  }))
  const manifest = { application: 'Moect', name: '朋友', session, count: entries.length,
    chunks: [{ file: 'c000001.js', count: entries.length }] }
  return [
    file(session + '/index.html', 'const manifest = ' + JSON.stringify(manifest) + ';'),
    file(session + '/c000001.js', 'window.__wxChunk = ' + JSON.stringify(entries) + ';'),
  ]
}

test('reimport adds the matching avatar without duplicating messages or losing it on later imports', async () => {
  const files = exportFiles('friend', [
    { avatar: './avatars/hero.png' }, { avatar: 'avatars/forwarded.gif', sender_wxid: 'forwarded' },
    { avatar: 'avatars/self.gif', is_sender: true, sender_wxid: 'self' },
    { avatar: 'avatars/broken.jpg' }, { avatar: 'avatars/unavailable.jpg' },
  ])
  const previous = await readMoectDirectory(files)
  assert.equal(previous.contacts[0].avatar, undefined)
  const withImages = await readMoectDirectory([
    ...files, file('friend/avatars/forwarded.gif', Buffer.from(gif, 'base64')),
    file('friend/avatars/self.gif', Buffer.from(gif, 'base64')),
    file('friend/avatars/broken.jpg', '<svg>ignored</svg>'),
    file('friend/avatars/hero.png', Buffer.from(png, 'base64')),
  ])
  const merged = mergeArchive(mergeArchive(previous, withImages), previous)
  assert.deepEqual(merged.messages, previous.messages)
  assert.equal(merged.contacts.length, 1)
  assert.equal(merged.contacts[0].avatar, 'data:image/png;base64,' + png)
  assert.deepEqual(parseArchive(JSON.stringify(merged), 'archive.json'), merged)
})

test('each export resolves only its own avatars directory, no external URLs or path traversal', async () => {
  const archive = await readMoectDirectory([
    ...exportFiles('a', [{ avatar: 'avatars\\friend.png' }]),
    ...exportFiles('b', [{ avatar: 'avatars/friend.png' }]),
    ...exportFiles('c', [{ avatar: '../a/avatars/friend.png' }, { avatar: 'https://example.invalid/pic.jpg' }]),
    ...exportFiles('d@chatroom', [{ avatar: 'avatars/friend.png' }]),
    file('a/avatars/friend.png', Buffer.from(png, 'base64')),
    file('b/avatars/friend.png', Buffer.from(gif, 'base64')),
    file('d@chatroom/avatars/friend.png', Buffer.from(png, 'base64')),
  ])
  assert.deepEqual(archive.contacts.map(c => c.avatar), [
    'data:image/png;base64,' + png, 'data:image/gif;base64,' + gif, undefined, undefined,
  ])
})

test('JSON cannot provide an external URL, file URL or SVG as a contact avatar', () => {
  for (const avatar of ['file:///private.png', 'https://example.invalid/avatar.png', 'data:image/svg+xml;base64,PHN2Zy8+']) {
    const input = { contacts: [{ id: 'f', name: '朋友', avatar }], messages: [] }
    assert.equal(parseArchive(JSON.stringify(input), 'archive.json').contacts[0].avatar, undefined)
  }
})

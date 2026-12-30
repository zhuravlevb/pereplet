// Run the serialized MAIN function with HTTP and the scripting service
// replaced by controlled fixtures. No request goes to the website.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, id, addr } from './fixture.mjs'
import { boundSend } from '../extension/binding.mjs'
import { inEditor } from '../extension/editor.mjs'
import { as64, fileBytes, from64, hash } from '../extension/bytes.mjs'

const part = 3 * 1024 * 1024
const track = (size) => {
  const data = new Uint8Array(size)
  for (let i = 0; i < size; i += 1019) data[i] = i % 255
  return { name: 'Тест.wav', mime: 'audio/wav', data }
}

function bridge(f, change = () => {}) {
  const calls = []
  const binding = { grant: 'one', tabId: 8, id, article: f.location.pathname.startsWith('/project/') }
  const state = { documentId: 'same', grant: binding.grant, path: f.location.pathname }
  const chrome = {
    storage: { session: { get: async () => ({ binding: { ...binding, grant: state.grant } }) } },
    tabs: { get: async () => ({ id: 8, url: addr + state.path }) },
    scripting: {
      executeScript: async (script) => {
        assert.equal(script.world, 'MAIN')
        assert.equal(script.func, inEditor)
        if (calls.length) assert.deepEqual(script.target.documentIds, ['same'])
        else assert.deepEqual(script.target.frameIds, [0])
        const request = structuredClone(script.args[0])
        assert.equal(request.project, id)
        assert.equal(request.grant, undefined)
        assert.equal(request.file?.data, undefined)
        assert.ok((request.base64 || request.file?.base64 || '').length <= (4 * part) / 3)
        change(request, null, state)
        const result = await f.send(request)
        assert.ok((result.base64 || '').length <= (4 * part) / 3)
        change(request, result, state)
        calls.push(request.op)
        return [{ documentId: state.documentId, frameId: 0, result }]
      },
    },
  }
  return { calls, state, send: boundSend(chrome, binding, inEditor) }
}

test('Encode fragments across triples on both modern and fallback Chromium', () => {
  for (const size of [1, 2, 3, 24575, 24576, 24577, 65541]) {
    const { data } = track(size)
    const expected = Buffer.from(data).toString('base64')
    assert.equal(as64(data), expected)
    assert.deepEqual(from64(expected), data)
  }
})

test('One native upload for a large file, no large scripting messages; consume the temporary buffer', async () => {
  for (const size of [part - 1, part, part + 1, part * 2 + 31]) {
    let saved, last
    const f = fixture({
      mimeTypes: ['audio/wav'],
      onUpload: (file) => {
        saved = file
      },
    })
    const { send, calls } = bridge(f, (req) => {
      if (req.op === 'upload') last = req
    })
    const { stamp } = await send({ op: 'inspect' })
    const file = track(size)
    const result = await send({ op: 'upload', file, stamp, count: 0 })
    assert.equal(result.fileId, 'file1')
    assert.equal(saved.size, size)
    assert.equal(await hash(new Uint8Array(await saved.arrayBuffer())), await hash(file.data))
    assert.deepEqual(f.uploads, [file.name])
    assert.equal(calls.filter((op) => op === 'stage').length, size > part ? Math.ceil(size / part) : 0)
    if (size > part) {
      assert.equal((await f.send(last)).ok, false)
      assert.deepEqual(f.uploads, [file.name])
    }
  }
})

test('Corrupt slices, out-of-order bytes, changed document and revoked grant stop before uploading', async () => {
  const file = track(part + 11)
  for (const action of ['corrupt', 'order', 'reload', 'rebind', 'other', 'interrupt']) {
    const f = fixture({ mimeTypes: [file.mime] })
    const { send, calls } = bridge(f, (req, res, state) => {
      if (req.op !== 'stage') return
      if (!res && req.offset === part) {
        if (action === 'corrupt') req.base64 = 'AQID' + req.base64.slice(4)
        if (action === 'order') req.offset = 0
        if (action === 'interrupt') throw Error('offline')
      }
      if (res && !req.offset) {
        if (action === 'reload') state.documentId = 'reloaded'
        if (action === 'rebind') state.grant = 'changed'
        if (action === 'other') state.path = '/edit/' + 'b'.repeat(32)
      }
    })
    await assert.rejects(send({ op: 'upload', file, stamp: (await f.inspect()).stamp, count: 0 }))
    assert.equal(f.uploads.length, 0, action)
    if (action === 'interrupt') assert.equal(calls.at(-1), 'discard')
  }
})

async function reverse(file, change) {
  const f = fixture({
    mimeTypes: [file.mime],
    fetch: async () => new Response(file.data, { headers: { 'Content-Type': file.mime } }),
  })
  await f.run(
    { version: 1, title: 'Проверка', blocks: [{ type: 'audio', files: [file.name] }] },
    {
      readAsset: async () => ({ mime: file.mime, name: file.name, base64: 'AQID' }),
    },
  )
  const attached = f.rows[0].attachments[0]
  attached.files = ['https://files.mediiia.ru/project/sound.wav']
  f.project.status = 1
  f.location.pathname = '/project/test-' + id
  const { send, calls } = bridge(f, change)
  const { stamp } = await send({ op: 'snapshot' })
  const result = await send({ op: 'media', fileId: attached.fileContainerId, stamp })
  return { send, calls, result, f }
}
test('Read an attachment from the bound article in order and verify every byte', async () => {
  const file = track(part * 2 + 2)
  let token
  const { result, calls, send, f } = await reverse(file, (req) => {
    token = req.token
  })
  assert.deepEqual(calls, ['snapshot', 'media', 'take', 'take', 'take'])
  assert.deepEqual(fileBytes(result), file.data)
  assert.equal(result.mime, file.mime)
  await assert.rejects(send({ op: 'upload', file }), /tab/)
  await assert.rejects(send({ op: 'take', token, offset: 0 }), /tab/)
  assert.equal((await f.send({ op: 'take', article: true, token, offset: 0 })).ok, false)
})
test('Discard incomplete or corrupted reverse transfers', async () => {
  const file = track(part + 2)
  for (const issue of ['length', 'invalid', 'wrong', 'interrupted']) {
    await assert.rejects(
      reverse(file, (req, res) => {
        if (!res || req.op !== 'take' || !req.offset) return
        if (issue === 'length') res.base64 = ''
        if (issue === 'invalid') res.base64 = '?!'
        if (issue === 'wrong') res.base64 = 'YWI='
        if (issue === 'interrupted') throw Error('offline')
      }),
    )
  }
})

// Optional boundary check. Generate 16-bit stereo PCM silence entirely in RAM.
if (process.env.PEREPLET_TEST_LARGE === '1')
  test('128 MiB PCM WAV crosses the MV3 bridge in both directions', async () => {
    const size = 128 * 1024 * 1024
    const data = new Uint8Array(size)
    const header = Buffer.from(data.buffer, 0, 44)
    header.write('RIFF', 0)
    header.writeUInt32LE(size - 8, 4)
    header.write('WAVEfmt ', 8)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(2, 22)
    header.writeUInt32LE(48000, 24)
    header.writeUInt32LE(192000, 28)
    header.writeUInt16LE(4, 32)
    header.writeUInt16LE(16, 34)
    header.write('data', 36)
    header.writeUInt32LE(size - 44, 40)
    const file = { mime: 'audio/wav', name: 'Тишина.wav', data }
    let saved
    const digest = await hash(data)
    const f = fixture({
      mimeTypes: [file.mime],
      onUpload: (file) => {
        saved = file
      },
    })
    const { send, calls } = bridge(f)
    const receipt = await send({ op: 'upload', file, count: 0, stamp: (await f.inspect()).stamp })
    assert.equal(receipt.fileId, 'file1')
    assert.equal(saved.size, size)
    assert.equal(await hash(new Uint8Array(await saved.arrayBuffer())), digest)
    assert.equal(calls.filter((op) => op === 'stage').length, 43)
    saved = null
    const result = await reverse(file)
    assert.equal(result.calls.filter((op) => op === 'take').length, 43)
    assert.equal(await hash(fileBytes(result.result)), digest)
  })
